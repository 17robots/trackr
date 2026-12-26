import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import {
  listSelectableCollections,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type PageBlock,
  type TrackrNode,
} from "../api";
import { isNarrowViewport } from "../app/mobile";
import {
  COLLECTION_PROPERTY_TYPES,
  type ExtendedCollectionFieldSpec,
  type ExtendedCollectionFieldType,
} from "../collectionEngine";
import {
  compileExpr,
  formatFieldRef,
  type ExtendedRollupAgg,
} from "../formulas";
import {
  DefaultValueEditor,
  optionDraftsToResult,
  SelectOptionsEditor,
  type OptionDraft,
} from "../PropertyEditorParts";

export const ROLLUP_AGG_OPTIONS: { value: ExtendedRollupAgg; label: string }[] = [
  { value: "count", label: "Count all" },
  { value: "count_empty", label: "Count empty" },
  { value: "sum", label: "Sum" },
  { value: "avg", label: "Average" },
  { value: "min", label: "Min" },
  { value: "max", label: "Max" },
  { value: "percent_done", label: "% Done" },
  { value: "percent_checked", label: "% Checked" },
  { value: "show_original", label: "Show original" },
  { value: "show_unique", label: "Show unique" },
  { value: "earliest_date", label: "Earliest date" },
  { value: "latest_date", label: "Latest date" },
];

export interface AddPropertyPopoverProps {
  left: number;
  top: number;
  availableModels?: string[];
  allColumns?: string[];
  relationColumns?: string[];
  poolNodes: TrackrNode[];
  allBlocks?: PageBlock[];
  currentBlockId?: number;
  onCreateSourceCollection?: (opts: {
    title: string;
    visibility: "private" | "visible";
  }) => Promise<PageBlock | null>;
  onDiscardUnusedBackingList?: (sourceBlockId: number) => void;
  onClose: () => void;
  onSubmit: (spec: CollectionFieldSpec) => void;
}

