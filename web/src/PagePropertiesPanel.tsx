import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { MobileSheetPortal } from "./MobileSheetPortal";
import { isNarrowViewport } from "./app/mobile";
import { canEdit } from "./app/access";
import {
  IconCalendar,
  IconCheckSquare,
  IconChevron,
  IconChevronsUpDown,
  IconFileText,
  IconHash,
  IconLink,
  IconList,
  IconMail,
  IconPhone,
  IconStar,
  IconTag,
  IconZap,
} from "./Icons";
import {
  choiceColorsOf,
  cleanFieldDoc,
  collectionFieldToFormField,
  currencySymbolOf,
  formatCurrencyValue,
  formatMultiValue,
  formatWikilinkOption,
  getNodeTitleSet,
  isComputedField,
  isCurrencyField,
  isInternalPropKey,
  isMultiSelectField,
  isProgressField,
  isRatingField,
  multiSelectChoicesOf,
  tagColorForValue,
  parseCheckboxValue,
  parseFlatDcf,
  parseMultiValue,
  parseProgressValue,
  parseRatingValue,
  parseWikilinkValue,
  formatRelationIds,
  ratingMaxOf,
  relationCandidatesAny,
  relationTargetOf,
  resolveDynamicSelectChoices,
  resolveRelationNodes,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type FormField,
  type Model,
  type ModelForm,
  type PageBlock,
  type PropValue,
  type TrackrNode,
} from "./api";
import { parseHttpUrl } from "./collectionEngine";
import { pageViewOf, viewIcon } from "./pageView";
import { evaluateComputedField } from "./formulas";
import { DateRangeInput } from "./InlineCellEditors";
import {
  CORE_PROPERTY_TYPES,
  DefaultValueEditor,
  optionDraftsToResult,
  SelectOptionsEditor,
  type OptionDraft,
} from "./PropertyEditorParts";
import { SelectPillLabel, WikilinkPropField } from "./WikilinkText";

const PROPS_COLLAPSED_STORAGE_KEY = "trackr.propsCollapsed.v1";

