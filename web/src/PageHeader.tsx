import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { Model, PropValue, TrackrNode } from "./api";
import { PageViewPicker } from "./PageMenu";
import { canEdit } from "./app/access";
import { VIEW_NAMES, viewIcon, type PageView } from "./pageView";

/** The icons the icon picker offers. */
export const CURATED_ICONS = ["▣", "⊞", "¶", "◈", "◇", "◉", "◎", "✦", "★", "❖", "◷", "⇄", "↗", "≡", "▤", "◫", "✓", "ƒ", "Σ", "#"];

export interface PageHeaderProps {
  node: TrackrNode;
  view: PageView;
  /** The parent page; the header links back to it. */
  parent: TrackrNode | null;
  onBack: () => void;

  /** The title as typed so far; the page owns its draft. */
  titleValue: string;
  titlePlaceholder?: string;
  titleRef?: (el: HTMLInputElement) => void;
  onTitleInput: (value: string) => void;
  onTitleBlur: () => void;
  onTitleKeyDown?: (e: KeyboardEvent & { currentTarget: HTMLInputElement }) => void;
  /** Keyboard highlight on the title row. */
  titleFocused?: boolean;
  /** data-item-slot of the title row, for pages that number title, properties and text. */
  titleSlot?: number;
  onTitleRowClick?: () => void;
  /** Shown after the title (a canvas's card and link count). */
  titleExtra?: JSX.Element;

  onUpdateProp: (node: TrackrNode, key: string, value: PropValue) => void;

  /** Models: tags with edit and detach, and "+ Model" to attach one. */
  availableModels?: Model[];
  onEditModel?: (modelName: string) => void;
  onUpdateModels?: (node: TrackrNode, nextModels: string[]) => void;
  onModelAttached?: () => void;
  /** Bumped to open or close the model picker (m). */
  modelPickerTick?: number;

  /** View picker; left out where the view can't change (templates). */
  onChangeView?: (view: PageView) => void;
  viewBlockedReason?: (view: PageView) => string | null;

  isPinned?: boolean;
  onTogglePin?: () => void;

  /** Left of the bar after the back link: sibling steps, collection badge. */
  barLeft?: JSX.Element;
  /** Right of the bar before the view picker: tools only one view has. */
  barRight?: JSX.Element;
  /** The page's ⋯ menu. */
  menu: JSX.Element;

  /** Peeks keep their own controls: open in full, side or center, and close. */
  isPeek?: boolean;
  onExpandPeek?: () => void;
  peekMode?: "center" | "side";
  onTogglePeekMode?: () => void;
  onClosePeek?: () => void;
}

/**
 * The header every page has, whatever its view: back to the parent page,
 * models, view picker, pin and ⋯ menu on the bar; icon, title and
 * description below it.
 */
