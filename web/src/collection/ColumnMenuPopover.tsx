import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import {
  choiceColorsOf,
  currencySymbolOf,
  formulaExprOf,
  listSelectableCollections,
  multiSelectChoicesOf,
  relationTargetOf,
  selectSourceCollectionIdOf,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type FormField,
  type NotionColor,
  type PageBlock,
  type TrackrNode,
} from "../api";
import {
  COLLECTION_PROPERTY_TYPES,
  inferExtendedFieldType,
  type ExtendedCollectionFieldSpec,
  type ExtendedCollectionFieldType,
} from "../collectionEngine";
import {
  compileExpr,
  formatFieldRef,
  parseExtendedRollupSpec,
  type ExtendedRollupAgg,
} from "../formulas";
import { isNarrowViewport } from "../app/mobile";
import {
  DefaultValueEditor,
  makeOptionDrafts,
  optionDraftsToResult,
  SelectOptionsEditor,
  type OptionDraft,
} from "../PropertyEditorParts";
import { ROLLUP_AGG_OPTIONS } from "./AddPropertyPopover";

export interface ColumnMenuPopoverProps {
  col: string;
  left: number;
  top: number;
  field: FormField | undefined;
  localSpec?: ExtendedCollectionFieldSpec;
  allColumns?: string[];
  relationColumns?: string[];
  isSharedCol: boolean;
  sharedModelName?: string;
  existingChoices: string[];
  colors: Record<string, NotionColor> | undefined;
  availableModels?: string[];
  poolNodes: TrackrNode[];
  allBlocks?: PageBlock[];
  currentBlockId?: number;
  onCreateSourceCollection?: (opts: {
    title: string;
    visibility: "private" | "visible";
  }) => Promise<PageBlock | null>;
  onDiscardUnusedBackingList?: (sourceBlockId: number) => void;
  onOpenNode?: (node: TrackrNode) => void;
  onSurfaceCollection?: (page: TrackrNode, mode: "here" | "root" | "private") => void;
  onClose: () => void;
  onSaveFieldSpec?: (
    spec: CollectionFieldSpec,
    previousName?: string,
    choiceRenames?: Record<string, string>,
  ) => void;
  onRenameProperty?: (oldName: string, newName: string) => void;
  onDeleteProperty?: (name: string) => void;
  onEditSharedModel?: () => void;
  onSetPrimarySort: (col: string, dir: "asc" | "desc") => void;
  onAddNestedSort: (col: string, dir: "asc" | "desc") => void;
  onToggleColumn: (col: string) => void;
  canMoveLeft?: boolean;
  canMoveRight?: boolean;
  onMoveColumn?: (col: string, dir: -1 | 1) => void;
}

