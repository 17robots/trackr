import { createSignal, For, Show } from "solid-js";
import type { CollectionFieldSpec, CollectionFieldType, TrackrNode } from "../api";
import { isNarrowViewport } from "../app/mobile";
import { CORE_PROPERTY_TYPES } from "../collectionEngine";
import {
  DefaultValueEditor,
  optionDraftsToResult,
  SelectOptionsEditor,
  type OptionDraft,
} from "../PropertyEditorParts";

export interface AddPropertyPopoverProps {
  left: number;
  top: number;
  availableModels?: string[];
  poolNodes: TrackrNode[];
  onClose: () => void;
  onSubmit: (spec: CollectionFieldSpec) => void;
}

export function AddPropertyPopover(props: AddPropertyPopoverProps) {
  const [name, setName] = createSignal("");
  const [propType, setPropType] = createSignal<CollectionFieldType>("text");
  const [options, setOptions] = createSignal<OptionDraft[]>([]);
  const [relation, setRelation] = createSignal("any");
  const [currencySymbol, setCurrencySymbol] = createSignal("$");
  const [defaultVal, setDefaultVal] = createSignal("");

  function stepType(delta: -1 | 1) {
    const idx = CORE_PROPERTY_TYPES.findIndex((p) => p.type === propType());
    const next =
      CORE_PROPERTY_TYPES[
        (idx + delta + CORE_PROPERTY_TYPES.length) % CORE_PROPERTY_TYPES.length
      ];
    if (next) setPropType(next.type);
  }

  function submit() {
    const cleanName = name().trim().replace(/,/g, "");
    if (!cleanName) return;
    const t = propType();
    const optRes =
      t === "select" || t === "multiselect" ? optionDraftsToResult(options()) : null;
    const cleanDefault = defaultVal().trim();
    const spec: CollectionFieldSpec = {
      name: cleanName,
      type: t,
      ...(optRes ? { choices: optRes.choices, choiceColors: optRes.choiceColors } : {}),
      ...(t === "relation" ? { relationTarget: relation() || "any" } : {}),
      ...(t === "currency" ? { currencySymbol: currencySymbol() || "$" } : {}),
      ...(cleanDefault ? { defaultValue: cleanDefault } : {}),
    };
    props.onSubmit(spec);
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
          <For each={CORE_PROPERTY_TYPES}>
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
            <option value="any">Link to: Any page</option>
            <For each={props.availableModels ?? []}>
              {(m) => <option value={m}>Link to: ❖ {m}</option>}
            </For>
          </select>
        </Show>

        <DefaultValueEditor
          type={propType()}
          value={defaultVal()}
          options={options()}
          relationTarget={relation()}
          allNodes={props.poolNodes}
          onChange={setDefaultVal}
        />

        <div class="row" style="justify-content: flex-end; gap: 6px; margin-top: 2px">
          <button type="button" class="popover-ghost" onClick={props.onClose}>
            Cancel
          </button>
          <button
            type="button"
            class="btn primary compact"
            disabled={!name().trim()}
            onClick={submit}
          >
            Add Property
          </button>
        </div>
      </div>
    </div>
  );
}
