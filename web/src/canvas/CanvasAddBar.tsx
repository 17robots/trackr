import { createSignal, For, onSettled, Show } from "solid-js";
import type { PageTemplate } from "../api";
import { SlashInsertPopover, type SlashInsertItem } from "./SlashInsertPopover";

export type AddableBlockKind = "doc" | "container" | "hoist" | "button" | "collection";

export interface CanvasAddBarProps {
  slashInsertOpen: boolean;
  slashFloating: boolean;
  slashTargetSectionTitle?: string | null;
  slashItems: SlashInsertItem[];
  pageTemplates?: PageTemplate[];
  defaultPageTemplateId?: string | null;
  hasQuickInsertBlock: boolean;
  onToggleInlineSlash: () => void;
  onCloseSlash: () => void;
  onAddBlockKind: (kind: AddableBlockKind, sectionId?: number) => void;
  onQuickInsertBlock?: (kind: "section") => void;
  onQuickNewDoc?: () => void;
  onQuickNewCanvas?: () => void;
  onCreateDocFromTemplate?: (tpl: PageTemplate) => void;
  onSetDefaultPageTemplate?: (tplId: string | null) => void;
  onEditPageTemplate?: (tpl: PageTemplate) => void;
  onDeletePageTemplate?: (tpl: PageTemplate) => void;
  onNewPageTemplate?: () => void;
}

export function CanvasAddBar(props: CanvasAddBarProps) {
  const [pageTplOpen, setPageTplOpen] = createSignal(false);

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!pageTplOpen()) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (!target?.closest(".canvas-tpl-anchor")) setPageTplOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && pageTplOpen()) {
        e.preventDefault();
        e.stopPropagation();
        setPageTplOpen(false);
        if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".base-popover")) {
          document.activeElement.blur();
        }
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  });

  return (
    <div class="add-block-bar">
      <Show
        when={props.hasQuickInsertBlock}
        fallback={
          <button
            type="button"
            class="add-block-chip"
            title="Add Collection (⇧C)"
            onClick={() => props.onAddBlockKind("collection")}
          >
            <span class="add-chip-glyph">⊞</span>
            <span>Collection</span>
          </button>
        }
      >
        <div class="popover-anchor">
          <button
            type="button"
            class={
              props.slashInsertOpen && !props.slashFloating
                ? "add-block-chip active"
                : "add-block-chip slash-trigger-chip"
            }
            title="Insert block — Collection, Section, Page, Diagram, Container, Button (/)"
            onClick={(e) => {
              e.stopPropagation();
              setPageTplOpen(false);
              props.onToggleInlineSlash();
            }}
          >
            <span class="add-chip-glyph">/</span>
            <span>Insert</span>
          </button>
          <Show when={props.slashInsertOpen && !props.slashFloating}>
            <SlashInsertPopover
              floating={false}
              targetSectionTitle={props.slashTargetSectionTitle}
              items={props.slashItems}
              onClose={props.onCloseSlash}
            />
          </Show>
        </div>
      </Show>
      <button
        type="button"
        class="add-block-chip"
        title="Create a new Page (Alt+N)"
        onClick={() => (props.onQuickNewDoc ? props.onQuickNewDoc() : props.onAddBlockKind("doc"))}
      >
        <span class="add-chip-glyph">¶</span>
        <span>New page</span>
      </button>
      <Show when={props.onCreateDocFromTemplate}>
        <div class="popover-anchor canvas-tpl-anchor">
          <button
            type="button"
            class={pageTplOpen() ? "add-block-chip active" : "add-block-chip"}
            title="Create or edit Document Templates"
            onClick={(e) => {
              e.stopPropagation();
              setPageTplOpen(!pageTplOpen());
            }}
          >
            <span class="add-chip-glyph">✦</span>
            <span>Templates ▾</span>
          </button>
          <Show when={pageTplOpen()}>
            <div
              class="base-popover"
              style="left: 0; bottom: calc(100% + 6px); top: auto; min-width: 256px"
              onClick={(e) => e.stopPropagation()}
            >
              <div class="popover-label">Document Templates</div>
              <div class="popover-list">
                <For each={props.pageTemplates ?? []}>
                  {(tpl) => {
                    const isDefault = () =>
                      Boolean(props.defaultPageTemplateId) &&
                      props.defaultPageTemplateId === tpl.id;
                    return (
                      <div class="popover-prop-row">
                        <button
                          type="button"
                          class="popover-item"
                          style="flex: 1; min-width: 0"
                          title={`New page from "${tpl.name}"`}
                          onClick={() => {
                            setPageTplOpen(false);
                            props.onCreateDocFromTemplate?.(tpl);
                          }}
                        >
                          <span class="base-view-icon">{tpl.icon || "⊞"}</span>
                          <span class="popover-item-label">{tpl.name}</span>
                          <Show
                            when={isDefault()}
                            fallback={
                              <Show when={tpl.builtin}>
                                <span class="popover-item-meta">preset</span>
                              </Show>
                            }
                          >
                            <span class="subtle-tag" style="font-size: 10px; padding: 0 5px">
                              Default
                            </span>
                          </Show>
                        </button>
                        <div class="popover-prop-actions">
                          <Show when={props.onSetDefaultPageTemplate}>
                            <button
                              type="button"
                              class={isDefault() ? "icon-btn active" : "icon-btn"}
                              style={isDefault() ? "color: var(--accent)" : undefined}
                              title={
                                isDefault()
                                  ? `Remove "${tpl.name}" as default document template`
                                  : `Set "${tpl.name}" as default document template`
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                props.onSetDefaultPageTemplate?.(isDefault() ? null : tpl.id);
                              }}
                            >
                              {isDefault() ? "★" : "☆"}
                            </button>
                          </Show>
                          <Show when={props.onEditPageTemplate}>
                            <button
                              type="button"
                              class="icon-btn"
                              title={
                                tpl.builtin
                                  ? `Customize "${tpl.name}" template`
                                  : `Edit "${tpl.name}" template`
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                setPageTplOpen(false);
                                props.onEditPageTemplate?.(tpl);
                              }}
                            >
                              ✎
                            </button>
                          </Show>
                          <Show when={!tpl.builtin && props.onDeletePageTemplate}>
                            <button
                              type="button"
                              class="icon-btn danger-hover"
                              title={`Delete "${tpl.name}" template`}
                              onClick={(e) => {
                                e.stopPropagation();
                                props.onDeletePageTemplate?.(tpl);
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
              <Show when={props.onNewPageTemplate}>
                <div class="popover-divider" />
                <button
                  type="button"
                  class="popover-item add-view-btn"
                  onClick={() => {
                    setPageTplOpen(false);
                    props.onNewPageTemplate?.();
                  }}
                >
                  <span>+</span>
                  <span>New template</span>
                </button>
              </Show>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}
