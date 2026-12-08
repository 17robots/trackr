import { For, Show } from "solid-js";
import type { CollectionItemTemplate } from "../api";

export interface TemplatesPopoverProps {
  templates: CollectionItemTemplate[];
  defaultTemplateId?: string;
  addLabel?: string;
  onClose: () => void;
  onCreateFromTemplate?: (tpl: CollectionItemTemplate) => void;
  onSetDefaultTemplate?: (tplId: string | null) => void;
  onEditTemplate?: (tpl: CollectionItemTemplate) => void;
  onDeleteTemplate?: (tpl: CollectionItemTemplate) => void;
  onSaveTemplates?: (templates: CollectionItemTemplate[]) => void;
  onAddBlankNew?: () => void;
  onNewTemplate?: () => void;
}

export function TemplatesPopover(props: TemplatesPopoverProps) {
  const activeDefaultTpl = () =>
    props.defaultTemplateId
      ? props.templates.find((t) => t.id === props.defaultTemplateId) ?? null
      : null;

  return (
    <div class="base-popover tpl-menu-popover" style="right: 0; min-width: 276px">
      <div class="popover-label">Templates</div>
      <div class="popover-list">
        <Show
          when={props.templates.length > 0}
          fallback={
            <div class="muted" style="font-size: 12px; padding: 6px 8px">
              No templates yet — create one to open &amp; fill in like a normal page.
            </div>
          }
        >
          <For each={props.templates}>
            {(tpl) => {
              const isDefault = () =>
                Boolean(props.defaultTemplateId) && props.defaultTemplateId === tpl.id;
              return (
                <div class="popover-prop-row">
                  <button
                    type="button"
                    class="popover-item"
                    style="flex: 1; min-width: 0"
                    title={`Create new entry from "${tpl.name}"`}
                    onClick={() => {
                      props.onClose();
                      props.onCreateFromTemplate?.(tpl);
                    }}
                  >
                    <span class="base-view-icon">{tpl.icon || "¶"}</span>
                    <span class="popover-item-label">{tpl.name}</span>
                    <Show when={isDefault()}>
                      <span class="subtle-tag" style="font-size: 10px; padding: 0 5px">
                        Default
                      </span>
                    </Show>
                  </button>
                  <div class="popover-prop-actions">
                    <Show when={props.onSetDefaultTemplate}>
                      <button
                        type="button"
                        class={isDefault() ? "icon-btn active" : "icon-btn"}
                        style={isDefault() ? "color: var(--accent)" : undefined}
                        title={
                          isDefault()
                            ? `Remove "${tpl.name}" as default template`
                            : `Set "${tpl.name}" as default template`
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onSetDefaultTemplate?.(isDefault() ? null : tpl.id);
                        }}
                      >
                        {isDefault() ? "★" : "☆"}
                      </button>
                    </Show>
                    <Show when={props.onEditTemplate}>
                      <button
                        type="button"
                        class="icon-btn"
                        title={`Edit "${tpl.name}" template`}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onClose();
                          props.onEditTemplate?.(tpl);
                        }}
                      >
                        ✎
                      </button>
                    </Show>
                    <Show when={props.onDeleteTemplate || props.onSaveTemplates}>
                      <button
                        type="button"
                        class="icon-btn danger-hover"
                        title={`Delete "${tpl.name}" template`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (props.onDeleteTemplate) {
                            props.onDeleteTemplate(tpl);
                          } else {
                            props.onSaveTemplates?.(props.templates.filter((x) => x.id !== tpl.id));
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
        </Show>
      </div>

      <Show when={activeDefaultTpl() && props.onAddBlankNew}>
        <div class="popover-divider" />
        <button
          type="button"
          class="popover-item"
          onClick={() => {
            props.onClose();
            props.onAddBlankNew?.();
          }}
        >
          <span class="base-view-icon">□</span>
          <span>Blank {props.addLabel || "entry"} (no template)</span>
        </button>
      </Show>

      <Show when={props.onNewTemplate}>
        <div class="popover-divider" />
        <button
          type="button"
          class="popover-item add-view-btn"
          onClick={() => {
            props.onClose();
            props.onNewTemplate?.();
          }}
        >
          <span>+</span>
          <span>New template</span>
        </button>
      </Show>
    </div>
  );
}
