import { isComputedField, type PropValue } from "../api";
import { todayIso } from "../dates";
import type { CollectionState } from "./collectionState";
import type { FocusActions } from "./focusActions";

// Quick add: new items get props inferred from the view (field defaults,
// filters, the focused group or calendar day); the inline quick-add row
// handles submit, keys and multi-line paste.
export function createQuickAddActions(deps: CollectionState & FocusActions) {
  const {
    props,
    refs,
    calendarFocusedDate,
    quickAddText,
    setQuickAddText,
    quickAddExpanded,
    setQuickAddExpanded,
    quickAddProps,
    setQuickAddProps,
    setQuickAddCol,
    focusedNodeId,
    fieldByCol,
    activeView,
    defaultDateField,
    visibleNodes,
    board,
    navRows,
    refocusCollection,
    focusItemId,
  } = deps;

  function inferInitialPropsFromView(groupOverride?: string): Record<string, PropValue> {
    const out: Record<string, PropValue> = {};
    const today = todayIso();

    // 1. Model / collection field defaults
    for (const f of props.modelForm?.fields ?? []) {
      if (isComputedField(f)) continue;
      if (f.widget === "checkbox" && f.default === "true") {
        out[f.name] = true;
      } else if (f.default && f.default.trim()) {
        out[f.name] =
          f.widget === "date" && f.default.trim().toLowerCase() === "today"
            ? today
            : f.widget === "number" && !Number.isNaN(Number(f.default))
              ? Number(f.default)
              : f.default;
      }
    }

    // 2. Active view filters (so new items automatically match the view you're adding them in!)
    for (const flt of activeView().filters ?? []) {
      if (flt.disabled || !flt.field || flt.field === "title" || flt.field === "kind") continue;
      const fld = fieldByCol(flt.field);
      if (fld && isComputedField(fld)) continue;
      if (flt.op === "is" && flt.value.trim()) {
        if (fld?.widget === "checkbox") {
          out[flt.field] = flt.value.trim().toLowerCase() === "true";
        } else if (fld?.widget === "number" && !Number.isNaN(Number(flt.value))) {
          out[flt.field] = Number(flt.value);
        } else {
          out[flt.field] = flt.value;
        }
      }
    }

    // 3. Active group (either explicit groupOverride from "+" button or currently focused row's group)
    const grpKey = activeView().groupBy;
    if (grpKey) {
      const grpFld = fieldByCol(grpKey);
      if (!grpFld || !isComputedField(grpFld)) {
        let gVal = groupOverride;
        if (gVal === undefined && focusedNodeId() !== null) {
          const curNode = visibleNodes().find((n) => n.id === focusedNodeId());
          if (curNode) {
            const raw = curNode.props[grpKey];
            if (raw !== undefined && raw !== null && raw !== "") {
              gVal = String(raw);
            }
          }
        }
        if (gVal && gVal !== "Unassigned" && gVal !== "(Empty)") {
          out[grpKey] =
            grpFld?.widget === "number" && !Number.isNaN(Number(gVal)) ? Number(gVal) : gVal;
        }
      }
    }

    // 4. Focused calendar date
    if (activeView().type === "calendar") {
      const iso = calendarFocusedDate();
      const df = activeView().dateField || defaultDateField();
      if (iso && df !== "updated_at") {
        out[df] = iso;
      }
    }

    return out;
  }

  function triggerToolbarAddNew(extra?: Record<string, PropValue>) {
    const inferred = { ...inferInitialPropsFromView(), ...(extra ?? {}) };
    props.onAddNew?.(Object.keys(inferred).length > 0 ? inferred : undefined);
  }

  function openTableQuickAdd(groupOverride?: string) {
    setQuickAddProps(inferInitialPropsFromView(groupOverride));
    setQuickAddExpanded(true);
    queueMicrotask(() => {
      if (refs.quickAddInput) {
        refs.quickAddInput.scrollIntoView({ block: "nearest" });
        refs.quickAddInput.focus();
      }
    });
  }

  function triggerQuickAddFocus() {
    if (activeView().type === "board") {
      const cols = board().columns;
      if (cols.length === 0) {
        triggerToolbarAddNew();
        return;
      }
      const curId = focusedNodeId();
      const targetCol =
        (curId !== null
          ? cols.find(([, items]) => items.some((x) => x.id === curId))?.[0]
          : undefined) ?? cols[0][0];
      setQuickAddCol(targetCol);
      return;
    }
    if (activeView().type === "table" && props.onQuickCreate) {
      openTableQuickAdd();
      return;
    }
    if (refs.quickAddInput) {
      setQuickAddProps(inferInitialPropsFromView());
      refs.quickAddInput.scrollIntoView({ block: "nearest" });
      refs.quickAddInput.focus();
      return;
    }
    triggerToolbarAddNew();
  }

  async function submitQuickAdd(ev?: SubmitEvent) {
    ev?.preventDefault();
    const t = quickAddText().trim();
    if (!t || !props.onQuickCreate) return;
    const baseProps = quickAddExpanded() ? quickAddProps() : inferInitialPropsFromView();
    const cleanedProps: Record<string, PropValue> = {};
    for (const [k, v] of Object.entries(baseProps)) {
      if (v === undefined || v === null || v === "") continue;
      const fld = fieldByCol(k);
      if (fld?.widget === "number") {
        const num = Number(v);
        if (!Number.isNaN(num)) cleanedProps[k] = num;
      } else {
        cleanedProps[k] = v;
      }
    }
    setQuickAddText("");
    await props.onQuickCreate(
      t,
      Object.keys(cleanedProps).length > 0 ? cleanedProps : undefined,
    );
    queueMicrotask(() => refs.quickAddInput?.focus());
  }

  function handleQuickAddKeyDown(
    e: KeyboardEvent & { currentTarget: HTMLInputElement | HTMLSelectElement },
  ) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setQuickAddExpanded(false);
      e.currentTarget.blur();
      refocusCollection();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      void submitQuickAdd();
      return;
    }
    if (
      e.key === "ArrowUp" &&
      e.currentTarget instanceof HTMLInputElement &&
      e.currentTarget === refs.quickAddInput &&
      !e.currentTarget.value
    ) {
      e.preventDefault();
      e.stopPropagation();
      setQuickAddExpanded(false);
      e.currentTarget.blur();
      const rows = navRows();
      if (rows.length > 0) {
        focusItemId(rows[rows.length - 1].id, 0);
      } else {
        refocusCollection();
      }
    }
  }

  async function handleQuickAddPaste(e: ClipboardEvent) {
    if (!props.onQuickCreate) return;
    const raw = e.clipboardData?.getData("text/plain") ?? "";
    if (!raw.includes("\n")) return;
    const lines = raw
      .split(/\r?\n/)
      .map((line) =>
        line
          .trim()
          .replace(/^[-*•]\s*(\[[ xX]\]\s*)?/, "")
          .replace(/^\d+[.)]\s+/, "")
          .trim(),
      )
      .filter(Boolean);
    if (lines.length < 2) return;
    e.preventDefault();
    setQuickAddText("");
    for (const line of lines.slice(0, 50)) {
      await props.onQuickCreate(line);
    }
  }

  async function quickCreateInBoardCol(colName: string, title: string) {
    if (!title || !props.onQuickCreate) return;
    const initProps: Record<string, PropValue> = {};
    if (board().isEditableProp && colName !== "Unassigned") {
      initProps[board().groupKey] = colName;
    }
    await props.onQuickCreate(title, initProps);
  }

  return {
    inferInitialPropsFromView,
    triggerToolbarAddNew,
    openTableQuickAdd,
    triggerQuickAddFocus,
    submitQuickAdd,
    handleQuickAddKeyDown,
    handleQuickAddPaste,
    quickCreateInBoardCol,
  };
}

export type QuickAddActions = ReturnType<typeof createQuickAddActions>;
