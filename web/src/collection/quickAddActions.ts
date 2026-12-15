import type { PropValue } from "../api";
import { todayIso } from "../dates";
import { cleanQuickAddProps, inferQuickAddProps, pastedListItems } from "./collectionHelpers";
import type { CollectionState } from "./collectionState";
import type { FocusActions } from "./focusActions";
import { UNASSIGNED_GROUP } from "../collectionEngine";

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
    // Without an explicit group, a new item joins the focused row's group.
    const grpKey = activeView().groupBy;
    let groupValue = groupOverride;
    if (groupValue === undefined && grpKey && focusedNodeId() !== null) {
      const curNode = visibleNodes().find((n) => n.id === focusedNodeId());
      const raw = curNode?.props[grpKey];
      if (raw !== undefined && raw !== null && raw !== "") groupValue = String(raw);
    }
    return inferQuickAddProps({
      fields: props.modelForm?.fields ?? [],
      fieldByCol,
      view: activeView(),
      groupValue,
      calendarDate: activeView().type === "calendar" ? calendarFocusedDate() : null,
      defaultDateField: defaultDateField(),
      today: todayIso(),
    });
  }

  // The props a quick-added item is created with: what the view infers, with
  // blanks dropped and number fields coerced.
  function quickAddPropsForCreate(base: Record<string, PropValue>): Record<string, PropValue> | undefined {
    const cleaned = cleanQuickAddProps(base, fieldByCol);
    return Object.keys(cleaned).length > 0 ? cleaned : undefined;
  }

  function triggerToolbarAddNew(extra?: Record<string, PropValue>) {
    const inferred = { ...inferInitialPropsFromView(), ...(extra ?? {}) };
    props.onAddNew?.(Object.keys(inferred).length > 0 ? inferred : undefined);
  }

  function openTableQuickAdd(groupOverride?: string) {
    setQuickAddProps(inferInitialPropsFromView(groupOverride));
    setQuickAddExpanded(true);
    const focusInput = () => {
      if (refs.quickAddInput && refs.quickAddInput.isConnected) {
        refs.quickAddInput.scrollIntoView({ block: "nearest" });
        refs.quickAddInput.focus({ preventScroll: true });
      }
    };
    queueMicrotask(focusInput);
    requestAnimationFrame(() => {
      if (
        refs.quickAddInput &&
        refs.quickAddInput.isConnected &&
        !refs.root?.contains(document.activeElement)
      ) {
        focusInput();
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

  function keepQuickAddFocus() {
    const apply = () => {
      if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
      if (refs.quickAddInput && refs.quickAddInput.isConnected) {
        refs.quickAddInput.focus({ preventScroll: true });
      } else {
        refocusCollection();
      }
    };
    queueMicrotask(apply);
    requestAnimationFrame(() => {
      if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
      if (!refs.root?.contains(document.activeElement)) {
        apply();
      }
    });
  }

  async function submitQuickAdd(ev?: SubmitEvent) {
    ev?.preventDefault();
    const t = quickAddText().trim();
    if (!t || !props.onQuickCreate) return;
    const baseProps = quickAddExpanded() ? quickAddProps() : inferInitialPropsFromView();
    setQuickAddText("");
    await props.onQuickCreate(t, quickAddPropsForCreate(baseProps));
    keepQuickAddFocus();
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
    const lines = pastedListItems(raw);
    if (lines.length < 2) return;
    e.preventDefault();
    setQuickAddText("");
    // Same props as a typed quick add, so pasted items stay in this view.
    const initProps = quickAddPropsForCreate(
      quickAddExpanded() ? quickAddProps() : inferInitialPropsFromView(),
    );
    for (const line of lines.slice(0, 50)) {
      await props.onQuickCreate(line, initProps ? { ...initProps } : undefined);
    }
    keepQuickAddFocus();
  }

  async function quickCreateInBoardCol(colName: string, title: string) {
    if (!title || !props.onQuickCreate) return;
    // Field defaults and filter values like any quick add, plus the column's value.
    const initProps: Record<string, PropValue> = inferInitialPropsFromView(
      colName === UNASSIGNED_GROUP ? "" : colName,
    );
    if (board().isEditableProp) {
      if (colName !== UNASSIGNED_GROUP) initProps[board().groupKey] = colName;
      else delete initProps[board().groupKey];
    }
    await props.onQuickCreate(title, quickAddPropsForCreate(initProps));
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
