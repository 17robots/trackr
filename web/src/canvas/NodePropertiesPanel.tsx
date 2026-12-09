import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import {
  choiceColorsOf,
  cleanFieldDoc,
  collectionFieldToFormField,
  formatMultiValue,
  formulaExprOf,
  isComputedField,
  isInternalPropKey,
  isMultiSelectField,
  multiSelectChoicesOf,
  notionColorForValue,
  parseMultiValue,
  relationCandidates,
  relationTargetOf,
  resolveRelationNode,
  rollupSpecOf,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type FormField,
  type ModelForm,
  type PropValue,
  type TrackrNode,
} from "../api";
import { parseHttpUrl } from "../collectionEngine";
import { evaluateComputedField } from "../formulas";
import { DateRangeInput } from "../InlineCellEditors";
import {
  optionDraftsToResult,
  SelectOptionsEditor,
  type OptionDraft,
} from "../PropertyEditorParts";
import { WikilinkPropField } from "../WikilinkText";
import { isRow } from "../pageView";

const PROPS_COLLAPSED_STORAGE_KEY = "trackr_props_collapsed_v1";

function loadPropsCollapsed(): boolean {
  try {
    return localStorage.getItem(PROPS_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export interface NodePropertiesPanelProps {
  node: TrackrNode;
  allNodes: TrackrNode[];
  formsByModel: Record<string, ModelForm>;
  collectionFields?: CollectionFieldSpec[];
  onUpdateProp: (node: TrackrNode, key: string, val: PropValue) => void;
  onAddCollectionProperty?: (node: TrackrNode, spec: CollectionFieldSpec) => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  focusedSlot?: number;
  onFocusSlot?: (slot: number) => void;
  /** Leave the panel downward; omit when nothing is below, so the last row keeps focus. */
  onExitDown?: () => void;
  /** Leave the panel upward from the first row; omit to keep focus there. */
  onExitUp?: () => void;
  paneActive?: boolean;
}

export function NodePropertiesPanel(props: NodePropertiesPanelProps) {
  let rootEl: HTMLDivElement | undefined;
  const [localCollapsed, setLocalCollapsed] = createSignal(loadPropsCollapsed());
  const [openPropPicker, setOpenPropPicker] = createSignal<string | null>(null);
  const [relPickerFilter, setRelPickerFilter] = createSignal("");
  const [addingProp, setAddingProp] = createSignal(false);
  const [newPropMode, setNewPropMode] = createSignal<"typed" | "custom">("custom");
  const [newPropKey, setNewPropKey] = createSignal("");
  const [newPropVal, setNewPropVal] = createSignal("");
  const [newPropType, setNewPropType] = createSignal<CollectionFieldType>("select");
  const [newPropOpts, setNewPropOpts] = createSignal<OptionDraft[]>([]);
  const [newPropRel, setNewPropRel] = createSignal("any");
  const [newPropDef, setNewPropDef] = createSignal("");

  const isCollapsed = () =>
    props.collapsed !== undefined ? props.collapsed : localCollapsed();
  // On the footer row, l moves the highlight from "+ Add property" to the Hide / Show button.
  const [footerOnToggle, setFooterOnToggle] = createSignal(false);
  createEffect(
    () => props.focusedSlot ?? -1,
    (slot) => {
      if (slot < 0) setFooterOnToggle(false);
    },
  );

  const setCollapsed = (next: boolean) => {
    if (props.onToggleCollapsed) {
      if (isCollapsed() !== next) props.onToggleCollapsed();
      return;
    }
    setLocalCollapsed(next);
    try {
      localStorage.setItem(PROPS_COLLAPSED_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  };

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (openPropPicker() === null) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (!t?.closest(".prop-picker-anchor")) {
        setOpenPropPicker(null);
        setRelPickerFilter("");
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && openPropPicker() !== null) {
        e.preventDefault();
        e.stopPropagation();
        setOpenPropPicker(null);
        setRelPickerFilter("");
        return;
      }
      if (props.paneActive === false || !shouldShow()) return;
      const slot = props.focusedSlot ?? -1;
      if (slot < 0) return;
      if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable ||
          t.closest("[contenteditable='true'], .cm-editor, .base-popover"))
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const low = e.key.toLowerCase();
      const visibleCount = isCollapsed() ? 0 : totalPropCount();
      const maxSlot = visibleCount; // 0..visibleCount-1 = prop rows, visibleCount = "+ Add property"

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        props.onFocusSlot?.(-1);
        return;
      }
      if (e.key === "ArrowDown" || (!e.shiftKey && low === "j")) {
        e.preventDefault();
        e.stopPropagation();
        setFooterOnToggle(false);
        if (slot < maxSlot) {
          props.onFocusSlot?.(slot + 1);
          queueMicrotask(() => {
            rootEl
              ?.querySelector(`[data-layout-prop-slot="${slot + 1}"]`)
              ?.scrollIntoView({ block: "nearest" });
          });
        } else if (props.onExitDown) {
          props.onFocusSlot?.(-1);
          props.onExitDown();
        }
        return;
      }
      if (e.key === "ArrowUp" || (!e.shiftKey && low === "k")) {
        e.preventDefault();
        e.stopPropagation();
        setFooterOnToggle(false);
        if (slot === 0 && props.onExitUp) {
          props.onFocusSlot?.(-1);
          props.onExitUp();
          return;
        }
        const next = Math.max(0, slot - 1);
        props.onFocusSlot?.(next);
        queueMicrotask(() => {
          rootEl
            ?.querySelector(`[data-layout-prop-slot="${next}"]`)
            ?.scrollIntoView({ block: "nearest" });
        });
        return;
      }
      if (e.key === "ArrowLeft" || low === "h" || e.key === "ArrowRight" || low === "l") {
        const dir = e.key === "ArrowLeft" || low === "h" ? -1 : 1;
        if (slot === maxSlot && totalPropCount() > 0) {
          e.preventDefault();
          e.stopPropagation();
          setFooterOnToggle(dir > 0);
          return;
        }
        if (cycleFocusedProperty(slot, dir)) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        if (slot === maxSlot && footerOnToggle()) {
          // Hide or show the properties and stay on the button.
          const collapse = !isCollapsed();
          setCollapsed(collapse);
          props.onFocusSlot?.(collapse ? 0 : totalPropCount());
          return;
        }
        activateFocusedSlot(slot);
        return;
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  });

  const modelFields = createMemo(() => {
    const seen = new Set<string>();
    const out: FormField[] = [];
    for (const m of props.node.models) {
      for (const f of props.formsByModel[m]?.fields ?? []) {
        if (!seen.has(f.name)) {
          seen.add(f.name);
          out.push(f);
        }
      }
    }
    for (const spec of props.collectionFields ?? []) {
      if (!spec.name || seen.has(spec.name)) continue;
      seen.add(spec.name);
      out.push(collectionFieldToFormField(spec));
    }
    return out;
  });

  const customKeys = createMemo(() => {
    const mkeys = new Set(modelFields().map((f) => f.name));
    return Object.keys(props.node.props).filter(
      (k) => !mkeys.has(k) && !isInternalPropKey(k) && props.node.props[k] !== "",
    );
  });

  const totalPropCount = () => modelFields().length + customKeys().length;

  // Standalone hubs/containers without collection ownership, models, or properties stay uncluttered.
  const shouldShow = () =>
    isRow(props.node) ||
    Boolean(props.onAddCollectionProperty) ||
    totalPropCount() > 0 ||
    addingProp();

  function cycleFocusedProperty(slot: number, dir: -1 | 1): boolean {
    if (isCollapsed()) return false;
    const mFields = modelFields();
    if (slot < 0 || slot >= mFields.length) return false;
    const f = mFields[slot];
    if (!f) return false;
    if (f.widget === "checkbox" || typeof props.node.props[f.name] === "boolean") {
      props.onUpdateProp(props.node, f.name, !Boolean(props.node.props[f.name]));
      return true;
    }
    if (f.widget === "select" && f.choices.length > 0) {
      const cur = String(props.node.props[f.name] ?? f.default ?? "");
      const idx = f.choices.indexOf(cur);
      const nextIdx =
        idx < 0
          ? dir > 0
            ? 0
            : f.choices.length - 1
          : (idx + dir + f.choices.length) % f.choices.length;
      props.onUpdateProp(props.node, f.name, f.choices[nextIdx]);
      return true;
    }
    return false;
  }

  function activateFocusedSlot(slot: number) {
    const visibleCount = isCollapsed() ? 0 : totalPropCount();
    if (slot >= visibleCount) {
      setCollapsed(false);
      if (props.onAddCollectionProperty) setNewPropMode("typed");
      setAddingProp(true);
      return;
    }
    const mFields = modelFields();
    if (slot >= 0 && slot < mFields.length) {
      const f = mFields[slot];
      if (f && (f.widget === "checkbox" || typeof props.node.props[f.name] === "boolean")) {
        props.onUpdateProp(props.node, f.name, !Boolean(props.node.props[f.name]));
        return;
      }
    }
    const rowEl = rootEl?.querySelector(`[data-layout-prop-slot="${slot}"]`);
    if (rowEl instanceof HTMLElement) {
      const trigger = rowEl.querySelector(".prop-picker-trigger, .prop-picker-change-btn");
      if (trigger instanceof HTMLElement) {
        trigger.click();
        return;
      }
      const focusable = rowEl.querySelector("input, select, textarea, .wikilink-prop-display");
      if (focusable instanceof HTMLElement) {
        focusable.click();
        focusable.focus();
      }
    }
  }

  function handleAddCustomProp(ev: SubmitEvent) {
    ev.preventDefault();
    const k = newPropKey().trim();
    const v = newPropVal().trim();
    if (!k) return;
    props.onUpdateProp(props.node, k, v);
    setNewPropKey("");
    setNewPropVal("");
    setAddingProp(false);
  }

  function renderFieldControl(f: FormField) {
    if (isComputedField(f)) {
      const res = evaluateComputedField(props.node, f, props.allNodes, props.formsByModel);
      if (!res) return <span class="muted">—</span>;
      if (res.percent !== undefined) {
        const pct = Math.max(0, Math.min(100, res.percent));
        return (
          <span class="rollup-progress" style="min-width: 140px">
            <span class="rollup-bar-track" style="width: 96px">
              <span class="rollup-bar-fill" style={{ width: `${pct}%` }} />
            </span>
            <span class="rollup-pct">{pct}%</span>
          </span>
        );
      }
      return (
        <span class="computed-pill">
          <span class="computed-glyph">{res.kind === "formula" ? "ƒ" : "Σ"}</span>
          <span>{res.display || "—"}</span>
        </span>
      );
    }

    const raw = () => props.node.props[f.name];
    const relTarget = relationTargetOf(f);
    if (relTarget) {
      const linked = () => resolveRelationNode(props.allNodes, props.node.props[f.name]);
      const candidates = () => relationCandidates(props.allNodes, relTarget, props.node.id);
      const pickerOpen = () => openPropPicker() === f.name;
      const filteredCandidates = () => {
        const q = relPickerFilter().trim().toLowerCase();
        const list = candidates();
        return q ? list.filter((c) => c.title.toLowerCase().includes(q)) : list;
      };
      return (
        <div class="popover-anchor prop-picker-anchor row" style="gap: 6px; flex: 1; min-width: 0">
          <Show
            when={linked()}
            fallback={
              <button
                type="button"
                class="prop-picker-trigger"
                aria-expanded={pickerOpen() ? "true" : "false"}
                onClick={(e) => {
                  e.stopPropagation();
                  setRelPickerFilter("");
                  setOpenPropPicker(pickerOpen() ? null : f.name);
                }}
              >
                <span class="prop-pill-empty">+ Link {relTarget}</span>
              </button>
            }
          >
            {(target) => (
              <>
                <button
                  type="button"
                  class="relation-pill"
                  title={`Open "${target().title}" (⌘/Ctrl+Click for new tab)`}
                  onClick={(e) => {
                    if ((e.metaKey || e.ctrlKey) && props.onOpenNodeNewTab) {
                      props.onOpenNodeNewTab(target());
                    } else {
                      props.onOpenNode(target());
                    }
                  }}
                >
                  <span>⇄</span>
                  <span>{target().title}</span>
                </button>
                <button
                  type="button"
                  class="prop-picker-change-btn"
                  title={`Change linked ${relTarget}`}
                  aria-label={`Change linked ${relTarget}`}
                  aria-expanded={pickerOpen() ? "true" : "false"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setRelPickerFilter("");
                    setOpenPropPicker(pickerOpen() ? null : f.name);
                  }}
                >
                  ▾
                </button>
              </>
            )}
          </Show>
          <Show when={pickerOpen()}>
            <div
              class="base-popover prop-picker-popover"
              style="left: 0; top: calc(100% + 4px); min-width: 220px"
              onClick={(e) => e.stopPropagation()}
            >
              <Show when={candidates().length > 6}>
                <input
                  class="input compact"
                  style="margin: 4px 6px 6px; width: calc(100% - 12px)"
                  placeholder={`Filter ${relTarget}…`}
                  value={relPickerFilter()}
                  ref={(el) => queueMicrotask(() => el.focus())}
                  onInput={(e) => setRelPickerFilter(e.currentTarget.value)}
                />
              </Show>
              <div class="popover-list" style="max-height: 220px; overflow-y: auto">
                <For each={filteredCandidates()}>
                  {(cand) => {
                    const isCurrent = () => linked()?.id === cand.id;
                    return (
                      <button
                        type="button"
                        class={isCurrent() ? "popover-item active" : "popover-item"}
                        onClick={() => {
                          props.onUpdateProp(props.node, f.name, cand.id);
                          setOpenPropPicker(null);
                          setRelPickerFilter("");
                        }}
                      >
                        <span class="base-view-icon">⇄</span>
                        <span class="popover-item-label">{cand.title}</span>
                        <Show when={isCurrent()}>
                          <span class="popover-check">✓</span>
                        </Show>
                      </button>
                    );
                  }}
                </For>
                <Show when={filteredCandidates().length === 0}>
                  <div class="muted" style="padding: 6px 8px; font-size: 12px">
                    No matching {relTarget}
                  </div>
                </Show>
              </div>
              <Show when={linked()}>
                <div class="popover-sep" />
                <div class="popover-list">
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => {
                      props.onUpdateProp(props.node, f.name, "");
                      setOpenPropPicker(null);
                      setRelPickerFilter("");
                    }}
                  >
                    <span class="base-view-icon">×</span>
                    <span class="popover-item-label">Clear link</span>
                  </button>
                </div>
              </Show>
            </div>
          </Show>
        </div>
      );
    }

    if (isMultiSelectField(f)) {
      const opts = multiSelectChoicesOf(f);
      const colMap = choiceColorsOf(f);
      const selected = () => parseMultiValue(raw());
      return (
        <div class="source-chip-list">
          <For each={opts}>
            {(opt) => {
              const active = () => selected().includes(opt);
              const color = notionColorForValue(opt, colMap);
              return (
                <button
                  type="button"
                  class={`npill npill-${color} clickable ${active() ? "multi-on" : "multi-off"}`}
                  onClick={() => {
                    const cur = selected();
                    const next = cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt];
                    props.onUpdateProp(props.node, f.name, formatMultiValue(next, f.dcf_type));
                  }}
                >
                  <span>{active() ? "✓" : "+"}</span>
                  <span>{opt}</span>
                </button>
              );
            }}
          </For>
        </div>
      );
    }

    if (f.widget === "select") {
      const colMap = choiceColorsOf(f);
      const val = () => String(props.node.props[f.name] ?? f.default ?? "");
      const color = () => notionColorForValue(val(), colMap);
      const pickerOpen = () => openPropPicker() === f.name;
      return (
        <div class="popover-anchor prop-picker-anchor">
          <button
            type="button"
            class="prop-picker-trigger"
            aria-expanded={pickerOpen() ? "true" : "false"}
            onClick={(e) => {
              e.stopPropagation();
              setOpenPropPicker(pickerOpen() ? null : f.name);
            }}
          >
            <Show when={val()} fallback={<span class="prop-pill-empty">Empty</span>}>
              <span class={`npill npill-${color()} clickable prop-select-pill`}>
                <span class={`status-mini-dot ndot-${color()}`} />
                <span>{val()}</span>
                <span class="prop-pill-caret">▾</span>
              </span>
            </Show>
          </button>
          <Show when={pickerOpen()}>
            <div
              class="base-popover prop-picker-popover"
              style="left: 0; top: calc(100% + 4px); min-width: 176px"
              onClick={(e) => e.stopPropagation()}
            >
              <div class="popover-list" style="max-height: 240px; overflow-y: auto">
                <For each={f.choices}>
                  {(c) => {
                    const cColor = notionColorForValue(c, colMap);
                    const active = () => val() === c;
                    return (
                      <button
                        type="button"
                        class={active() ? "popover-item active" : "popover-item"}
                        onClick={() => {
                          props.onUpdateProp(props.node, f.name, c);
                          setOpenPropPicker(null);
                        }}
                      >
                        <span class={`npill npill-${cColor}`}>
                          <span class={`status-mini-dot ndot-${cColor}`} />
                          <span>{c}</span>
                        </span>
                        <Show when={active()}>
                          <span class="popover-check">✓</span>
                        </Show>
                      </button>
                    );
                  }}
                </For>
                <Show when={val()}>
                  <div class="popover-sep" />
                  <button
                    type="button"
                    class="popover-item"
                    onClick={() => {
                      props.onUpdateProp(props.node, f.name, "");
                      setOpenPropPicker(null);
                    }}
                  >
                    <span class="base-view-icon">×</span>
                    <span class="popover-item-label">Clear</span>
                  </button>
                </Show>
              </div>
            </div>
          </Show>
        </div>
      );
    }

    if (f.widget === "checkbox") {
      return (
        <label class="row" style="gap: 8px; cursor: pointer">
          <input
            type="checkbox"
            checked={Boolean(raw())}
            onChange={(e) => props.onUpdateProp(props.node, f.name, e.currentTarget.checked)}
          />
          <span class="muted">{raw() ? "Checked" : "Unchecked"}</span>
        </label>
      );
    }

    if (f.widget === "date") {
      return (
        <DateRangeInput
          value={String(raw() ?? "")}
          onChange={(nextVal) => props.onUpdateProp(props.node, f.name, nextVal)}
        />
      );
    }

    const inputType =
      f.widget === "number"
        ? "number"
        : f.widget === "url"
          ? "url"
          : f.widget === "email"
            ? "email"
            : "text";

    if (inputType === "text") {
      return (
        <WikilinkPropField
          value={String(raw() ?? "")}
          placeholder={f.default || f.format || "Empty"}
          allNodes={props.allNodes}
          onOpenWikilink={props.onOpenWikilink}
          onCommit={(val) => props.onUpdateProp(props.node, f.name, val)}
        />
      );
    }

    if (inputType === "url") {
      const parsedUrl = () => parseHttpUrl(String(raw() ?? ""));
      return (
        <div class="row" style="gap: 6px; width: 100%; min-width: 0">
          <input
            class="page-prop-input"
            style="flex: 1; min-width: 0"
            type="url"
            value={String(raw() ?? "")}
            placeholder={f.default || f.format || "https://..."}
            onBlur={(e) => {
              const val = e.currentTarget.value.trim();
              if (val === String(raw() ?? "")) return;
              props.onUpdateProp(props.node, f.name, val);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          <Show when={parsedUrl()}>
            {(u) => (
              <a
                class="chip-url-open page-prop-url-open"
                href={u().href}
                target="_blank"
                rel="noreferrer"
                title={`Open ${u().href}`}
                onClick={(e) => e.stopPropagation()}
              >
                ↗
              </a>
            )}
          </Show>
        </div>
      );
    }

    return (
      <input
        class="page-prop-input"
        type={inputType}
        value={String(raw() ?? "")}
        placeholder={f.default || f.format || "Empty"}
        onBlur={(e) => {
          const val = e.currentTarget.value;
          if (val === String(raw() ?? "")) return;
          props.onUpdateProp(
            props.node,
            f.name,
            f.widget === "number" && val !== "" ? Number(val) : val,
          );
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    );
  }

  return (
    <Show when={shouldShow()}>
      <div
        ref={(el) => {
          rootEl = el;
        }}
        data-layout-prop-count={isCollapsed() ? 0 : totalPropCount()}
        class={[
          "page-props-section",
          "layout-props-wrap",
          totalPropCount() > 0 && !isCollapsed() ? "has-props" : "",
          isCollapsed() && totalPropCount() > 0 ? "props-collapsed" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <Show when={!isCollapsed() && totalPropCount() > 0}>
          <div class="page-props-rows">
            <For each={modelFields()}>
              {(f, idx) => (
                <div
                  data-layout-prop-slot={idx()}
                  class={
                    props.focusedSlot === idx()
                      ? "page-prop-row item-row-focused"
                      : "page-prop-row"
                  }
                  title={cleanFieldDoc(f)}
                  onClick={() => props.onFocusSlot?.(idx())}
                >
                  <div class="page-prop-key">
                    <Show when={formulaExprOf(f) !== null}>
                      <span class="computed-glyph">ƒ </span>
                    </Show>
                    <Show when={rollupSpecOf(f) !== null}>
                      <span class="computed-glyph">Σ </span>
                    </Show>
                    <span>{f.name}</span>
                  </div>
                  <div class="page-prop-val">{renderFieldControl(f)}</div>
                </div>
              )}
            </For>

            <For each={customKeys()}>
              {(k, idx) => {
                const slotIdx = () => modelFields().length + idx();
                return (
                  <div
                    data-layout-prop-slot={slotIdx()}
                    class={
                      props.focusedSlot === slotIdx()
                        ? "page-prop-row item-row-focused"
                        : "page-prop-row"
                    }
                    onClick={() => props.onFocusSlot?.(slotIdx())}
                  >
                    <div class="page-prop-key">{k}</div>
                    <div class="page-prop-val row" style="gap: 4px">
                      <div style="flex: 1; min-width: 0">
                        <WikilinkPropField
                          value={String(props.node.props[k] ?? "")}
                          allNodes={props.allNodes}
                          onOpenWikilink={props.onOpenWikilink}
                          onCommit={(val) => props.onUpdateProp(props.node, k, val)}
                        />
                      </div>
                      <button
                        type="button"
                        class="icon-btn danger-hover page-prop-del"
                        title={`Delete "${k}" property`}
                        onClick={() => props.onUpdateProp(props.node, k, "")}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>

        <Show when={!addingProp()}>
          <div class="page-props-footer">
            <button
              type="button"
              data-layout-prop-slot={isCollapsed() ? 0 : totalPropCount()}
              class={
                props.focusedSlot === (isCollapsed() ? 0 : totalPropCount()) && !footerOnToggle()
                  ? "page-add-prop-quiet item-row-focused"
                  : "page-add-prop-quiet"
              }
              onClick={() => {
                props.onFocusSlot?.(isCollapsed() ? 0 : totalPropCount());
                setCollapsed(false);
                if (props.onAddCollectionProperty) setNewPropMode("typed");
                setAddingProp(true);
              }}
            >
              + Add property
            </button>
            <Show when={totalPropCount() > 0}>
              <button
                type="button"
                class={
                  props.focusedSlot === (isCollapsed() ? 0 : totalPropCount()) && footerOnToggle()
                    ? "page-add-prop-quiet page-props-toggle item-row-focused"
                    : "page-add-prop-quiet page-props-toggle"
                }
                title="Show / hide properties (P)"
                onClick={() => setCollapsed(!isCollapsed())}
              >
                {isCollapsed()
                  ? `Show ${totalPropCount()} ${totalPropCount() === 1 ? "property" : "properties"}`
                  : "Hide"}
              </button>
            </Show>
          </div>
        </Show>

        <Show when={addingProp()}>
          <div
            class="page-prop-add-box"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setAddingProp(false);
              }
            }}
          >
            <Show when={props.onAddCollectionProperty}>
              <div class="segmented" style="align-self: flex-start">
                <button
                  type="button"
                  class={newPropMode() === "typed" ? "active" : ""}
                  onClick={() => setNewPropMode("typed")}
                >
                  Collection Property
                </button>
                <button
                  type="button"
                  class={newPropMode() === "custom" ? "active" : ""}
                  onClick={() => setNewPropMode("custom")}
                >
                  Page Field
                </button>
              </div>
            </Show>

            <Show
              when={newPropMode() === "typed" && props.onAddCollectionProperty}
              fallback={
                <form class="page-prop-add-form" onSubmit={handleAddCustomProp}>
                  <input
                    class="input compact"
                    style="width: 150px"
                    ref={(el) => queueMicrotask(() => el.focus())}
                    value={newPropKey()}
                    onInput={(e) => setNewPropKey(e.currentTarget.value)}
                    placeholder="property_name"
                  />
                  <input
                    class="input compact"
                    style="flex: 1"
                    value={newPropVal()}
                    onInput={(e) => setNewPropVal(e.currentTarget.value)}
                    placeholder="value..."
                  />
                  <button type="submit" class="btn primary compact">
                    Add
                  </button>
                  <button
                    type="button"
                    class="popover-ghost"
                    onClick={() => setAddingProp(false)}
                  >
                    Cancel
                  </button>
                </form>
              }
            >
              <form
                class="add-prop-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = newPropKey().trim().replace(/,/g, "");
                  if (!clean) return;
                  const t = newPropType();
                  const optRes =
                    t === "select" || t === "multiselect"
                      ? optionDraftsToResult(newPropOpts())
                      : null;
                  props.onAddCollectionProperty?.(props.node, {
                    name: clean,
                    type: t,
                    ...(optRes
                      ? { choices: optRes.choices, choiceColors: optRes.choiceColors }
                      : {}),
                    ...(t === "relation" ? { relationTarget: newPropRel() || "any" } : {}),
                    ...(newPropDef().trim() ? { defaultValue: newPropDef().trim() } : {}),
                  });
                  setNewPropKey("");
                  setNewPropOpts([]);
                  setNewPropDef("");
                  setAddingProp(false);
                }}
              >
                <div class="row" style="gap: 6px; flex-wrap: wrap">
                  <input
                    class="input compact"
                    style="flex: 1; min-width: 140px"
                    ref={(el) => queueMicrotask(() => el.focus())}
                    value={newPropKey()}
                    onInput={(e) => setNewPropKey(e.currentTarget.value)}
                    placeholder="Property name (e.g. Status, Priority, Owner)"
                  />
                  <select
                    class="input compact"
                    value={newPropType()}
                    onChange={(e) => setNewPropType(e.currentTarget.value as CollectionFieldType)}
                  >
                    <option value="select">Select</option>
                    <option value="multiselect">Multi-select</option>
                    <option value="text">Text</option>
                    <option value="number">Number</option>
                    <option value="checkbox">Checkbox</option>
                    <option value="date">Date</option>
                    <option value="url">URL</option>
                    <option value="relation">Relation</option>
                  </select>
                </div>
                <Show when={newPropType() === "select" || newPropType() === "multiselect"}>
                  <SelectOptionsEditor
                    items={newPropOpts()}
                    onChange={setNewPropOpts}
                  />
                </Show>
                <Show when={newPropType() === "relation"}>
                  <input
                    class="input compact"
                    value={newPropRel()}
                    onInput={(e) => setNewPropRel(e.currentTarget.value)}
                    placeholder="Target model or 'any'"
                  />
                </Show>
                <div class="row" style="gap: 6px">
                  <button type="submit" class="btn primary compact">
                    Add Property
                  </button>
                  <button
                    type="button"
                    class="popover-ghost"
                    onClick={() => setAddingProp(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  );
}