export function ColumnMenuPopover(props: ColumnMenuPopoverProps) {
  const initialField = props.field;
  const initialLocal = props.localSpec;
  const inferred: ExtendedCollectionFieldType =
    initialLocal?.type === "formula" || initialLocal?.type === "rollup"
      ? initialLocal.type
      : inferExtendedFieldType(initialField);
  const definedChoices =
    inferred === "multiselect" && initialField
      ? multiSelectChoicesOf(initialField)
      : (initialField?.choices ?? []);
  const seedChoices = definedChoices.length > 0 ? definedChoices : props.existingChoices;
  const customColors = initialField ? choiceColorsOf(initialField) : undefined;

  const [colRenameDraft, setColRenameDraft] = createSignal(props.col);
  const [colTypeDraft, setColTypeDraft] = createSignal<ExtendedCollectionFieldType>(inferred);
  const [colOptionsDraft, setColOptionsDraft] = createSignal<OptionDraft[]>(
    makeOptionDrafts(seedChoices, customColors),
  );
  const [colSourceIdDraft, setColSourceIdDraft] = createSignal<number | null>(
    selectSourceCollectionIdOf(initialField),
  );
  const [creatingSource, setCreatingSource] = createSignal<"private" | "visible" | null>(null);
  const collectionChoices = createMemo(() =>
    listSelectableCollections(props.poolNodes, props.allBlocks, props.currentBlockId),
  );
  const selectedSourceInfo = createMemo(() => {
    const id = colSourceIdDraft();
    if (!id) return null;
    const choice = collectionChoices().find((c) => c.blockId === id) ?? null;
    if (!choice) return null;
    const node = props.poolNodes.find((n) => n.id === choice.containerId) ?? null;
    return { choice, node };
  });

  const createdPrivateBlockIds: number[] = [];
  let committedSourceId: number | null = null;

  onCleanup(() => {
    for (const id of createdPrivateBlockIds) {
      if (id !== committedSourceId) {
        props.onDiscardUnusedBackingList?.(id);
      }
    }
  });

  async function createBackingSource(visibility: "private" | "visible") {
    if (!props.onCreateSourceCollection || creatingSource()) return;
    const desiredTitle = colRenameDraft().trim() || props.col || "List";
    setCreatingSource(visibility);
    try {
      const created = await props.onCreateSourceCollection({
        title: desiredTitle,
        visibility,
      });
      if (created) {
        if (visibility === "private") createdPrivateBlockIds.push(created.id);
        setColSourceIdDraft(created.id);
      }
    } finally {
      setCreatingSource(null);
    }
  }
  const [colRelationDraft, setColRelationDraft] = createSignal(
    (initialField && relationTargetOf(initialField)) || initialLocal?.relationTarget || "any",
  );
  const [colTwoWayDraft, setColTwoWayDraft] = createSignal(Boolean(initialLocal?.twoWay));
  const [colReverseBlockIdDraft, setColReverseBlockIdDraft] = createSignal<number | null>(
    initialLocal?.reverseBlockId ?? null,
  );
  const [colReverseFieldDraft, setColReverseFieldDraft] = createSignal(
    initialLocal?.reverseField ?? "",
  );
  const [colCurrencyDraft, setColCurrencyDraft] = createSignal(
    currencySymbolOf(initialField),
  );
  const [colDefaultDraft, setColDefaultDraft] = createSignal(
    inferred === "checkbox"
      ? initialField?.default === "true"
        ? "true"
        : ""
      : (initialField?.default ?? ""),
  );
  const initRollup = initialField ? parseExtendedRollupSpec(initialField) : null;
  const [colFormulaDraft, setColFormulaDraft] = createSignal(
    (initialField ? formulaExprOf(initialField) : null) ?? initialLocal?.formulaExpr ?? "",
  );
  const [colRollupRelDraft, setColRollupRelDraft] = createSignal(
    initRollup?.relation || initialLocal?.rollupRelation || props.relationColumns?.[0] || "",
  );
  const [colRollupAggDraft, setColRollupAggDraft] = createSignal<ExtendedRollupAgg>(
    initRollup?.agg || initialLocal?.rollupAgg || "count",
  );
  const [colRollupPropDraft, setColRollupPropDraft] = createSignal(
    initRollup?.prop || initialLocal?.rollupProp || "",
  );

  const formulaCheck = createMemo(() => {
    const expr = colFormulaDraft().trim();
    if (!expr) return { ok: true as const, empty: true };
    const res = compileExpr(expr);
    return res.ok ? { ok: true as const, empty: false } : { ok: false as const, error: res.error };
  });

  const canEditLocal = () =>
    props.col !== "page" && props.col !== "collection" && props.col !== "view" && !props.isSharedCol;

  return (
    <div
      class="base-popover col-menu-popover"
      style={{
        position: "fixed",
        left: `${Math.max(12, props.left)}px`,
        top: `${Math.max(12, Math.min(props.top, window.innerHeight - 440))}px`,
        width: "286px",
        "max-height": "calc(100vh - 28px)",
        "overflow-y": "auto",
        "z-index": "95",
      }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
        }
      }}
    >
      <Show when={isNarrowViewport()}>
        <div class="opt-picker-hint" style="padding: 2px 4px 6px">
          <span>{props.col}</span>
          <button type="button" class="popover-ghost accent" onClick={props.onClose}>
            Done
          </button>
        </div>
      </Show>
      <Show when={canEditLocal() && (props.onSaveFieldSpec || props.onRenameProperty)}>
        <div class="popover-label" style="padding: 2px 4px">
          Edit Property
        </div>
        <form
          class="col-edit-form"
          onSubmit={(e) => {
            e.preventDefault();
            const nextName = colRenameDraft().trim().replace(/,/g, "") || props.col;
            const prev = props.col;
            const t = colTypeDraft();
            if (t === "formula" && (!colFormulaDraft().trim() || !formulaCheck().ok)) return;
            if (t === "rollup" && !colRollupRelDraft().trim()) return;
            const optRes =
              t === "select" || t === "multiselect"
                ? optionDraftsToResult(colOptionsDraft())
                : null;
            const cleanDefault = t === "formula" || t === "rollup" ? "" : colDefaultDraft().trim();
            const savedSourceId =
              t === "select" || t === "multiselect" ? colSourceIdDraft() : null;
            committedSourceId = savedSourceId;
            const cleanRev = colReverseFieldDraft().trim().replace(/,/g, "");
            const keepTwoWay = t === "relation" && colTwoWayDraft() && cleanRev.length > 0;
            props.onClose();
            if (props.onSaveFieldSpec) {
              const nextSpec: ExtendedCollectionFieldSpec = {
                name: nextName,
                type: t,
                ...(optRes
                  ? { choices: optRes.choices, choiceColors: optRes.choiceColors }
                  : {}),
                ...(savedSourceId ? { sourceCollectionId: savedSourceId } : {}),
                ...(t === "relation"
                  ? {
                      relationTarget: colRelationDraft() || "any",
                      ...(keepTwoWay
                        ? {
                            twoWay: true,
                            reverseField: cleanRev,
                            ...(colReverseBlockIdDraft()
                              ? { reverseBlockId: colReverseBlockIdDraft()! }
                              : {}),
                          }
                        : {}),
                    }
                  : {}),
                ...(t === "currency"
                  ? { currencySymbol: colCurrencyDraft() || "$" }
                  : {}),
                ...(t === "formula" ? { formulaExpr: colFormulaDraft().trim() } : {}),
                ...(t === "rollup"
                  ? {
                      rollupRelation: colRollupRelDraft().trim(),
                      rollupAgg: colRollupAggDraft(),
                      ...(colRollupPropDraft().trim()
                        ? { rollupProp: colRollupPropDraft().trim() }
                        : {}),
                    }
                  : {}),
                ...(cleanDefault ? { defaultValue: cleanDefault } : {}),
              };
              props.onSaveFieldSpec(
                nextSpec as unknown as CollectionFieldSpec,
                prev,
                optRes?.choiceRenames,
              );
            } else if (nextName !== prev) {
              props.onRenameProperty?.(prev, nextName);
            }
          }}
        >
          <input
            class="input compact"
            ref={(el) => {
              if (isNarrowViewport()) return;
              queueMicrotask(() => {
                el.focus();
                el.select();
                requestAnimationFrame(() => {
                  el.focus();
                  el.select();
                });
              });
            }}
            type="search"
            name="search"
            autofocus={!isNarrowViewport()}
            autocomplete="off"
            data-bwignore="true"
            data-1p-ignore="true"
            data-lpignore="true"
            data-protonpass-ignore="true"
            data-form-type="other"
            value={colRenameDraft()}
            onInput={(e) => setColRenameDraft(e.currentTarget.value)}
            placeholder="e.g. Status, Priority..."
          />
          <Show when={props.onSaveFieldSpec}>
            <div class="prop-type-grid">
              <For each={COLLECTION_PROPERTY_TYPES}>
                {(pt) => (
                  <button
                    type="button"
                    class={colTypeDraft() === pt.type ? "prop-type-btn active" : "prop-type-btn"}
                    onClick={() => {
                      setColTypeDraft(pt.type);
                      if (
                        (pt.type === "select" || pt.type === "multiselect") &&
                        colOptionsDraft().length === 0
                      ) {
                        setColOptionsDraft(
                          makeOptionDrafts(props.existingChoices, props.colors),
                        );
                      }
                    }}
                  >
                    <span class="prop-type-glyph">{pt.icon}</span>
                    <span>{pt.label}</span>
                  </button>
                )}
              </For>
            </div>
            <Show when={colTypeDraft() === "select" || colTypeDraft() === "multiselect"}>
              <Show when={collectionChoices().length > 0 || props.onCreateSourceCollection}>
                <div class="col" style="gap: 5px">
                  <label class="muted" style="font-size: 11px">
                    Source list (optional)
                  </label>
                  <select
                    class="input compact"
                    value={colSourceIdDraft() ? String(colSourceIdDraft()) : ""}
                    onChange={(e) => {
                      const n = Number(e.currentTarget.value);
                      setColSourceIdDraft(Number.isFinite(n) && n > 0 ? n : null);
                    }}
                  >
                    <option value="">Manual options only</option>
                    <For each={collectionChoices()}>
                      {(c) => (
                        <option value={String(c.blockId)}>
                          ⊞ {c.label} ({c.itemCount})
                        </option>
                      )}
                    </For>
                  </select>
                  <Show when={props.onCreateSourceCollection}>
                    <div class="row" style="gap: 4px; flex-wrap: wrap">
                      <button
                        type="button"
                        class="btn compact"
                        style="font-size: 11px; padding: 3px 7px; flex: 1"
                        disabled={creatingSource() !== null}
                        title="Create a private backing collection nested under this page (hidden from sidebar; surface anytime)"
                        onClick={() => void createBackingSource("private")}
                      >
                        {creatingSource() === "private" ? "Creating…" : "◌ + New private list"}
                      </button>
                      <button
                        type="button"
                        class="btn compact"
                        style="font-size: 11px; padding: 3px 7px; flex: 1"
                        disabled={creatingSource() !== null}
                        title="Create a visible child collection right under this page in the sidebar"
                        onClick={() => void createBackingSource("visible")}
                      >
                        {creatingSource() === "visible" ? "Creating…" : "⊞ + Visible list"}
                      </button>
                    </div>
                  </Show>
                  <Show when={selectedSourceInfo()}>
                    {(info) => (
                      <div class="col" style="gap: 4px; padding: 5px 6px; border-radius: 6px; background: var(--surface-2); border: 1px solid var(--border)">
                        <div class="row" style="gap: 4px; flex-wrap: wrap">
                          <Show when={info().node && props.onOpenNode}>
                            <button
                              type="button"
                              class="btn compact"
                              style="font-size: 11px; padding: 2px 7px"
                              title={`Open "${info().choice.shortTitle}" to inspect or edit all items`}
                              onClick={() => {
                                const target = info().node;
                                if (!target) return;
                                props.onOpenNode?.(target);
                                props.onClose();
                              }}
                            >
                              ↗ Open {info().choice.shortTitle} ({info().choice.itemCount})
                            </button>
                          </Show>
                          <Show when={info().node && props.onSurfaceCollection && (info().choice.backing || info().choice.hidden)}>
                            <button
                              type="button"
                              class="btn compact primary"
                              style="font-size: 11px; padding: 2px 7px"
                              title="Show this backing list in the sidebar under its parent page"
                              onClick={() => {
                                const target = info().node;
                                if (target) props.onSurfaceCollection?.(target, "here");
                              }}
                            >
                              ⊞ Surface
                            </button>
                            <Show when={info().node!.parent_id !== null}>
                              <button
                                type="button"
                                class="btn compact"
                                style="font-size: 11px; padding: 2px 7px"
                                title="Surface in sidebar and move to top level"
                                onClick={() => {
                                  const target = info().node;
                                  if (target) props.onSurfaceCollection?.(target, "root");
                                }}
                              >
                                ↑ Top level
                              </button>
                            </Show>
                          </Show>
                          <Show when={info().node && props.onSurfaceCollection && !info().choice.backing && !info().choice.hidden && !info().choice.embedded}>
                            <button
                              type="button"
                              class="btn compact"
                              style="font-size: 11px; padding: 2px 7px"
                              title="Tuck this collection away as a private backing list (hidden from sidebar)"
                              onClick={() => {
                                const target = info().node;
                                if (target) props.onSurfaceCollection?.(target, "private");
                              }}
                            >
                              ◌ Make private
                            </button>
                          </Show>
                        </div>
                        <div class="muted" style="font-size: 10.5px; line-height: 1.35">
                          Dropdown pulls items from this collection as linkable pills.
                        </div>
                      </div>
                    )}
                  </Show>
                </div>
              </Show>
              <SelectOptionsEditor
                items={colOptionsDraft()}
                onChange={setColOptionsDraft}
              />
            </Show>
            <Show when={colTypeDraft() === "currency"}>
              <div class="row" style="justify-content: space-between; align-items: center; gap: 8px">
                <span class="muted" style="font-size: 11.5px">Currency</span>
                <div class="segmented vs-seg">
                  <For each={["$", "€", "£", "¥"] as const}>
                    {(sym) => (
                      <button
                        type="button"
                        class={colCurrencyDraft() === sym ? "active" : ""}
                        onClick={() => setColCurrencyDraft(sym)}
                      >
                        {sym}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
            <Show when={colTypeDraft() === "relation"}>
              <select
                class="input compact"
                value={colRelationDraft()}
                onChange={(e) => setColRelationDraft(e.currentTarget.value)}
              >
                <option value="any">Anything (any page, collection, or canvas)</option>
                <For each={props.availableModels ?? []}>
                  {(m) => <option value={m}>Prioritize ❖ {m} (still links anything)</option>}
                </For>
              </select>
              <Show when={collectionChoices().length > 0 || colTwoWayDraft()}>
                <div class="col" style="gap: 5px; margin-top: 4px">
                  <label class="row" style="gap: 6px; font-size: 11.5px; align-items: center; cursor: pointer">
                    <input
                      type="checkbox"
                      checked={colTwoWayDraft()}
                      onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        setColTwoWayDraft(checked);
                        if (checked) {
                          if (!colReverseBlockIdDraft() && collectionChoices().length > 0) {
                            setColReverseBlockIdDraft(collectionChoices()[0].blockId);
                          }
                          if (!colReverseFieldDraft().trim()) {
                            const curBlk = props.allBlocks?.find((b) => b.id === props.currentBlockId);
                            const curPage = curBlk ? props.poolNodes.find((n) => n.id === curBlk.container_id) : null;
                            setColReverseFieldDraft(curPage?.title?.trim() || "Related");
                          }
                        }
                      }}
                    />
                    <span>⇄ Two-way relation</span>
                  </label>
                  <Show when={colTwoWayDraft()}>
                    <select
                      class="input compact"
                      value={colReverseBlockIdDraft() ? String(colReverseBlockIdDraft()) : ""}
                      onChange={(e) => {
                        const n = Number(e.currentTarget.value);
                        setColReverseBlockIdDraft(Number.isFinite(n) && n > 0 ? n : null);
                      }}
                    >
                      <option value="">Target database (optional)</option>
                      <For each={collectionChoices()}>
                        {(c) => (
                          <option value={String(c.blockId)}>
                            ⊞ {c.label} ({c.itemCount})
                          </option>
                        )}
                      </For>
                    </select>
                    <input
                      type="text"
                      class="input compact"
                      value={colReverseFieldDraft()}
                      onInput={(e) => setColReverseFieldDraft(e.currentTarget.value)}
                      placeholder="Reverse property name on target DB…"
                    />
                  </Show>
                </div>
              </Show>
            </Show>
            <Show when={colTypeDraft() === "formula"}>
              <div class="col" style="gap: 5px">
                <label class="muted" style="font-size: 11px">Formula expression</label>
                <textarea
                  class="input compact"
                  rows={2}
                  spellcheck={false}
                  value={colFormulaDraft()}
                  onInput={(e) => setColFormulaDraft(e.currentTarget.value)}
                  placeholder='e.g. Hours * Rate'
                />
                <Show when={!formulaCheck().ok}>
                  <div style="font-size: 11px; color: var(--danger, #e03e3e)">
                    ✕ {(!formulaCheck().ok ? (formulaCheck() as { ok: false; error: string }).error : "")}
                  </div>
                </Show>
                <Show when={(props.allColumns?.length ?? 0) > 0}>
                  <div class="row" style="gap: 4px; flex-wrap: wrap">
                    <For each={(props.allColumns ?? []).filter((c) => c !== props.col && c !== "page" && c !== "collection" && c !== "view").slice(0, 10)}>
                      {(col) => (
                        <button
                          type="button"
                          class="filter-chip"
                          title={`Insert ${formatFieldRef(col)}`}
                          onClick={() =>
                            setColFormulaDraft((prev) => (prev ? `${prev} ${formatFieldRef(col)}` : formatFieldRef(col)))
                          }
                        >
                          {col}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </Show>
            <Show when={colTypeDraft() === "rollup"}>
              <div class="col" style="gap: 5px">
                <label class="muted" style="font-size: 11px">Relation property</label>
                <Show
                  when={(props.relationColumns?.length ?? 0) > 0}
                  fallback={
                    <input
                      type="text"
                      class="input compact"
                      value={colRollupRelDraft()}
                      onInput={(e) => setColRollupRelDraft(e.currentTarget.value)}
                      placeholder="Relation property name…"
                    />
                  }
                >
                  <select
                    class="input compact"
                    value={colRollupRelDraft()}
                    onChange={(e) => setColRollupRelDraft(e.currentTarget.value)}
                  >
                    <option value="">Choose relation…</option>
                    <For each={props.relationColumns ?? []}>
                      {(rc) => <option value={rc}>⇄ {rc}</option>}
                    </For>
                  </select>
                </Show>
                <label class="muted" style="font-size: 11px">Calculate</label>
                <select
                  class="input compact"
                  value={colRollupAggDraft()}
                  onChange={(e) => setColRollupAggDraft(e.currentTarget.value as ExtendedRollupAgg)}
                >
                  <For each={ROLLUP_AGG_OPTIONS}>
                    {(opt) => <option value={opt.value}>{opt.label}</option>}
                  </For>
                </select>
                <Show when={colRollupAggDraft() !== "count"}>
                  <label class="muted" style="font-size: 11px">Target property</label>
                  <input
                    type="text"
                    class="input compact"
                    value={colRollupPropDraft()}
                    onInput={(e) => setColRollupPropDraft(e.currentTarget.value)}
                    placeholder="e.g. hours, status, due, title…"
                  />
                </Show>
              </div>
            </Show>
            <Show when={colTypeDraft() !== "formula" && colTypeDraft() !== "rollup"}>
              <DefaultValueEditor
                type={colTypeDraft() as CollectionFieldType}
                value={colDefaultDraft()}
                options={colOptionsDraft()}
                relationTarget={colRelationDraft()}
                allNodes={props.poolNodes}
                onChange={setColDefaultDraft}
              />
            </Show>
          </Show>
          <div class="row" style="gap: 6px; margin-top: 2px">
            <button type="submit" class="btn primary compact" style="flex: 1">
              Save
            </button>
            <Show when={props.onDeleteProperty}>
              <button
                type="button"
                class="btn compact danger-outline-btn"
                title={`Delete "${props.col}" property`}
                onClick={() => {
                  const target = props.col;
                  props.onClose();
                  props.onDeleteProperty?.(target);
                }}
              >
                Delete
              </button>
            </Show>
          </div>
        </form>
        <div class="popover-divider" />
      </Show>

      <Show when={props.isSharedCol && props.sharedModelName && props.onEditSharedModel}>
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            props.onClose();
            props.onEditSharedModel?.();
          }}
        >
          <span>❖</span>
          <span>Edit in {props.sharedModelName} model</span>
        </button>
        <div class="popover-divider" />
      </Show>

      <button
        type="button"
        class="popover-item"
        onClick={() => {
          props.onSetPrimarySort(props.col, "asc");
          props.onClose();
        }}
      >
        <span>↑</span>
        <span>Sort ascending</span>
      </button>
      <button
        type="button"
        class="popover-item"
        onClick={() => {
          props.onSetPrimarySort(props.col, "desc");
          props.onClose();
        }}
      >
        <span>↓</span>
        <span>Sort descending</span>
      </button>
      <button
        type="button"
        class="popover-item"
        onClick={() => {
          props.onAddNestedSort(props.col, "asc");
          props.onClose();
        }}
      >
        <span>+</span>
        <span>Then sort by (nested)</span>
      </button>
      <Show when={props.onMoveColumn && (props.canMoveLeft || props.canMoveRight)}>
        <div class="row" style="gap: 4px; padding: 2px 2px">
          <button
            type="button"
            class="popover-item"
            style="flex: 1; justify-content: center"
            disabled={!props.canMoveLeft}
            onClick={() => props.onMoveColumn?.(props.col, -1)}
          >
            <span>←</span>
            <span>Move left</span>
          </button>
          <button
            type="button"
            class="popover-item"
            style="flex: 1; justify-content: center"
            disabled={!props.canMoveRight}
            onClick={() => props.onMoveColumn?.(props.col, 1)}
          >
            <span>Move right</span>
            <span>→</span>
          </button>
        </div>
      </Show>
      <button
        type="button"
        class="popover-item"
        onClick={() => {
          props.onToggleColumn(props.col);
          props.onClose();
        }}
      >
        <span>⊘</span>
        <span>Hide column</span>
      </button>

      <Show when={canEditLocal() && props.onDeleteProperty}>
        <div class="popover-divider" />
        <button
          type="button"
          class="popover-item danger-text"
          onClick={() => {
            const target = props.col;
            props.onClose();
            props.onDeleteProperty?.(target);
          }}
        >
          <span>×</span>
          <span>Delete property</span>
        </button>
      </Show>
    </div>
  );
}
