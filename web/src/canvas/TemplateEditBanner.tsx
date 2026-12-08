import { Show } from "solid-js";
import type { GridCanvasProps } from "../GridCanvas";

export type TemplateEditBannerProps = Pick<
  GridCanvasProps,
  | "templateContextLabel"
  | "isDefaultTemplate"
  | "onToggleDefaultTemplate"
  | "onUseTemplate"
  | "onDoneTemplate"
>;

// The banner above a layout template's canvas while it is being edited.
// Extracted from GridCanvas.
export function TemplateEditBanner(props: TemplateEditBannerProps) {
  return (
    <div class="template-edit-banner" style="margin-bottom: 12px; border-radius: 9px">
      <div class="row" style="gap: 8px; min-width: 0">
        <span class="template-banner-badge">⊞ Layout Template</span>
        <span class="muted" style="font-size: 12.5px">
          {props.templateContextLabel
            ? `Editing template in "${props.templateContextLabel}" · Sub-collections, views & columns clone automatically`
            : "Editing reusable layout template · Sub-collections, views & columns clone automatically"}
        </span>
      </div>
      <div class="row" style="gap: 6px; flex-shrink: 0">
        <Show when={props.onToggleDefaultTemplate}>
          <button
            type="button"
            class={props.isDefaultTemplate ? "btn compact active" : "btn compact"}
            style={props.isDefaultTemplate ? "color: var(--accent)" : undefined}
            title={
              props.isDefaultTemplate
                ? "Remove as default template for this collection"
                : "Set as default template for this collection"
            }
            onClick={() => props.onToggleDefaultTemplate?.()}
          >
            {props.isDefaultTemplate ? "★ Default" : "☆ Set default"}
          </button>
        </Show>
        <Show when={props.onUseTemplate}>
          <button
            type="button"
            class="btn primary compact"
            onClick={() => props.onUseTemplate?.()}
          >
            Use template
          </button>
        </Show>
        <Show when={props.onDoneTemplate}>
          <button
            type="button"
            class="btn compact"
            onClick={() => props.onDoneTemplate?.()}
          >
            Done
          </button>
        </Show>
      </div>
    </div>
  );
}