/** Whether properties are hidden; one setting shared by every page. */
export function loadPropsCollapsed(): boolean {
  try {
    return localStorage.getItem(PROPS_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function savePropsCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(PROPS_COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

/** The typed fields a page shows: its models' fields, then its collection's. */
export function pageModelFields(
  node: TrackrNode,
  formsByModel: Record<string, ModelForm>,
  collectionFields: CollectionFieldSpec[] | undefined,
): FormField[] {
  const seen = new Set<string>();
  const out: FormField[] = [];
  for (const m of node.models) {
    for (const f of formsByModel[m]?.fields ?? []) {
      if (!seen.has(f.name)) {
        seen.add(f.name);
        out.push(f);
      }
    }
  }
  for (const spec of collectionFields ?? []) {
    if (!spec.name || seen.has(spec.name)) continue;
    seen.add(spec.name);
    out.push(collectionFieldToFormField(spec));
  }
  return out;
}

/** The page's own properties that no field describes. */
export { isModelFieldFilled, pageVisibleModelFields } from "./pagePropsHelpers";
import { isModelFieldFilled, pageVisibleModelFields } from "./pagePropsHelpers";

export function pageCustomKeys(node: TrackrNode, fields: FormField[]): string[] {
  const mkeys = new Set(fields.map((f) => f.name));
  return Object.keys(node.props).filter(
    (k) => !mkeys.has(k) && !isInternalPropKey(k) && node.props[k] !== "",
  );
}

function isTagPropName(name: string): boolean {
  const low = name.trim().toLowerCase();
  return low === "tag" || low === "tags";
}

function parseTagTokens(raw: PropValue | undefined): string[] {
  if (raw === undefined || raw === null) return [];
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x).trim().replace(/^#/, "")).filter(Boolean);
  }
  return String(raw)
    .split(",")
    .map((s) => s.trim().replace(/^#/, ""))
    .filter(Boolean);
}

function renderPropTypeIcon(f: FormField) {
  const size = 13;
  const cls = "page-prop-type-icon";
  if (isComputedField(f)) return <IconZap size={size} class={cls} />;
  if (relationTargetOf(f)) return <IconLink size={size} class={cls} />;
  if (isTagPropName(f.name) || f.widget === "select") return <IconTag size={size} class={cls} />;
  if (isMultiSelectField(f)) return <IconList size={size} class={cls} />;
  if (f.widget === "checkbox") return <IconCheckSquare size={size} class={cls} />;
  if (f.widget === "date" || f.widget === "datetime") return <IconCalendar size={size} class={cls} />;
  if (isRatingField(f)) return <IconStar size={size} class={cls} />;
  if (f.widget === "number" || isCurrencyField(f) || isProgressField(f)) {
    return <IconHash size={size} class={cls} />;
  }
  const fmt = (f.format || "").toLowerCase();
  if (fmt === "url" || f.widget === "url") return <IconLink size={size} class={cls} />;
  if (fmt === "email" || f.widget === "email") return <IconMail size={size} class={cls} />;
  if (fmt === "phone") return <IconPhone size={size} class={cls} />;
  return <IconFileText size={size} class={cls} />;
}

function renderCustomPropIcon(key: string, val: PropValue | undefined) {
  const size = 13;
  const cls = "page-prop-type-icon";
  if (isTagPropName(key)) return <IconTag size={size} class={cls} />;
  if (typeof val === "boolean") return <IconCheckSquare size={size} class={cls} />;
  if (typeof val === "number") return <IconHash size={size} class={cls} />;
  const str = String(val ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return <IconCalendar size={size} class={cls} />;
  if (/^https?:\/\//i.test(str)) return <IconLink size={size} class={cls} />;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str)) return <IconMail size={size} class={cls} />;
  return <IconFileText size={size} class={cls} />;
}

function TagPillsPropField(props: {
  value: PropValue | undefined;
  readonly?: boolean;
  placeholder?: string;
  onCommit: (next: string) => void;
}) {
  const [editing, setEditing] = createSignal(false);
  let cancelled = false;
  const tokens = () => parseTagTokens(props.value);

  return (
    <Show
      when={editing() && !props.readonly}
      fallback={
        <div
          class={props.readonly ? "page-prop-tags-view" : "page-prop-tags-view clickable"}
          role={props.readonly ? undefined : "button"}
          tabindex={props.readonly ? undefined : 0}
          onClick={() => {
            if (!props.readonly) setEditing(true);
          }}
          onKeyDown={(e) => {
            if (!props.readonly && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              setEditing(true);
            }
          }}
        >
          <Show
            when={tokens().length > 0}
            fallback={<span class="prop-pill-empty">{props.placeholder || "Empty"}</span>}
          >
            <For each={tokens()}>
              {(tag) => <span class="prop-tag-pill">#{tag}</span>}
            </For>
          </Show>
        </div>
      }
    >
      <input
        class="page-prop-input"
        type="text"
        value={tokens().join(", ")}
        placeholder={props.placeholder || "tag1, tag2"}
        ref={(el) => {
          queueMicrotask(() => {
            el.focus();
            el.select();
          });
        }}
        onBlur={(e) => {
          if (cancelled) {
            cancelled = false;
            setEditing(false);
            return;
          }
          const next = e.currentTarget.value.trim();
          setEditing(false);
          if (next !== String(props.value ?? "").trim()) {
            props.onCommit(next);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancelled = true;
            setEditing(false);
          } else if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.blur();
          }
        }}
      />
    </Show>
  );
}

export interface PagePropertiesPanelProps {
  node: TrackrNode;
  allNodes: TrackrNode[];
  allBlocks?: PageBlock[];
  formsByModel: Record<string, ModelForm>;
  availableModels?: Model[];
  collectionFields?: CollectionFieldSpec[];
  onUpdateProp: (node: TrackrNode, key: string, val: PropValue) => void;
  onAddCollectionProperty?: (node: TrackrNode, spec: CollectionFieldSpec) => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenWikilink: (targetTitle: string, inNewTab?: boolean) => void;
  onQuickCreateInSourceCollection?: (sourceBlockId: number, title: string) => Promise<void>;
  collapsed: boolean;
  onSetCollapsed: (collapsed: boolean) => void;
  /** Highlighted row: 0..count-1 are properties, count is the "+ Add property" row; -1 none. */
  focusedSlot: number;
  onFocusSlot: (slot: number) => void;
  /** Rows also carry data-item-slot = slotBase + row, for pages that number title and text too. */
  slotBase?: number;
  /** Bumped to open the add-property box (Shift+A or +). */
  startAddTick?: number;
  /** Leave the panel downward; omit when nothing is below, so the last row keeps focus. */
  onExitDown?: () => void;
  /** Leave the panel upward from the first row; omit to keep focus there. */
  onExitUp?: () => void;
  /** Opens the page's Model picker (surfaces a quiet + Model button when no models are attached). */
  onOpenModelPicker?: () => void;
  /** Notifies parent when the currently visible model fields list changes (e.g. toggling "+N empty"). */
  onVisibleModelFieldsChange?: (fields: FormField[]) => void;
  onToast?: (msg: string, canUndo?: boolean, durationMs?: number) => void;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  paneActive?: boolean;
}

/**
 * The properties every page shows under its header: model and collection
 * fields, the page's own properties, "+ Add property" and Hide / Show.
 * j/k/h/l, Enter and Escape work on the highlighted row.
 */
export function PagePropertiesPanel(props: PagePropertiesPanelProps) {
  let rootEl: HTMLDivElement | undefined;
  let newPropKeyEl: HTMLInputElement | undefined;
  let newPropValEl: HTMLInputElement | undefined;
  const [openPropPicker, setOpenPropPicker] = createSignal<string | null>(null);
  const [showEmptyProps, setShowEmptyProps] = createSignal(false);
  const [relPickerFilter, setRelPickerFilter] = createSignal("");
  const [relPickerIdx, setRelPickerIdx] = createSignal(0);
  const [selectPickerIdx, setSelectPickerIdx] = createSignal(0);
  const [sourceAddDraft, setSourceAddDraft] = createSignal<Record<string, string>>({});
  const [addingProp, setAddingProp] = createSignal(false);
  const [newPropMode, setNewPropMode] = createSignal<"typed" | "custom">("custom");
  const [newPropKey, setNewPropKey] = createSignal("");
  const [newPropVal, setNewPropVal] = createSignal("");
  const [newPropType, setNewPropType] = createSignal<CollectionFieldType>("text");
  const [newPropOpts, setNewPropOpts] = createSignal<OptionDraft[]>([]);
  const [newPropRel, setNewPropRel] = createSignal("any");
  const [newPropCurrencySym, setNewPropCurrencySym] = createSignal("$");
  const [newPropTwoWay, setNewPropTwoWay] = createSignal(false);
  const [newPropReverseField, setNewPropReverseField] = createSignal("");
  const [newPropReverseBlockId, setNewPropReverseBlockId] = createSignal("");
  const [newPropDef, setNewPropDef] = createSignal("");

  const availableCollectionBlocks = createMemo(() =>
    (props.allBlocks ?? [])
      .filter((b) => b.kind === "collection")
      .map((b) => {
        const c = parseFlatDcf(b.config_dcf);
        const containerTitle = props.allNodes.find((n) => n.id === b.container_id)?.title ?? "";
        const title = c.title || containerTitle || `Collection #${b.id}`;
        return { id: b.id, title, containerTitle };
      }),
  );

  const isCollapsed = () => props.collapsed;
  // On the footer row, l moves the highlight from "+ Add property" to the Hide / Show button.
  const [footerOnToggle, setFooterOnToggle] = createSignal(false);
  createEffect(
    () => props.focusedSlot,
    (slot) => {
      if (slot < 0) setFooterOnToggle(false);
    },
  );

  const setCollapsed = (next: boolean) => {
    if (isCollapsed() !== next) props.onSetCollapsed(next);
  };

  function startAdding() {
    setCollapsed(false);
    if (props.onAddCollectionProperty) setNewPropMode("typed");
    setAddingProp(true);
  }

  let lastAddTick = props.startAddTick ?? 0;
  createEffect(
    () => props.startAddTick ?? 0,
    (tick) => {
      if (tick === lastAddTick) return;
      lastAddTick = tick;
      startAdding();
    },
  );

  let lastNodeId = props.node.id;
  createEffect(
    () => props.node.id,
    (id) => {
      if (id === lastNodeId) return;
      lastNodeId = id;
      setAddingProp(false);
      setShowEmptyProps(false);
      setOpenPropPicker(null);
      setRelPickerFilter("");
    },
  );

  const slotAttr = (local: number) =>
    props.slotBase !== undefined ? props.slotBase + local : undefined;

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (openPropPicker() === null) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (!t?.closest(".prop-picker-anchor, .collection-toolbar-portal")) {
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
      const inPeek = Boolean(rootEl?.closest(".peek-panel"));
      if (!inPeek && props.paneActive === false) return;
      const slot = props.focusedSlot;
      if (slot < 0) return;
      if (document.querySelector(".modal-backdrop")) return;
      // A page under an open peek leaves the keys to the peek.
      if (!inPeek && document.querySelector(".peek-backdrop")) return;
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
      const visibleCount = isCollapsed() ? 0 : visiblePropCount();
      const maxSlot = visibleCount; // 0..visibleCount-1 = prop rows, visibleCount = "+ Add property"

      const clearInnerFocus = () => {
        const active = document.activeElement;
        if (active instanceof HTMLElement && rootEl?.contains(active)) {
          active.blur();
        }
        if (openPropPicker() !== null) {
          setOpenPropPicker(null);
          setRelPickerFilter("");
        }
      };

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        clearInnerFocus();
        props.onFocusSlot(-1);
        return;
      }
      if (e.key === "ArrowDown" || (!e.shiftKey && low === "j")) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        clearInnerFocus();
        setFooterOnToggle(false);
        if (slot < maxSlot) {
          props.onFocusSlot(slot + 1);
          queueMicrotask(() => {
            rootEl
              ?.querySelector(`[data-prop-slot="${slot + 1}"]`)
              ?.scrollIntoView({ block: "nearest" });
          });
        } else if (props.onExitDown) {
          props.onFocusSlot(-1);
          props.onExitDown();
        }
        return;
      }
      if (e.key === "ArrowUp" || (!e.shiftKey && low === "k")) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        clearInnerFocus();
        setFooterOnToggle(false);
        if (slot === 0 && props.onExitUp) {
          props.onFocusSlot(-1);
          props.onExitUp();
          return;
        }
        const next = Math.max(0, slot - 1);
        props.onFocusSlot(next);
        queueMicrotask(() => {
          rootEl
            ?.querySelector(`[data-prop-slot="${next}"]`)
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
          props.onFocusSlot(collapse ? 0 : visiblePropCount());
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

  const modelFields = createMemo(() =>
    pageModelFields(props.node, props.formsByModel, props.collectionFields),
  );

  const customKeys = createMemo(() => pageCustomKeys(props.node, modelFields()));

  const isFieldFilled = (f: FormField): boolean => isModelFieldFilled(props.node, f);

  const filledModelFields = createMemo(() => modelFields().filter(isFieldFilled));
  const emptyModelFields = createMemo(() => modelFields().filter((f) => !isFieldFilled(f)));

  const hasAnyFilledProp = () => filledModelFields().length + customKeys().length > 0;
  const visibleModelFields = createMemo(() =>
    pageVisibleModelFields(props.node, modelFields(), customKeys(), showEmptyProps()),
  );
  createEffect(visibleModelFields, (fields) => {
    props.onVisibleModelFieldsChange?.(fields);
  });
  const hiddenEmptyCount = () =>
    showEmptyProps() || !hasAnyFilledProp() ? 0 : emptyModelFields().length;

  const totalPropCount = () => modelFields().length + customKeys().length;
  const visiblePropCount = () => visibleModelFields().length + customKeys().length;

  function cycleFocusedProperty(slot: number, dir: -1 | 1): boolean {
    if (isCollapsed()) return false;
    const mFields = visibleModelFields();
    if (slot < 0 || slot >= mFields.length) return false;
    const f = mFields[slot];
    if (!f) return false;
    if (f.widget === "checkbox" || typeof props.node.props[f.name] === "boolean") {
      props.onUpdateProp(props.node, f.name, !parseCheckboxValue(props.node.props[f.name]));
      return true;
    }
    if (f.widget === "select" && !isMultiSelectField(f) && f.choices.length > 0) {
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
    if (isRatingField(f)) {
      const max = ratingMaxOf(f);
      const cur = parseRatingValue(props.node.props[f.name], max);
      const next = Math.max(0, Math.min(max, cur + dir));
      props.onUpdateProp(props.node, f.name, next === 0 ? "" : next);
      return true;
    }
    if (isProgressField(f)) {
      const cur = parseProgressValue(props.node.props[f.name]) ?? 0;
      const next = Math.max(0, Math.min(100, cur + dir * 10));
      props.onUpdateProp(props.node, f.name, next);
      return true;
    }
    return false;
  }

  function activateFocusedSlot(slot: number) {
    if (!canEdit()) return;
    const visibleCount = isCollapsed() ? 0 : visiblePropCount();
    if (slot >= visibleCount) {
      startAdding();
      return;
    }
    const mFields = visibleModelFields();
    if (slot >= 0 && slot < mFields.length) {
      const f = mFields[slot];
      if (f && (f.widget === "checkbox" || typeof props.node.props[f.name] === "boolean")) {
        props.onUpdateProp(props.node, f.name, !parseCheckboxValue(props.node.props[f.name]));
        return;
      }
    }
    const rowEl = rootEl?.querySelector(`[data-prop-slot="${slot}"]`);
    if (rowEl instanceof HTMLElement) {
      const trigger = rowEl.querySelector(".prop-picker-trigger, .prop-picker-change-btn");
      if (trigger instanceof HTMLElement) {
        trigger.click();
        return;
      }
      const wikiView = rowEl.querySelector(".page-prop-wikilink-view");
      if (wikiView instanceof HTMLElement) {
        wikiView.click();
        return;
      }
      const focusable = rowEl.querySelector("input, select, textarea, button");
      if (focusable instanceof HTMLElement) {
        focusable.focus();
        if (focusable instanceof HTMLInputElement && focusable.type !== "checkbox") {
          focusable.select();
        }
      }
    }
  }

  function handleAddCustomProp(ev: SubmitEvent) {
    ev.preventDefault();
    const k = newPropKey().trim();
    const v = newPropVal().trim();
    if (!k) {
      newPropKeyEl?.focus();
      return;
    }
    if (!v) {
      newPropValEl?.focus();
      return;
    }
    props.onUpdateProp(props.node, k, v);
    setNewPropKey("");
    setNewPropVal("");
    setAddingProp(false);
  }

  function renderFieldControl(f: FormField) {
    if (isComputedField(f)) {
      const res = createMemo(() =>
        evaluateComputedField(props.node, f, props.allNodes, props.formsByModel),
      );
      return (
        <Show when={res()} fallback={<span class="muted">—</span>}>
          {(r) => (
            <Show
              when={r().percent !== undefined}
              fallback={
                <span class="computed-pill">
                  <span class="computed-glyph">{r().kind === "formula" ? "ƒ" : "Σ"}</span>
                  <span>{r().display || "—"}</span>
                </span>
              }
            >
              {(() => {
                const pct = () => Math.max(0, Math.min(100, r().percent ?? 0));
                return (
                  <span class="rollup-progress" style="min-width: 140px">
                    <span class="rollup-bar-track" style="width: 96px">
                      <span class="rollup-bar-fill" style={{ width: `${pct()}%` }} />
                    </span>
                    <span class="rollup-pct">{pct()}%</span>
                  </span>
                );
              })()}
            </Show>
          )}
        </Show>
      );
    }

    const raw = () => props.node.props[f.name];
    const relTarget = relationTargetOf(f);
    if (relTarget) {
      const linkedList = () => resolveRelationNodes(props.allNodes, props.node.props[f.name]);
      const linkedIdSet = () => new Set(linkedList().map((n) => n.id));
      const candidates = () => relationCandidatesAny(props.allNodes, relTarget, props.node.id);
      const pickerOpen = () => openPropPicker() === f.name;
      const filteredCandidates = () => {
        const q = relPickerFilter().trim().toLowerCase();
        const list = candidates();
        if (!q) return list;
        return list.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            c.models.some((m) => m.toLowerCase().includes(q)) ||
            String(c.id) === q,
        );
      };
      const toggleLinkId = (id: number) => {
        const cur = linkedList().map((n) => n.id);
        const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
        props.onUpdateProp(props.node, f.name, formatRelationIds(next));
      };
      return (
        <div class="popover-anchor prop-picker-anchor row" style="gap: 5px; flex: 1; min-width: 0; flex-wrap: wrap">
          <For each={linkedList()}>
            {(target) => (
              <span class="relation-pill-wrap">
                <button
                  type="button"
                  class="relation-pill"
                  data-preview-node-id={target.id}
                  title={`Open "${target.title}" (⌘/Ctrl+Click for new tab)`}
                  onClick={(e) => {
                    if ((e.metaKey || e.ctrlKey) && props.onOpenNodeNewTab) {
                      props.onOpenNodeNewTab(target);
                    } else {
                      props.onOpenNode(target);
                    }
                  }}
                >
                  <span>⇄</span>
                  <span>{target.title}</span>
                </button>
                <Show when={canEdit()}>
                  <button
                    type="button"
                    class="relation-unlink-btn"
                    title={`Unlink "${target.title}"`}
                    aria-label={`Unlink ${target.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleLinkId(target.id);
                    }}
                  >
                    ×
                  </button>
                </Show>
              </span>
            )}
          </For>
          <Show when={canEdit()}>
            <button
              type="button"
              class={linkedList().length > 0 ? "prop-picker-change-btn" : "prop-picker-trigger"}
              title="Link any page, collection, canvas, or item"
              aria-expanded={pickerOpen() ? "true" : "false"}
              onClick={(e) => {
                e.stopPropagation();
                setRelPickerFilter("");
                setOpenPropPicker(pickerOpen() ? null : f.name);
              }}
            >
              <Show when={linkedList().length === 0} fallback={<span>+</span>}>
                <span class="prop-pill-empty">+ Link anything</span>
              </Show>
            </button>
          </Show>
          <Show when={pickerOpen()}>
            <MobileSheetPortal
              onClose={() => {
                setOpenPropPicker(null);
                setRelPickerFilter("");
              }}
            >
              <div
                class="base-popover prop-picker-popover"
                style="left: 0; top: calc(100% + 4px); min-width: 248px"
                onClick={(e) => e.stopPropagation()}
              >
              <Show when={isNarrowViewport()}>
                <div class="opt-picker-hint" style="padding: 4px 6px 6px">
                  <span>{f.name}</span>
                  <button
                    type="button"
                    class="popover-ghost accent"
                    onClick={() => {
                      setOpenPropPicker(null);
                      setRelPickerFilter("");
                    }}
                  >
                    Done
                  </button>
                </div>
              </Show>
              <input
                class="input compact"
                style="margin: 4px 6px 6px; width: calc(100% - 12px)"
                placeholder="Search any page, collection, or item…"
                value={relPickerFilter()}
                ref={(el) => {
                  setRelPickerIdx(0);
                  if (!isNarrowViewport()) queueMicrotask(() => el.focus());
                }}
                onInput={(e) => {
                  setRelPickerFilter(e.currentTarget.value);
                  setRelPickerIdx(0);
                }}
                onKeyDown={(e) => {
                  const list = filteredCandidates().slice(0, 80);
                  if (e.key === "ArrowDown" && list.length > 0) {
                    e.preventDefault();
                    setRelPickerIdx((i) => (i + 1) % list.length);
                  } else if (e.key === "ArrowUp" && list.length > 0) {
                    e.preventDefault();
                    setRelPickerIdx((i) => (i - 1 + list.length) % list.length);
                  } else if (e.key === "Enter" && list.length > 0) {
                    e.preventDefault();
                    const pick = list[Math.min(relPickerIdx(), list.length - 1)] ?? list[0];
                    if (pick) toggleLinkId(pick.id);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setOpenPropPicker(null);
                    setRelPickerFilter("");
                  }
                }}
              />
              <div class="popover-list" style="max-height: 240px; overflow-y: auto">
                <For each={filteredCandidates().slice(0, 80)}>
                  {(cand, idx) => {
                    const isCurrent = () => linkedIdSet().has(cand.id);
                    const isKb = () => idx() === relPickerIdx();
                    return (
                      <button
                        type="button"
                        class={[
                          "popover-item",
                          isCurrent() ? "active" : "",
                          isKb() ? "is-kb-active" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        style={isKb() ? "background: var(--subtle-bg)" : undefined}
                        onMouseEnter={() => setRelPickerIdx(idx())}
                        onClick={() => toggleLinkId(cand.id)}
                      >
                        <span class="base-view-icon">{viewIcon(pageViewOf(cand))}</span>
                        <span class="popover-item-label">{cand.title || "Untitled"}</span>
                        <Show when={cand.models.length > 0}>
                          <span class="popover-item-meta">{cand.models[0]}</span>
                        </Show>
                        <Show when={isCurrent()}>
                          <span class="popover-check">✓</span>
                        </Show>
                      </button>
                    );
                  }}
                </For>
                <Show when={filteredCandidates().length === 0}>
                  <div class="muted" style="padding: 6px 8px; font-size: 12px">
                    No matching pages
                  </div>
                </Show>
              </div>
              <Show when={linkedList().length > 0}>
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
                    <span class="popover-item-label">Clear all links</span>
                  </button>
                </div>
              </Show>
              </div>
            </MobileSheetPortal>
          </Show>
        </div>
      );
    }

    if (isMultiSelectField(f)) {
      const staticOpts = multiSelectChoicesOf(f);
      const dyn = resolveDynamicSelectChoices(f, props.allNodes, props.allBlocks);
      const opts = (() => {
        if (dyn.choices.length === 0) return staticOpts;
        const seen = new Set(dyn.choices.map((c) => c.toLowerCase()));
        return [...dyn.choices, ...staticOpts.filter((c) => !seen.has(c.toLowerCase()))];
      })();
      const colMap = choiceColorsOf(f);
      const selected = () => parseMultiValue(raw());
      const tagStyle = isTagPropName(f.name);
      return (
        <div class="source-chip-list">
          <For each={opts}>
            {(opt) => {
              const active = () => selected().includes(opt);
              const color = tagColorForValue(opt, colMap);
              const cleanOpt = opt.replace(/^#/, "");
              return (
                <span
                  role="button"
                  tabindex={canEdit() ? 0 : -1}
                  class={
                    tagStyle
                      ? `prop-tag-pill ${canEdit() ? "clickable" : ""} ${active() ? "multi-on" : "multi-off"}`
                      : `npill npill-${color} ${canEdit() ? "clickable" : ""} ${active() ? "multi-on" : "multi-off"}`
                  }
                  onClick={() => {
                    if (!canEdit()) return;
                    const cur = selected();
                    const next = cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt];
                    props.onUpdateProp(props.node, f.name, formatMultiValue(next, f.dcf_type));
                  }}
                  onKeyDown={(e) => {
                    if ((e.key === "Enter" || e.key === " ") && canEdit()) {
                      e.preventDefault();
                      const cur = selected();
                      const next = cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt];
                      props.onUpdateProp(props.node, f.name, formatMultiValue(next, f.dcf_type));
                    }
                  }}
                >
                  <span>{active() ? (tagStyle ? "#" : "✓") : "+"}</span>
                  <SelectPillLabel
                    value={tagStyle ? cleanOpt : opt}
                    allNodes={props.allNodes}
                    onOpenWikilink={active() ? props.onOpenWikilink : undefined}
                    disableNav={!active()}
                  />
                </span>
              );
            }}
          </For>
          <Show when={dyn.sourceBlock && canEdit() && props.onQuickCreateInSourceCollection}>
            <form
              class="row"
              style="gap: 4px; align-items: center"
              onSubmit={(e) => {
                e.preventDefault();
                const title = (sourceAddDraft()[f.name] ?? "").trim().replace(/,/g, "");
                if (!title || !dyn.sourceBlock) return;
                void props.onQuickCreateInSourceCollection?.(dyn.sourceBlock.id, title);
                const opt = formatWikilinkOption(title);
                if (opt) {
                  const cur = selected();
                  const next = cur.includes(opt) ? cur : [...cur, opt];
                  props.onUpdateProp(props.node, f.name, formatMultiValue(next, f.dcf_type));
                }
                setSourceAddDraft((prev) => ({ ...prev, [f.name]: "" }));
              }}
            >
              <input
                class="input compact"
                style="width: 132px; font-size: 11.5px; padding: 2px 6px"
                value={sourceAddDraft()[f.name] ?? ""}
                onInput={(e) =>
                  setSourceAddDraft((prev) => ({ ...prev, [f.name]: e.currentTarget.value }))
                }
                placeholder={`+ Add to ${dyn.sourceTitle}…`}
              />
            </form>
          </Show>
        </div>
      );
    }

    if (f.widget === "select") {
      const colMap = choiceColorsOf(f);
      const dyn = resolveDynamicSelectChoices(f, props.allNodes, props.allBlocks);
      const selectOpts = (() => {
        if (dyn.choices.length === 0) return f.choices;
        const seen = new Set(dyn.choices.map((c) => c.toLowerCase()));
        return [...dyn.choices, ...f.choices.filter((c) => !seen.has(c.toLowerCase()))];
      })();
      const val = () => String(props.node.props[f.name] ?? f.default ?? "");
      const color = () => tagColorForValue(val(), colMap);
      const pickerOpen = () => openPropPicker() === f.name;
      return (
        <div class="popover-anchor prop-picker-anchor">
          <div class="row" style="gap: 4px; align-items: center">
            <button
              type="button"
              class="prop-picker-trigger"
              disabled={!canEdit()}
              aria-expanded={pickerOpen() ? "true" : "false"}
              onClick={(e) => {
                e.stopPropagation();
                if (!canEdit()) return;
                setOpenPropPicker(pickerOpen() ? null : f.name);
              }}
            >
              <Show when={val()} fallback={<span class="prop-pill-empty">Empty</span>}>
                <span class={`npill npill-${color()} clickable prop-select-pill`}>
                  <span class={`status-mini-dot ndot-${color()}`} />
                  <SelectPillLabel value={val()} allNodes={props.allNodes} disableNav={true} />
                  <IconChevronsUpDown size={11} class="prop-pill-caret" />
                </span>
              </Show>
            </button>
            {(() => {
              const cur = val();
              if (!cur) return null;
              const wl = parseWikilinkValue(cur);
              const titles = getNodeTitleSet(props.allNodes);
              const target = wl
                ? wl.target
                : titles.has(cur.trim().toLowerCase())
                  ? cur.trim()
                  : null;
              const exists = Boolean(target && titles.has(target.toLowerCase()));
              return (
                <Show when={target}>
                  <button
                    type="button"
                    class={exists ? "icon-btn opt-jump-btn" : "icon-btn opt-jump-btn unresolved"}
                    title={
                      exists
                        ? `Open "${target}" (⌘-click for new tab)`
                        : `Create & open "${target}" (not created yet)`
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onOpenWikilink(target!, e.metaKey || e.ctrlKey);
                    }}
                  >
                    {exists ? "↗" : "◌"}
                  </button>
                </Show>
              );
            })()}
          </div>
          <Show when={pickerOpen()}>
            <MobileSheetPortal onClose={() => setOpenPropPicker(null)}>
              <div
                class="base-popover prop-picker-popover"
                style="left: 0; top: calc(100% + 4px); min-width: 176px; outline: none"
                tabindex={-1}
                ref={(el) => {
                  const curIdx = selectOpts.indexOf(val());
                  setSelectPickerIdx(curIdx >= 0 ? curIdx : 0);
                  if (!isNarrowViewport()) queueMicrotask(() => el.focus());
                }}
                onKeyDown={(e) => {
                  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setOpenPropPicker(null);
                    }
                    return;
                  }
                  const hasClear = Boolean(val());
                  const total = selectOpts.length + (hasClear ? 1 : 0);
                  if (e.key === "ArrowDown" && total > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    setSelectPickerIdx((i) => (i + 1) % total);
                  } else if (e.key === "ArrowUp" && total > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    setSelectPickerIdx((i) => (i - 1 + total) % total);
                  } else if (e.key === "Enter" && total > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    const i = Math.min(selectPickerIdx(), total - 1);
                    if (i < selectOpts.length) {
                      props.onUpdateProp(props.node, f.name, selectOpts[i]);
                    } else if (hasClear) {
                      props.onUpdateProp(props.node, f.name, "");
                    }
                    setOpenPropPicker(null);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setOpenPropPicker(null);
                  }
                }}
                onClick={(e) => e.stopPropagation()}
              >
              <Show when={isNarrowViewport()}>
                <div class="opt-picker-hint" style="padding: 4px 6px 6px">
                  <span>{f.name}</span>
                  <button
                    type="button"
                    class="popover-ghost accent"
                    onClick={() => setOpenPropPicker(null)}
                  >
                    Done
                  </button>
                </div>
              </Show>
              <div class="popover-list" style="max-height: 240px; overflow-y: auto">
                <For each={selectOpts}>
                  {(c, idx) => {
                    const cColor = tagColorForValue(c, colMap);
                    const active = () => val() === c;
                    const isKb = () => idx() === selectPickerIdx();
                    return (
                      <button
                        type="button"
                        class={[
                          "popover-item",
                          active() ? "active" : "",
                          isKb() ? "is-kb-active" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        style={isKb() ? "background: var(--subtle-bg)" : undefined}
                        onMouseEnter={() => setSelectPickerIdx(idx())}
                        onClick={() => {
                          props.onUpdateProp(props.node, f.name, c);
                          setOpenPropPicker(null);
                        }}
                      >
                        <span class={`npill npill-${cColor}`}>
                          <span class={`status-mini-dot ndot-${cColor}`} />
                          <SelectPillLabel value={c} allNodes={props.allNodes} disableNav={true} />
                        </span>
                        <Show when={active()}>
                          <span class="popover-check">✓</span>
                        </Show>
                      </button>
                    );
                  }}
                </For>
                <Show when={dyn.sourceBlock && canEdit() && props.onQuickCreateInSourceCollection}>
                  <div class="popover-sep" />
                  <form
                    class="row"
                    style="gap: 4px; padding: 4px 6px"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const title = (sourceAddDraft()[f.name] ?? "").trim().replace(/,/g, "");
                      if (!title || !dyn.sourceBlock) return;
                      void props.onQuickCreateInSourceCollection?.(dyn.sourceBlock.id, title);
                      const opt = formatWikilinkOption(title);
                      if (opt) props.onUpdateProp(props.node, f.name, opt);
                      setSourceAddDraft((prev) => ({ ...prev, [f.name]: "" }));
                      setOpenPropPicker(null);
                    }}
                  >
                    <input
                      class="input compact"
                      style="flex: 1; min-width: 0; font-size: 11.5px; padding: 3px 6px"
                      value={sourceAddDraft()[f.name] ?? ""}
                      onInput={(e) =>
                        setSourceAddDraft((prev) => ({ ...prev, [f.name]: e.currentTarget.value }))
                      }
                      placeholder={`+ Add to ⊞ ${dyn.sourceTitle}…`}
                    />
                  </form>
                </Show>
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
            </MobileSheetPortal>
          </Show>
        </div>
      );
    }

    if (f.widget === "checkbox") {
      const isChecked = () => parseCheckboxValue(raw());
      return (
        <label class="row" style="gap: 8px; cursor: pointer">
          <input
            type="checkbox"
            disabled={!canEdit()}
            checked={isChecked()}
            onChange={(e) => {
              if (!canEdit()) return;
              props.onUpdateProp(props.node, f.name, e.currentTarget.checked);
            }}
          />
          <span class="muted">{isChecked() ? "Checked" : "Unchecked"}</span>
        </label>
      );
    }

    if (f.widget === "date") {
      return (
        <Show
          when={canEdit()}
          fallback={<span class="muted">{String(raw() ?? "") || "—"}</span>}
        >
          <DateRangeInput
            value={String(raw() ?? "")}
            onChange={(nextVal) => props.onUpdateProp(props.node, f.name, nextVal)}
          />
        </Show>
      );
    }

    if (f.widget === "datetime") {
      const toLocalDatetimeVal = (v: PropValue | undefined): string => {
        const s = String(v ?? "").trim();
        if (!s) return "";
        const m = s.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
        if (!m) return "";
        return m[2] ? `${m[1]}T${m[2]}` : `${m[1]}T00:00`;
      };
      return (
        <Show
          when={canEdit()}
          fallback={<span class="muted">{String(raw() ?? "") || "—"}</span>}
        >
          <input
            class="page-prop-input"
            type="datetime-local"
            value={toLocalDatetimeVal(raw())}
            onChange={(e) => {
              const next = e.currentTarget.value.trim();
              if (next !== toLocalDatetimeVal(raw())) {
                props.onUpdateProp(props.node, f.name, next);
              }
            }}
          />
        </Show>
      );
    }

    if (isRatingField(f)) {
      const max = ratingMaxOf(f);
      const stars = Array.from({ length: max }, (_, i) => i + 1);
      const current = () => parseRatingValue(raw(), max);
      return (
        <div class="page-prop-rating" role="group" aria-label={f.name}>
          <For each={stars}>
            {(n) => (
              <button
                type="button"
                class={n <= current() ? "page-prop-star filled" : "page-prop-star"}
                disabled={!canEdit()}
                title={n === current() ? "Clear rating" : `Rate ${n} / ${max}`}
                aria-label={`Rate ${n} of ${max}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!canEdit()) return;
                  props.onUpdateProp(props.node, f.name, n === current() ? "" : n);
                }}
              >
                {n <= current() ? "★" : "☆"}
              </button>
            )}
          </For>
          <Show when={current() > 0}>
            <span class="muted" style="font-size: 11.5px; margin-left: 4px; font-variant-numeric: tabular-nums">
              {current()}/{max}
            </span>
          </Show>
        </div>
      );
    }

    if (isProgressField(f)) {
      const pct = () => parseProgressValue(raw()) ?? 0;
      const hasVal = () => parseProgressValue(raw()) !== null;
      let progressCancelled = false;
      return (
        <div class="page-prop-progress">
          <Show
            when={canEdit()}
            fallback={
              <span class="rollup-progress" style="min-width: 140px">
                <span class="rollup-bar-track" style="width: 96px">
                  <span class="rollup-bar-fill" style={{ width: `${pct()}%` }} />
                </span>
                <span class="rollup-pct">{hasVal() ? `${pct()}%` : "—"}</span>
              </span>
            }
          >
            <input
              type="range"
              class="page-prop-progress-slider"
              min="0"
              max="100"
              step="1"
              value={pct()}
              aria-label={`${f.name} progress`}
              onInput={(e) => {
                const v = Math.max(0, Math.min(100, Math.round(Number(e.currentTarget.value) || 0)));
                props.onUpdateProp(props.node, f.name, v);
              }}
            />
            <div class="page-prop-progress-num-wrap">
              <input
                class="page-prop-input page-prop-progress-num"
                type="number"
                min="0"
                max="100"
                value={hasVal() ? String(pct()) : ""}
                placeholder="0"
                onBlur={(e) => {
                  if (progressCancelled) {
                    progressCancelled = false;
                    return;
                  }
                  const rawTxt = e.currentTarget.value.trim();
                  if (!rawTxt) {
                    if (hasVal()) props.onUpdateProp(props.node, f.name, "");
                    return;
                  }
                  const clamped = Math.max(0, Math.min(100, Math.round(Number(rawTxt) || 0)));
                  e.currentTarget.value = String(clamped);
                  if (!hasVal() || clamped !== pct()) {
                    props.onUpdateProp(props.node, f.name, clamped);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    progressCancelled = true;
                    e.currentTarget.value = hasVal() ? String(pct()) : "";
                    e.currentTarget.blur();
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.blur();
                  }
                }}
              />
              <span class="muted" style="font-size: 12px">%</span>
            </div>
          </Show>
        </div>
      );
    }

    if (isCurrencyField(f)) {
      const sym = currencySymbolOf(f);
      const numericVal = () => {
        const r = raw();
        if (r === undefined || r === null || r === "" || typeof r === "boolean") return "";
        const cleaned = String(r).replace(/[$€£¥,\s]/g, "");
        return cleaned;
      };
      let currCancelled = false;
      return (
        <Show
          when={canEdit()}
          fallback={
            <span class="muted">
              {raw() !== undefined && raw() !== "" ? formatCurrencyValue(raw(), sym) : "—"}
            </span>
          }
        >
          <div class="page-prop-currency">
            <span class="page-prop-currency-sym">{sym}</span>
            <input
              class="page-prop-input"
              style="flex: 1; min-width: 0"
              type="number"
              step="any"
              value={numericVal()}
              placeholder={f.default || "0.00"}
              onBlur={(e) => {
                if (currCancelled) {
                  currCancelled = false;
                  return;
                }
                const val = e.currentTarget.value.trim();
                if (val === numericVal()) return;
                props.onUpdateProp(props.node, f.name, val === "" ? "" : Number(val));
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  currCancelled = true;
                  e.currentTarget.value = numericVal();
                  e.currentTarget.blur();
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.blur();
                }
              }}
            />
          </div>
        </Show>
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
      if (isTagPropName(f.name)) {
        return (
          <TagPillsPropField
            value={raw()}
            readonly={!canEdit()}
            placeholder={f.default || f.format || "Add tags…"}
            onCommit={(val) => props.onUpdateProp(props.node, f.name, val)}
          />
        );
      }
      return (
        <WikilinkPropField
          value={String(raw() ?? "")}
          propName={f.name}
          placeholder={f.default || f.format || "Empty"}
          allNodes={props.allNodes}
          onOpenWikilink={props.onOpenWikilink}
          onCommit={(val) => props.onUpdateProp(props.node, f.name, val)}
        />
      );
    }

    if (inputType === "url") {
      const parsedUrl = () => parseHttpUrl(String(raw() ?? ""));
      let urlCancelled = false;
      return (
        <div class="row" style="gap: 6px; width: 100%; min-width: 0">
          <input
            class="page-prop-input"
            style="flex: 1; min-width: 0"
            type="url"
            readonly={!canEdit()}
            value={String(raw() ?? "")}
            placeholder={f.default || f.format || "https://..."}
            onBlur={(e) => {
              if (urlCancelled) {
                urlCancelled = false;
                return;
              }
              if (!canEdit()) return;
              const val = e.currentTarget.value.trim();
              if (val === String(raw() ?? "")) return;
              props.onUpdateProp(props.node, f.name, val);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                urlCancelled = true;
                e.currentTarget.value = String(raw() ?? "");
                e.currentTarget.blur();
              } else if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.blur();
              }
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

    let plainCancelled = false;
    return (
      <input
        class="page-prop-input"
        type={inputType}
        readonly={!canEdit()}
        value={String(raw() ?? "")}
        placeholder={f.default || f.format || "Empty"}
        onBlur={(e) => {
          if (plainCancelled) {
            plainCancelled = false;
            return;
          }
          if (!canEdit()) return;
          const val = e.currentTarget.value;
          if (val === String(raw() ?? "")) return;
          props.onUpdateProp(
            props.node,
            f.name,
            f.widget === "number" && val !== "" ? Number(val) : val,
          );
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            plainCancelled = true;
            e.currentTarget.value = String(raw() ?? "");
            e.currentTarget.blur();
          } else if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.blur();
          }
        }}
      />
    );
  }


  const footerSlot = () => (isCollapsed() ? 0 : visiblePropCount());

  const collapsedSummary = createMemo(() => {
    if (!isCollapsed() || totalPropCount() === 0) return [] as Array<{ label: string; value: string }>;
    const items: Array<{ label: string; value: string }> = [];
    for (const f of modelFields()) {
      const raw = props.node.props[f.name];
      if (raw === undefined || raw === null || raw === "") continue;
      if (typeof raw === "boolean") {
        if (raw) items.push({ label: f.name, value: `✓ ${f.name}` });
        continue;
      }
      const relTarget = relationTargetOf(f);
      if (relTarget) {
        const linked = resolveRelationNodes(props.allNodes, raw);
        if (linked.length > 0) items.push({ label: f.name, value: linked.map((n) => n.title).join(", ") });
        continue;
      }
      if (isMultiSelectField(f)) {
        const arr = parseMultiValue(raw);
        if (arr.length > 0) items.push({ label: f.name, value: arr.join(", ") });
        continue;
      }
      const s = String(raw).trim();
      if (s) items.push({ label: f.name, value: s.length > 28 ? `${s.slice(0, 27)}…` : s });
      if (items.length >= 4) break;
    }
    if (items.length < 4) {
      for (const k of customKeys()) {
        const s = String(props.node.props[k] ?? "").trim();
        if (s) items.push({ label: k, value: s.length > 28 ? `${s.slice(0, 27)}…` : s });
        if (items.length >= 4) break;
      }
    }
    return items;
  });

  return (
    <div
      ref={(el) => {
        rootEl = el;
      }}
      data-prop-count={isCollapsed() ? 0 : visiblePropCount()}
      class={[
        "page-props-section",
        totalPropCount() > 0 && !isCollapsed() ? "has-props" : "",
        isCollapsed() && totalPropCount() > 0 ? "props-collapsed" : "",
        addingProp() ? "is-adding" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Show when={totalPropCount() > 0}>
        <div class="page-props-header">
          <button
            type="button"
            // Same slot as "+ Add property": the Escape ladder looks for a highlighted slot.
            data-item-slot={slotAttr(footerSlot())}
            class={[
              "page-props-header-btn page-props-toggle",
              isCollapsed() && collapsedSummary().length > 0 ? "has-summary" : "",
              props.focusedSlot === footerSlot() && footerOnToggle() ? "item-row-focused" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            title="Show / hide properties (P)"
            onClick={() => setCollapsed(!isCollapsed())}
          >
            <IconChevron size={11} open={!isCollapsed()} class="page-props-header-caret" />
            <Show
              when={isCollapsed()}
              fallback={<span>Properties</span>}
            >
              <Show
                when={collapsedSummary().length > 0}
                fallback={`Show ${totalPropCount()} ${totalPropCount() === 1 ? "property" : "properties"}`}
              >
                <span class="page-props-summary-strip">
                  <span class="page-props-summary-prefix">Show </span>
                  <For each={collapsedSummary()}>
                    {(it) => (
                      <>
                        <span class="page-props-summary-sep">·</span>
                        <span class="page-props-summary-val">{it.value}</span>
                      </>
                    )}
                  </For>
                </span>
              </Show>
            </Show>
          </button>
        </div>
      </Show>

      <Show when={!isCollapsed() && totalPropCount() > 0}>
        <div class="page-props-rows">
          <For each={visibleModelFields()}>
            {(f, idx) => (
              <div
                data-prop-slot={idx()}
                data-item-slot={slotAttr(idx())}
                class={
                  props.focusedSlot === idx()
                    ? "page-prop-row item-row-focused"
                    : "page-prop-row"
                }
                title={cleanFieldDoc(f)}
                onClick={() => props.onFocusSlot(idx())}
              >
                <div class="page-prop-key">
                  <span class="page-prop-icon-slot">{renderPropTypeIcon(f)}</span>
                  <span class="page-prop-key-label">{f.name}</span>
                </div>
                <div class="page-prop-val">{renderFieldControl(f)}</div>
              </div>
            )}
          </For>

          <For each={customKeys()}>
            {(k, idx) => {
              const slotIdx = () => visibleModelFields().length + idx();
              return (
                <div
                  data-prop-slot={slotIdx()}
                  data-item-slot={slotAttr(slotIdx())}
                  class={
                    props.focusedSlot === slotIdx()
                      ? "page-prop-row item-row-focused"
                      : "page-prop-row"
                  }
                  onClick={() => props.onFocusSlot(slotIdx())}
                >
                  <div class="page-prop-key">
                    <span class="page-prop-icon-slot">
                      {renderCustomPropIcon(k, props.node.props[k])}
                    </span>
                    <span class="page-prop-key-label">{k}</span>
                  </div>
                  <div class="page-prop-val row" style="gap: 4px">
                    <div style="flex: 1; min-width: 0">
                      <Show
                        when={isTagPropName(k)}
                        fallback={
                          <WikilinkPropField
                            value={String(props.node.props[k] ?? "")}
                            propName={k}
                            allNodes={props.allNodes}
                            onOpenWikilink={props.onOpenWikilink}
                            onCommit={(val) => props.onUpdateProp(props.node, k, val)}
                          />
                        }
                      >
                        <TagPillsPropField
                          value={props.node.props[k]}
                          readonly={!canEdit()}
                          onCommit={(val) => props.onUpdateProp(props.node, k, val)}
                        />
                      </Show>
                    </div>
                    <Show when={canEdit()}>
                      <button
                        type="button"
                        class="icon-btn danger-hover page-prop-del"
                        title={`Delete "${k}" property`}
                        aria-label={`Delete ${k} property`}
                        onClick={async () => {
                          const prevVal = props.node.props[k];
                          const hasVal =
                            prevVal !== undefined && prevVal !== null && String(prevVal).trim() !== "";
                          if (hasVal && !props.onToast && props.askConfirm) {
                            const ok = await props.askConfirm({
                              title: `Clear "${k}" property?`,
                              message: `Remove "${k}" (${String(prevVal).slice(0, 80)}) from this page?`,
                              confirmLabel: "Clear",
                              danger: true,
                            });
                            if (!ok) return;
                          }
                          props.onUpdateProp(props.node, k, "");
                          if (hasVal) {
                            props.onToast?.(`Cleared "${k}" property`, true, 4000);
                          }
                        }}
                      >
                        ×
                      </button>
                    </Show>
                  </div>
                </div>
              );
            }}
          </For>
        </div>
      </Show>

      <Show when={!addingProp()}>
        <div class="page-props-footer">
          <Show when={canEdit()}>
            <button
              type="button"
              data-add-prop-btn="true"
              data-prop-slot={footerSlot()}
              data-item-slot={slotAttr(footerSlot())}
              class={
                props.focusedSlot === footerSlot() && !footerOnToggle()
                  ? "page-add-prop-quiet edit-only item-row-focused"
                  : "page-add-prop-quiet edit-only"
              }
              onClick={() => {
                props.onFocusSlot(footerSlot());
                startAdding();
              }}
            >
              + Add property
            </button>
          </Show>
          <Show when={canEdit() && props.onOpenModelPicker && props.node.models.length === 0}>
            <button
              type="button"
              class="page-add-prop-quiet edit-only"
              title="Attach or create a Model (M)"
              onClick={() => props.onOpenModelPicker?.()}
            >
              + Model
            </button>
          </Show>
          <Show when={!isCollapsed() && hiddenEmptyCount() > 0}>
            <button
              type="button"
              class="page-add-prop-quiet page-props-empty-toggle"
              onClick={() => setShowEmptyProps(true)}
            >
              +{hiddenEmptyCount()} empty
            </button>
          </Show>
          <Show when={!isCollapsed() && showEmptyProps() && emptyModelFields().length > 0 && hasAnyFilledProp()}>
            <button
              type="button"
              class="page-add-prop-quiet page-props-empty-toggle"
              onClick={() => setShowEmptyProps(false)}
            >
              Hide empty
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
          <Show
            when={props.onAddCollectionProperty}
            fallback={
              <div class="muted page-prop-add-hint" style="font-size: 11.5px; line-height: 1.35">
                Page property applies only to this page. Attach a Model to share typed fields across pages.
              </div>
            }
          >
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
            <div class="muted page-prop-add-hint" style="font-size: 11.5px; line-height: 1.35">
              {newPropMode() === "typed"
                ? "Shared column across every page in this collection (attach a Model to reuse fields across collections)."
                : "Page property applies only to this page — use Collection Property or a Model for shared fields."}
            </div>
          </Show>

          <Show
            when={newPropMode() === "typed" && props.onAddCollectionProperty}
            fallback={
              <form class="page-prop-add-form" onSubmit={handleAddCustomProp} style="flex-wrap: wrap">
                <input
                  class="input compact"
                  style="flex: 1; min-width: 110px"
                  ref={(el) => {
                    newPropKeyEl = el;
                    if (!isNarrowViewport()) queueMicrotask(() => el.focus());
                  }}
                  value={newPropKey()}
                  onInput={(e) => setNewPropKey(e.currentTarget.value)}
                  placeholder="property_name"
                />
                <input
                  class="input compact"
                  style="flex: 1; min-width: 110px"
                  ref={(el) => {
                    newPropValEl = el;
                  }}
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
                const revBlockId = Number(newPropReverseBlockId() || 0);
                const revField = newPropReverseField().trim();
                props.onAddCollectionProperty?.(props.node, {
                  name: clean,
                  type: t,
                  ...(optRes
                    ? { choices: optRes.choices, choiceColors: optRes.choiceColors }
                    : {}),
                  ...(t === "currency"
                    ? { currencySymbol: newPropCurrencySym().trim() || "$" }
                    : {}),
                  ...(t === "relation"
                    ? {
                        relationTarget: newPropRel() || "any",
                        ...(newPropTwoWay()
                          ? {
                              twoWay: true,
                              ...(revField ? { reverseField: revField } : {}),
                              ...(revBlockId > 0 ? { reverseBlockId: revBlockId } : {}),
                            }
                          : {}),
                      }
                    : {}),
                  ...(newPropDef().trim() ? { defaultValue: newPropDef().trim() } : {}),
                });
                setNewPropKey("");
                setNewPropOpts([]);
                setNewPropCurrencySym("$");
                setNewPropTwoWay(false);
                setNewPropReverseField("");
                setNewPropReverseBlockId("");
                setNewPropDef("");
                setAddingProp(false);
              }}
            >
              <input
                class="input compact"
                ref={(el) => {
                  if (!isNarrowViewport()) queueMicrotask(() => el.focus());
                }}
                value={newPropKey()}
                onInput={(e) => setNewPropKey(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    e.stopPropagation();
                    const idx = CORE_PROPERTY_TYPES.findIndex(
                      (pt) => pt.type === newPropType(),
                    );
                    const delta = e.key === "ArrowDown" ? 1 : -1;
                    const next =
                      CORE_PROPERTY_TYPES[
                        (idx + delta + CORE_PROPERTY_TYPES.length) %
                          CORE_PROPERTY_TYPES.length
                      ];
                    if (next) setNewPropType(next.type);
                  }
                }}
                type="search"
                name="search"
                autocomplete="off"
                data-bwignore="true"
                data-1p-ignore="true"
                data-lpignore="true"
                data-protonpass-ignore="true"
                data-form-type="other"
                placeholder="e.g. Status, Priority (↑↓ type · ↵ add · Esc)"
              />
              <div class="prop-type-grid cols-3">
                <For each={CORE_PROPERTY_TYPES}>
                  {(pt) => (
                    <button
                      type="button"
                      class={
                        newPropType() === pt.type
                          ? "prop-type-btn active"
                          : "prop-type-btn"
                      }
                      onClick={() => setNewPropType(pt.type)}
                    >
                      <span class="prop-type-glyph">{pt.icon}</span>
                      <span>{pt.label}</span>
                    </button>
                  )}
                </For>
              </div>
              <Show when={newPropType() === "select" || newPropType() === "multiselect"}>
                <SelectOptionsEditor items={newPropOpts()} onChange={setNewPropOpts} />
              </Show>
              <Show when={newPropType() === "currency"}>
                <div class="row" style="gap: 6px; align-items: center">
                  <span class="muted" style="font-size: 11.5px; flex-shrink: 0">Symbol</span>
                  <input
                    class="input compact"
                    style="width: 64px"
                    maxlength={4}
                    value={newPropCurrencySym()}
                    onInput={(e) => setNewPropCurrencySym(e.currentTarget.value)}
                    placeholder="$"
                  />
                  <For each={["$", "€", "£", "¥"]}>
                    {(sym) => (
                      <button
                        type="button"
                        class={newPropCurrencySym() === sym ? "ghost-pill active" : "ghost-pill"}
                        onClick={() => setNewPropCurrencySym(sym)}
                      >
                        {sym}
                      </button>
                    )}
                  </For>
                </div>
              </Show>
              <Show when={newPropType() === "relation"}>
                <select
                  class="input compact"
                  value={newPropRel()}
                  onChange={(e) => setNewPropRel(e.currentTarget.value)}
                >
                  <option value="any">Link to: Any page</option>
                  <For each={props.availableModels ?? []}>
                    {(m) => <option value={m.name}>Link to: ❖ {m.name}</option>}
                  </For>
                </select>
                <label class="popover-check-row" style="padding: 2px 0">
                  <input
                    type="checkbox"
                    checked={newPropTwoWay()}
                    onChange={(e) => setNewPropTwoWay(e.currentTarget.checked)}
                  />
                  <span>Two-way relation (sync reverse property)</span>
                </label>
                <Show when={newPropTwoWay()}>
                  <div class="row" style="gap: 6px; flex-wrap: wrap">
                    <Show when={availableCollectionBlocks().length > 0}>
                      <select
                        class="input compact"
                        style="flex: 1; min-width: 140px"
                        value={newPropReverseBlockId()}
                        onChange={(e) => setNewPropReverseBlockId(e.currentTarget.value)}
                      >
                        <option value="">Target collection (optional)</option>
                        <For each={availableCollectionBlocks()}>
                          {(cb) => (
                            <option value={String(cb.id)}>
                              ⊞ {cb.title}
                              {cb.containerTitle && cb.containerTitle !== cb.title
                                ? ` (${cb.containerTitle})`
                                : ""}
                            </option>
                          )}
                        </For>
                      </select>
                    </Show>
                    <input
                      class="input compact"
                      style="flex: 1; min-width: 140px"
                      value={newPropReverseField()}
                      onInput={(e) => setNewPropReverseField(e.currentTarget.value)}
                      placeholder="Reverse property name (e.g. Tasks)"
                    />
                  </div>
                </Show>
              </Show>
              <DefaultValueEditor
                type={newPropType()}
                value={newPropDef()}
                options={newPropOpts()}
                relationTarget={newPropRel()}
                allNodes={props.allNodes}
                onChange={setNewPropDef}
              />
              <div class="row" style="justify-content: flex-end; gap: 6px">
                <button
                  type="button"
                  class="popover-ghost"
                  onClick={() => setAddingProp(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  class="btn primary compact"
                  disabled={!newPropKey().trim()}
                >
                  Add Property
                </button>
              </div>
            </form>
          </Show>
        </div>
      </Show>
    </div>
  );
}