export function PageHeader(props: PageHeaderProps) {
  const [iconPickerOpen, setIconPickerOpen] = createSignal(false);
  const [modelPickerOpen, setModelPickerOpen] = createSignal(false);
  const [viewPickerOpen, setViewPickerOpen] = createSignal(false);
  const [descDraft, setDescDraft] = createSignal<string | null>(null);

  let lastModelTick = props.modelPickerTick ?? 0;
  createEffect(
    () => props.modelPickerTick ?? 0,
    (tick) => {
      if (tick === lastModelTick) return;
      lastModelTick = tick;
      setModelPickerOpen(!modelPickerOpen());
    },
  );

  let lastNodeId = props.node.id;
  createEffect(
    () => props.node.id,
    (id) => {
      if (id === lastNodeId) return;
      lastNodeId = id;
      setIconPickerOpen(false);
      setModelPickerOpen(false);
      setViewPickerOpen(false);
      setDescDraft(null);
    },
  );

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (iconPickerOpen() && !t?.closest(".page-icon-anchor")) setIconPickerOpen(false);
      if (modelPickerOpen() && !t?.closest(".model-picker-anchor")) setModelPickerOpen(false);
      if (viewPickerOpen() && !t?.closest(".page-view-anchor")) setViewPickerOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (!iconPickerOpen() && !modelPickerOpen() && !viewPickerOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      setIconPickerOpen(false);
      setModelPickerOpen(false);
      setViewPickerOpen(false);
      if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".base-popover")) {
        document.activeElement.blur();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  });

  const icon = () => {
    const raw = props.node.props.icon;
    return typeof raw === "string" && raw.trim() ? raw.trim() : "";
  };
  const description = () => {
    const raw = props.node.props.description;
    return typeof raw === "string" ? raw : "";
  };

  return (
    <header class={props.isPeek ? "page-header in-peek" : "page-header"} data-view={props.view}>
      <div class="page-header-bar">
        <div class="page-header-bar-left">
          <Show when={props.isPeek && props.onExpandPeek}>
            <button
              type="button"
              class="ghost-tool peek-expand-btn"
              title="Open the full page (Enter)"
              aria-label="Open the full page"
              onClick={() => props.onExpandPeek?.()}
            >
              ⤢
            </button>
          </Show>
          <Show when={!props.isPeek && props.parent}>
            {(parent) => (
              <button
                type="button"
                class="ghost-tool page-back-btn"
                title={`Back to ${parent().title} (U)`}
                onClick={() => props.onBack()}
              >
                ← {parent().title}
              </button>
            )}
          </Show>
          {props.barLeft}
          <For each={props.node.models}>
            {(m) => (
              <span class="subtle-tag page-model-tag" style="gap: 4px">
                <button
                  type="button"
                  style="background: transparent; border: none; color: inherit; font: inherit; cursor: pointer; padding: 0"
                  title={`Edit "${m}" model`}
                  onClick={() => props.onEditModel?.(m)}
                >
                  ❖ {m}
                </button>
                <Show when={props.onUpdateModels}>
                  <button
                    type="button"
                    class="filter-x"
                    title={`Detach "${m}" model`}
                    onClick={() =>
                      props.onUpdateModels?.(
                        props.node,
                        props.node.models.filter((x) => x !== m),
                      )
                    }
                  >
                    ×
                  </button>
                </Show>
              </span>
            )}
          </For>
          <Show when={props.onUpdateModels && (props.availableModels?.length ?? 0) > 0}>
            <div class="popover-anchor model-picker-anchor">
              <button
                type="button"
                class="ghost-tool"
                style="font-size: 12px"
                title="Attach a model (M)"
                onClick={() => setModelPickerOpen(!modelPickerOpen())}
              >
                + Model
              </button>
              <Show when={modelPickerOpen()}>
                <div class="base-popover" style="left: 0; top: calc(100% + 4px); min-width: 190px">
                  <div class="popover-label">Attach Model</div>
                  <div class="popover-list">
                    <For each={props.availableModels ?? []}>
                      {(m) => {
                        const attached = () => props.node.models.includes(m.name);
                        return (
                          <button
                            type="button"
                            class={attached() ? "popover-item active" : "popover-item"}
                            onClick={() => {
                              const next = attached()
                                ? props.node.models.filter((x) => x !== m.name)
                                : [...props.node.models, m.name];
                              props.onUpdateModels?.(props.node, next);
                              props.onModelAttached?.();
                              setModelPickerOpen(false);
                            }}
                          >
                            <span class="base-view-icon">❖</span>
                            <span class="popover-item-label">{m.name}</span>
                            <Show when={attached()}>
                              <span class="popover-check">✓</span>
                            </Show>
                          </button>
                        );
                      }}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Show>
        </div>

        <div class="page-header-bar-right">
          {props.barRight}
          <Show when={props.onChangeView}>
            <div class="popover-anchor page-view-anchor edit-only">
              <button
                type="button"
                class={viewPickerOpen() ? "ghost-tool active page-view-btn" : "ghost-tool page-view-btn"}
                title="Show this page as text, canvas or collection"
                aria-haspopup="menu"
                aria-expanded={viewPickerOpen() ? "true" : "false"}
                onClick={(e) => {
                  e.stopPropagation();
                  setViewPickerOpen(!viewPickerOpen());
                }}
              >
                {viewIcon(props.view)} {VIEW_NAMES[props.view]} ▾
              </button>
              <Show when={viewPickerOpen()}>
                <div
                  class="base-popover page-view-popover"
                  style="right: 0; top: calc(100% + 4px); min-width: 180px"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div class="popover-label">View</div>
                  <PageViewPicker
                    view={props.view}
                    blockedReason={props.viewBlockedReason}
                    onPick={(v) => {
                      setViewPickerOpen(false);
                      props.onChangeView?.(v);
                    }}
                  />
                </div>
              </Show>
            </div>
          </Show>
          <Show when={props.onTogglePin && canEdit()}>
            <button
              type="button"
              class={props.isPinned ? "ghost-tool active page-pin-btn" : "ghost-tool page-pin-btn"}
              title={props.isPinned ? "Unpin from Favorites" : "Pin to Favorites"}
              onClick={() => props.onTogglePin?.()}
            >
              {props.isPinned ? "★" : "☆"}
            </button>
          </Show>
          {props.menu}
          <Show when={props.isPeek && props.onTogglePeekMode}>
            <button
              type="button"
              class="ghost-tool peek-mode-btn"
              title={props.peekMode === "side" ? "Show as a centered card (1)" : "Show as a side panel (2)"}
              aria-label={props.peekMode === "side" ? "Show as a centered card" : "Show as a side panel"}
              onClick={() => props.onTogglePeekMode?.()}
            >
              {props.peekMode === "side" ? "◧" : "◫"}
            </button>
          </Show>
          <Show when={props.isPeek && props.onClosePeek}>
            <button
              type="button"
              class="icon-btn"
              title="Close (Esc)"
              onClick={() => props.onClosePeek?.()}
            >
              ×
            </button>
          </Show>
        </div>
      </div>

      <div
        data-item-slot={props.titleSlot}
        class={props.titleFocused ? "page-header-hero item-row-focused" : "page-header-hero"}
        onClick={() => props.onTitleRowClick?.()}
      >
        <div class="popover-anchor page-icon-anchor">
          <button
            type="button"
            class={icon() ? "page-icon-btn has-icon" : "page-icon-btn"}
            title="Set icon"
            onClick={(e) => {
              e.stopPropagation();
              setIconPickerOpen(!iconPickerOpen());
            }}
          >
            {icon() || viewIcon(props.view)}
          </button>
          <Show when={iconPickerOpen()}>
            <div class="base-popover icon-picker-popover">
              <div class="popover-label">Choose Icon</div>
              <div class="icon-picker-grid">
                <For each={CURATED_ICONS}>
                  {(ic) => (
                    <button
                      type="button"
                      class="icon-pick-cell"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onUpdateProp(props.node, "icon", ic);
                        setIconPickerOpen(false);
                      }}
                    >
                      {ic}
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>
        </div>

        <div class="page-header-text">
          <div class="page-header-title-row">
            <input
              ref={(el) => props.titleRef?.(el)}
              class="page-title-input"
              readonly={!canEdit()}
              value={props.titleValue}
              placeholder={props.titlePlaceholder ?? "Untitled"}
              onInput={(e) => props.onTitleInput(e.currentTarget.value)}
              onBlur={() => props.onTitleBlur()}
              onKeyDown={(e) => props.onTitleKeyDown?.(e)}
            />
            {props.titleExtra}
          </div>
          <input
            class={description() || descDraft() ? "page-desc-input has-desc" : "page-desc-input"}
            readonly={!canEdit()}
            value={descDraft() !== null ? descDraft()! : description()}
            onInput={(e) => setDescDraft(e.currentTarget.value)}
            onBlur={() => {
              const d = descDraft();
              setDescDraft(null);
              if (d !== null && d.trim() !== description()) {
                props.onUpdateProp(props.node, "description", d.trim());
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setDescDraft(null);
                e.currentTarget.blur();
              }
            }}
            placeholder="Add a short description..."
          />
        </div>
      </div>
    </header>
  );
}
