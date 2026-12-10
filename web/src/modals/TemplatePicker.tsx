import { For, Show } from "solid-js";
import type { PageTemplate } from "../api";

// The one template picker: New page, a collection's New form and Quick
// capture all choose with it from the same list (templatesInContext).

export function TemplatePicker(props: {
  /** templatesInContext, for the same collection. */
  templates: PageTemplate[];
  /** The collection the new page is a row of, if any. */
  collectionBlockId?: number | null;
  /** The chosen template's id; "" for none. */
  value: string;
  onChange: (id: string) => void;
  /** The template a collection picks by default, marked in the list. */
  defaultId?: string;
  /** What no template is called: "No template" unless given. */
  blankLabel?: string;
  /** A collection's title, for labelling another collection's row template. */
  collectionTitle?: (blockId: number) => string;
  ref?: (el: HTMLSelectElement) => void;
}) {
  const own = () => props.templates.filter((t) => props.collectionBlockId && t.collectionBlockId === props.collectionBlockId);
  const saved = () => props.templates.filter((t) => !t.builtin && !own().includes(t));
  const builtins = () => props.templates.filter((t) => t.builtin);
  const label = (tpl: PageTemplate) => {
    const where =
      tpl.collectionBlockId && tpl.collectionBlockId !== props.collectionBlockId
        ? props.collectionTitle?.(tpl.collectionBlockId) || "a collection"
        : "";
    const mark = props.defaultId && props.defaultId === tpl.id ? " · default" : "";
    return `${tpl.icon || "¶"} ${tpl.name}${where ? ` — row of ${where}` : ""}${mark}`;
  };
  return (
    <select
      class="input template-picker"
      ref={props.ref}
      value={props.value}
      onChange={(e) => props.onChange(e.currentTarget.value)}
    >
      <option value="" data-name={props.blankLabel ?? "No template"}>
        {props.blankLabel ?? "No template"}
      </option>
      <Show when={own().length > 0}>
        <optgroup label="This collection">
          <For each={own()}>
            {(tpl) => (
              <option value={tpl.id} data-name={tpl.name}>
                {label(tpl)}
              </option>
            )}
          </For>
        </optgroup>
      </Show>
      <Show when={saved().length > 0}>
        <optgroup label="Saved">
          <For each={saved()}>
            {(tpl) => (
              <option value={tpl.id} data-name={tpl.name}>
                {label(tpl)}
              </option>
            )}
          </For>
        </optgroup>
      </Show>
      <Show when={builtins().length > 0}>
        <optgroup label="Built in">
          <For each={builtins()}>
            {(tpl) => (
              <option value={tpl.id} data-name={tpl.name} title={tpl.builtin?.description}>
                {label(tpl)}
              </option>
            )}
          </For>
        </optgroup>
      </Show>
    </select>
  );
}
