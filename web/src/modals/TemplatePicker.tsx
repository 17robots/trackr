import { For } from "solid-js";
import { formatTemplateDisplayName, type PageTemplate } from "../api";

// The one template picker: New page, a collection's New form and Quick
// capture all choose with it from the workspace's Templates folder.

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
  /** Unused legacy prop kept optional for call-site compatibility. */
  collectionTitle?: (blockId: number) => string;
  ref?: (el: HTMLSelectElement) => void;
}) {
  const userTemplates = () => props.templates.filter((t) => !t.builtin);
  const label = (tpl: PageTemplate) => {
    const display = formatTemplateDisplayName(tpl);
    const mark = props.defaultId && props.defaultId === tpl.id ? " · default" : "";
    return `${tpl.icon || "⊞"} ${display}${mark}`;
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
      <For each={userTemplates()}>
        {(tpl) => (
          <option value={tpl.id} data-name={tpl.name}>
            {label(tpl)}
          </option>
        )}
      </For>
    </select>
  );
}
