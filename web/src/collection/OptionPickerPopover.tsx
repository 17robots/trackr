import { For, Show, createSignal } from "solid-js";
import {
  ALL_NOTION_COLORS,
  formatMultiValue,
  isMultiSelectField,
  notionColorForValue,
  parseMultiValue,
  type FormField,
  type NotionColor,
  type TrackrNode,
} from "../api";

export interface SelectOptionState {
  type: "select" | "multiselect";
  choices: string[];
  colors: Record<string, NotionColor>;
}

export interface SelectOptionMutation {
  choices: string[];
  colors: Record<string, NotionColor>;
  choiceRenames?: Record<string, string>;
}

export interface OptionPickerPopoverProps {
  left: number;
  top: number;
  col: string;
  targetNode: TrackrNode | null;
  field: FormField | undefined;
  canMutateOpts: boolean;
  optInfo: SelectOptionState;
  onClose: () => void;
  onQuickPropChange?: (node: TrackrNode, col: string, value: string) => void;
  onMutateSelectOptions: (
    col: string,
    updater: (cur: SelectOptionState) => SelectOptionMutation,
  ) => void;
}

export function OptionPickerPopover(props: OptionPickerPopoverProps) {
  const [optionSearch, setOptionSearch] = createSignal("");
  const [editingOptName, setEditingOptName] = createSignal<string | null>(null);
  const [editingOptDraft, setEditingOptDraft] = createSignal("");
  const [optActiveIdx, setOptActiveIdx] = createSignal(0);

  const isMulti = () => Boolean(props.field && isMultiSelectField(props.field));

  const selectedVals = (): string[] => {
    const n = props.targetNode;
    if (!n) return [];
    const raw = n.props[props.col];
    if (isMulti()) return parseMultiValue(raw);
    return raw !== undefined && String(raw).trim() !== "" ? [String(raw).trim()] : [];
  };

  const query = () => optionSearch().trim();

  const filteredOpts = () => {
    const q = query().toLowerCase();
    if (!q) return props.optInfo.choices;
    return props.optInfo.choices.filter((c) => c.toLowerCase().includes(q));
  };

  const canCreateQuery = () => {
    const q = query().replace(/,/g, "");
    if (!q || !props.canMutateOpts) return false;
    return !props.optInfo.choices.some((c) => c.toLowerCase() === q.toLowerCase());
  };

  const safeOptIdx = () => {
    const len = filteredOpts().length;
    if (len === 0) return 0;
    return Math.max(0, Math.min(optActiveIdx(), len - 1));
  };

  const assignVal = (val: string) => {
    const n = props.targetNode;
    if (!n || !props.onQuickPropChange) return;
    if (isMulti()) {
      const cur = selectedVals();
      const next = cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val];
      props.onQuickPropChange(
        n,
        props.col,
        formatMultiValue(next, props.field?.dcf_type ?? "list<string>"),
      );
    } else {
      props.onQuickPropChange(n, props.col, val);
      props.onClose();
    }
  };

  const createAndSelect = (rawLabel: string) => {
    const clean = rawLabel.trim().replace(/,/g, "");
    if (!clean) return;
    props.onMutateSelectOptions(props.col, (cur) => {
      if (cur.choices.some((c) => c.toLowerCase() === clean.toLowerCase())) return cur;
      return {
        choices: [...cur.choices, clean],
        colors: { ...cur.colors, [clean]: notionColorForValue(clean) },
      };
    });
    setOptionSearch("");
    const n = props.targetNode;
    if (n && props.onQuickPropChange) {
      if (isMulti()) {
        const next = [...selectedVals().filter((x) => x !== clean), clean];
        props.onQuickPropChange(
          n,
          props.col,
          formatMultiValue(next, props.field?.dcf_type ?? "list<string>"),
        );
      } else {
        props.onQuickPropChange(n, props.col, clean);
        props.onClose();
      }
    }
  };

  return (
    <div
      class="base-popover opt-cell-popover"
      style={{
        position: "fixed",
        left: `${props.left}px`,
        top: `${props.top}px`,
        width: "268px",
        "max-height": "360px",
        "overflow-y": "auto",
        "z-index": "96",
      }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Selected pills bar + search/create box */}
      <div class="opt-picker-top">
        <Show when={selectedVals().length > 0}>
          <div class="opt-selected-bar">
            <For each={selectedVals()}>
              {(sv) => {
                const color = () => notionColorForValue(sv, props.optInfo.colors);
                return (
                  <span class={`npill npill-${color()} opt-sel-pill`}>
                    <span class={`status-mini-dot ndot-${color()}`} />
                    <span>{sv}</span>
                    <button
                      type="button"
                      class="opt-sel-x"
                      title={`Remove "${sv}"`}
                      onClick={() => {
                        const n = props.targetNode;
                        if (!n || !props.onQuickPropChange) return;
                        if (isMulti()) {
                          const next = selectedVals().filter((x) => x !== sv);
                          props.onQuickPropChange(
                            n,
                            props.col,
                            formatMultiValue(next, props.field?.dcf_type ?? "list<string>"),
                          );
                        } else {
                          props.onQuickPropChange(n, props.col, "");
                        }
                      }}
                    >
                      ×
                    </button>
                  </span>
                );
              }}
            </For>
          </div>
        </Show>

        <input
          class="input compact"
          ref={(el) => {
            queueMicrotask(() => el.focus());
            requestAnimationFrame(() => el.focus());
          }}
          value={optionSearch()}
          onInput={(e) => {
            setOptionSearch(e.currentTarget.value);
            setOptActiveIdx(0);
          }}
          onKeyDown={(e) => {
            const opts = filteredOpts();
            if (e.key === "ArrowDown") {
              e.preventDefault();
              e.stopPropagation();
              if (opts.length > 0) setOptActiveIdx((safeOptIdx() + 1) % opts.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              e.stopPropagation();
              if (opts.length > 0) {
                setOptActiveIdx((safeOptIdx() - 1 + opts.length) % opts.length);
              }
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              props.onClose();
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              if (opts.length > 0 && !(canCreateQuery() && opts.length === 0)) {
                assignVal(opts[safeOptIdx()] ?? opts[0]);
              } else if (canCreateQuery()) {
                createAndSelect(query());
              }
            }
          }}
          placeholder={
            props.canMutateOpts ? "Search or create an option..." : "Filter options..."
          }
        />
      </div>

      <div class="opt-picker-hint">
        <span>Select an option{props.canMutateOpts ? " or create one" : ""}</span>
        <Show when={isMulti()}>
          <button
            type="button"
            class="popover-ghost accent"
            onClick={() => props.onClose()}
          >
            Done
          </button>
        </Show>
      </div>

      <div class="opt-picker-list">
        <For each={filteredOpts()}>
          {(opt, optIdx) => {
            const isSelected = () => selectedVals().includes(opt);
            const color = () => notionColorForValue(opt, props.optInfo.colors);
            const isEditingThis = () => editingOptName() === opt;
            return (
              <div class="opt-picker-item">
                <div
                  class={[
                    "opt-picker-row",
                    isSelected() ? "selected" : "",
                    safeOptIdx() === optIdx() ? "active" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onMouseEnter={() => setOptActiveIdx(optIdx())}
                >
                  <button
                    type="button"
                    class="opt-picker-select-btn"
                    onClick={() => assignVal(opt)}
                  >
                    <span class={`npill npill-${color()}`}>
                      <span class={`status-mini-dot ndot-${color()}`} />
                      <span>{opt}</span>
                    </span>
                    <Show when={isSelected()}>
                      <span class="popover-check">✓</span>
                    </Show>
                  </button>
                  <Show when={props.canMutateOpts}>
                    <button
                      type="button"
                      class={isEditingThis() ? "icon-btn active-icon" : "icon-btn"}
                      title={`Edit color, rename, or delete "${opt}"`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isEditingThis()) {
                          setEditingOptName(null);
                        } else {
                          setEditingOptName(opt);
                          setEditingOptDraft(opt);
                        }
                      }}
                    >
                      ⋯
                    </button>
                  </Show>
                </div>

                <Show when={isEditingThis() && props.canMutateOpts}>
                  <div class="opt-inline-edit-drawer">
                    <form
                      class="row"
                      style="gap: 4px"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const nextLabel = editingOptDraft().trim().replace(/,/g, "");
                        if (!nextLabel || nextLabel === opt) {
                          setEditingOptName(null);
                          return;
                        }
                        props.onMutateSelectOptions(props.col, (cur) => {
                          const nextChoices = cur.choices.map((c) =>
                            c === opt ? nextLabel : c,
                          );
                          const nextColors = { ...cur.colors };
                          const oldCol = nextColors[opt] ?? notionColorForValue(opt);
                          delete nextColors[opt];
                          nextColors[nextLabel] = oldCol;
                          return {
                            choices: nextChoices,
                            colors: nextColors,
                            choiceRenames: { [opt]: nextLabel },
                          };
                        });
                        setEditingOptName(null);
                      }}
                    >
                      <input
                        class="input compact"
                        style="flex: 1; min-width: 0"
                        value={editingOptDraft()}
                        onInput={(e) => setEditingOptDraft(e.currentTarget.value)}
                        placeholder="Rename option..."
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
                              color() === c
                                ? `opt-swatch ndot-${c} swatch-selected`
                                : `opt-swatch ndot-${c}`
                            }
                            title={c}
                            onClick={() => {
                              props.onMutateSelectOptions(props.col, (cur) => ({
                                choices: cur.choices,
                                colors: { ...cur.colors, [opt]: c },
                              }));
                            }}
                          />
                        )}
                      </For>
                    </div>

                    <button
                      type="button"
                      class="popover-item danger-text"
                      style="padding: 4px 6px; font-size: 12px"
                      onClick={() => {
                        props.onMutateSelectOptions(props.col, (cur) => {
                          const nextColors = { ...cur.colors };
                          delete nextColors[opt];
                          return {
                            choices: cur.choices.filter((c) => c !== opt),
                            colors: nextColors,
                          };
                        });
                        const n = props.targetNode;
                        if (n && props.onQuickPropChange && selectedVals().includes(opt)) {
                          if (isMulti()) {
                            const next = selectedVals().filter((x) => x !== opt);
                            props.onQuickPropChange(
                              n,
                              props.col,
                              formatMultiValue(next, props.field?.dcf_type ?? "list<string>"),
                            );
                          } else {
                            props.onQuickPropChange(n, props.col, "");
                          }
                        }
                        setEditingOptName(null);
                      }}
                    >
                      <span>×</span>
                      <span>Delete option</span>
                    </button>
                  </div>
                </Show>
              </div>
            );
          }}
        </For>

        <Show when={canCreateQuery()}>
          <button
            type="button"
            class="opt-create-btn"
            onClick={() => createAndSelect(query())}
          >
            <span class="muted">Create</span>
            <span class={`npill npill-${notionColorForValue(query())}`}>
              <span class={`status-mini-dot ndot-${notionColorForValue(query())}`} />
              <span>{query()}</span>
            </span>
          </button>
        </Show>

        <Show when={filteredOpts().length === 0 && !canCreateQuery()}>
          <div class="muted" style="font-size: 12px; padding: 8px 6px">
            {props.canMutateOpts ? "Type above to create an option." : "No matching options."}
          </div>
        </Show>
      </div>
    </div>
  );
}