export function AddPropertyPopover(props: AddPropertyPopoverProps) {
  const [name, setName] = createSignal("");
  const [propType, setPropType] = createSignal<ExtendedCollectionFieldType>("text");
  const [options, setOptions] = createSignal<OptionDraft[]>([]);
  const [sourceCollectionId, setSourceCollectionId] = createSignal<number | null>(null);
  const [creatingSource, setCreatingSource] = createSignal<"private" | "visible" | null>(null);
  const [relation, setRelation] = createSignal("any");
  const [twoWay, setTwoWay] = createSignal(false);
  const [reverseBlockId, setReverseBlockId] = createSignal<number | null>(null);
  const [reverseField, setReverseField] = createSignal("");
  const [currencySymbol, setCurrencySymbol] = createSignal("$");
  const [defaultVal, setDefaultVal] = createSignal("");
  const [formulaExpr, setFormulaExpr] = createSignal("");
  const [rollupRelation, setRollupRelation] = createSignal(props.relationColumns?.[0] ?? "");
  const [rollupAgg, setRollupAgg] = createSignal<ExtendedRollupAgg>("count");
  const [rollupProp, setRollupProp] = createSignal("");

  const formulaCheck = createMemo(() => {
    const expr = formulaExpr().trim();
    if (!expr) return { ok: true as const, empty: true };
    const res = compileExpr(expr);
    return res.ok ? { ok: true as const, empty: false } : { ok: false as const, error: res.error };
  });

  const collectionChoices = createMemo(() =>
    listSelectableCollections(props.poolNodes, props.allBlocks, props.currentBlockId),
  );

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
    const desiredTitle = name().trim() || "List";
    if (!name().trim()) setName(desiredTitle);
    setCreatingSource(visibility);
    try {
      const created = await props.onCreateSourceCollection({
        title: desiredTitle,
        visibility,
      });
      if (created) {
        if (visibility === "private") createdPrivateBlockIds.push(created.id);
        setSourceCollectionId(created.id);
      }
    } finally {
      setCreatingSource(null);
    }
  }

  function stepType(delta: -1 | 1) {
    const idx = COLLECTION_PROPERTY_TYPES.findIndex((p) => p.type === propType());
    const next =
      COLLECTION_PROPERTY_TYPES[
        (idx + delta + COLLECTION_PROPERTY_TYPES.length) % COLLECTION_PROPERTY_TYPES.length
      ];
    if (next) setPropType(next.type);
  }

  function submit() {
    const cleanName = name().trim().replace(/,/g, "");
    if (!cleanName) return;
    const t = propType();
    if (t === "formula" && (!formulaExpr().trim() || !formulaCheck().ok)) return;
    if (t === "rollup" && !rollupRelation().trim()) return;
    const optRes =
      t === "select" || t === "multiselect" ? optionDraftsToResult(options()) : null;
    const cleanDefault = t === "formula" || t === "rollup" ? "" : defaultVal().trim();
    const srcColId =
      t === "select" || t === "multiselect" ? sourceCollectionId() : null;
    committedSourceId = srcColId;
    const cleanRev = reverseField().trim().replace(/,/g, "");
    const enableTwoWay = t === "relation" && twoWay() && cleanRev.length > 0;
    const spec: ExtendedCollectionFieldSpec = {
      name: cleanName,
      type: t,
      ...(optRes ? { choices: optRes.choices, choiceColors: optRes.choiceColors } : {}),
      ...(srcColId ? { sourceCollectionId: srcColId } : {}),
      ...(t === "relation"
        ? {
            relationTarget: relation() || "any",
            ...(enableTwoWay
              ? {
                  twoWay: true,
                  reverseField: cleanRev,
                  ...(reverseBlockId() ? { reverseBlockId: reverseBlockId()! } : {}),
                }
              : {}),
          }
        : {}),
      ...(t === "currency" ? { currencySymbol: currencySymbol() || "$" } : {}),
      ...(t === "formula" ? { formulaExpr: formulaExpr().trim() } : {}),
      ...(t === "rollup"
        ? {
            rollupRelation: rollupRelation().trim(),
            rollupAgg: rollupAgg(),
            ...(rollupProp().trim() ? { rollupProp: rollupProp().trim() } : {}),
          }
        : {}),
      ...(cleanDefault ? { defaultValue: cleanDefault } : {}),
    };
    props.onSubmit(spec as unknown as CollectionFieldSpec);
  }

  return (
    <div
      class="base-popover add-prop-popover"
      style={{
        position: "fixed",
        left: `${props.left}px`,
        top: `${props.top}px`,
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
        } else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          e.stopPropagation();
          stepType(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <div class="popover-label">
        New Property <span class="muted desktop-only-hint" style="font-weight: 400">· ↑↓ type · ↵ add</span>
      </div>
      <div class="add-prop-form">
        <input
          type="search"
          name="search"
          class="input compact"
          autocomplete="off"
          data-bwignore="true"
          data-1p-ignore="true"
          data-lpignore="true"
          data-protonpass-ignore="true"
          data-form-type="other"
          ref={(el) => {
            if (!isNarrowViewport()) queueMicrotask(() => el.focus());
          }}
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              e.stopPropagation();
              stepType(e.key === "ArrowDown" ? 1 : -1);
            } else if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              submit();
            }
          }}
          placeholder="e.g. Status, Priority, Tags..."
        />

        <div class="prop-type-grid">
          <For each={COLLECTION_PROPERTY_TYPES}>
            {(pt) => (
              <button
                type="button"
                class={propType() === pt.type ? "prop-type-btn active" : "prop-type-btn"}
                onClick={() => setPropType(pt.type)}
              >
                <span class="prop-type-glyph">{pt.icon}</span>
                <span>{pt.label}</span>
              </button>
            )}
          </For>
        </div>

        <Show when={propType() === "select" || propType() === "multiselect"}>
          <Show when={collectionChoices().length > 0 || props.onCreateSourceCollection}>
            <div class="col" style="gap: 5px">
              <label class="muted" style="font-size: 11px">
                Source list (optional)
              </label>
              <select
                class="input compact"
                value={sourceCollectionId() ? String(sourceCollectionId()) : ""}
                onChange={(e) => {
                  const n = Number(e.currentTarget.value);
                  setSourceCollectionId(Number.isFinite(n) && n > 0 ? n : null);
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
                    title="Create a private backing collection nested under this page (hidden from sidebar; items open as pages; surface anytime)"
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
              <Show when={sourceCollectionId()}>
                <div class="muted" style="font-size: 11px; line-height: 1.35">
                  Dropdown dynamically pulls items from this collection as linkable pills.
                </div>
              </Show>
            </div>
          </Show>
          <SelectOptionsEditor items={options()} onChange={setOptions} />
        </Show>

        <Show when={propType() === "currency"}>
          <div class="row" style="justify-content: space-between; align-items: center; gap: 8px">
            <span class="muted" style="font-size: 11.5px">Currency</span>
            <div class="segmented vs-seg">
              <For each={["$", "€", "£", "¥"] as const}>
                {(sym) => (
                  <button
                    type="button"
                    class={currencySymbol() === sym ? "active" : ""}
                    onClick={() => setCurrencySymbol(sym)}
                  >
                    {sym}
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={propType() === "relation"}>
          <select
            class="input compact"
            value={relation()}
            onChange={(e) => setRelation(e.currentTarget.value)}
          >
            <option value="any">Link to: Anything (any page, collection, or canvas)</option>
            <For each={props.availableModels ?? []}>
              {(m) => <option value={m}>Prioritize: ❖ {m} (still links anything)</option>}
            </For>
          </select>
          <Show when={collectionChoices().length > 0}>
            <div class="col" style="gap: 5px; margin-top: 4px">
              <label class="row" style="gap: 6px; font-size: 11.5px; align-items: center; cursor: pointer">
                <input
                  type="checkbox"
                  checked={twoWay()}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    setTwoWay(checked);
                    if (checked) {
                      if (!reverseBlockId() && collectionChoices().length > 0) {
                        setReverseBlockId(collectionChoices()[0].blockId);
                      }
                      if (!reverseField().trim()) {
                        const curBlk = props.allBlocks?.find((b) => b.id === props.currentBlockId);
                        const curPage = curBlk ? props.poolNodes.find((n) => n.id === curBlk.container_id) : null;
                        setReverseField(curPage?.title?.trim() || "Related");
                      }
                    }
                  }}
                />
                <span>⇄ Two-way relation (auto-sync on target DB)</span>
              </label>
              <Show when={twoWay()}>
                <select
                  class="input compact"
                  value={reverseBlockId() ? String(reverseBlockId()) : ""}
                  onChange={(e) => {
                    const n = Number(e.currentTarget.value);
                    setReverseBlockId(Number.isFinite(n) && n > 0 ? n : null);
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
                  value={reverseField()}
                  onInput={(e) => setReverseField(e.currentTarget.value)}
                  placeholder="Reverse property name on target DB…"
                />
              </Show>
            </div>
          </Show>
        </Show>

        <Show when={propType() === "formula"}>
          <div class="col" style="gap: 5px">
            <label class="muted" style="font-size: 11px">
              Formula expression
            </label>
            <textarea
              class="input compact"
              rows={2}
              spellcheck={false}
              value={formulaExpr()}
              onInput={(e) => setFormulaExpr(e.currentTarget.value)}
              placeholder='e.g. Hours * Rate or if(status == "Done", 100, 0)'
            />
            <Show when={!formulaCheck().ok}>
              <div style="font-size: 11px; color: var(--danger, #e03e3e)">
                ✕ {(!formulaCheck().ok ? (formulaCheck() as { ok: false; error: string }).error : "")}
              </div>
            </Show>
            <Show when={(props.allColumns?.length ?? 0) > 0}>
              <div class="row" style="gap: 4px; flex-wrap: wrap">
                <For each={(props.allColumns ?? []).filter((c) => c !== "page" && c !== "collection" && c !== "view").slice(0, 10)}>
                  {(col) => (
                    <button
                      type="button"
                      class="filter-chip"
                      title={`Insert ${formatFieldRef(col)}`}
                      onClick={() =>
                        setFormulaExpr((prev) => (prev ? `${prev} ${formatFieldRef(col)}` : formatFieldRef(col)))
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

        <Show when={propType() === "rollup"}>
          <div class="col" style="gap: 5px">
            <label class="muted" style="font-size: 11px">Relation property</label>
            <Show
              when={(props.relationColumns?.length ?? 0) > 0}
              fallback={
                <input
                  type="text"
                  class="input compact"
                  value={rollupRelation()}
                  onInput={(e) => setRollupRelation(e.currentTarget.value)}
                  placeholder="Relation property name (e.g. Project)…"
                />
              }
            >
              <select
                class="input compact"
                value={rollupRelation()}
                onChange={(e) => setRollupRelation(e.currentTarget.value)}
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
              value={rollupAgg()}
              onChange={(e) => setRollupAgg(e.currentTarget.value as ExtendedRollupAgg)}
            >
              <For each={ROLLUP_AGG_OPTIONS}>
                {(opt) => <option value={opt.value}>{opt.label}</option>}
              </For>
            </select>
            <Show when={rollupAgg() !== "count"}>
              <label class="muted" style="font-size: 11px">Target property</label>
              <input
                type="text"
                class="input compact"
                value={rollupProp()}
                onInput={(e) => setRollupProp(e.currentTarget.value)}
                placeholder="e.g. hours, status, due, title…"
              />
            </Show>
          </div>
        </Show>

        <Show when={propType() !== "formula" && propType() !== "rollup"}>
          <DefaultValueEditor
            type={propType() as CollectionFieldType}
            value={defaultVal()}
            options={options()}
            relationTarget={relation()}
            allNodes={props.poolNodes}
            onChange={setDefaultVal}
          />
        </Show>

        <div class="row" style="justify-content: flex-end; gap: 6px; margin-top: 2px">
          <button type="button" class="popover-ghost" onClick={props.onClose}>
            Cancel
          </button>
          <button
            type="button"
            class="btn primary compact"
            disabled={
              !name().trim() ||
              (propType() === "formula" && (!formulaExpr().trim() || !formulaCheck().ok)) ||
              (propType() === "rollup" && !rollupRelation().trim())
            }
            onClick={submit}
          >
            Add Property
          </button>
        </div>
      </div>
    </div>
  );
}
