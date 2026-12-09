import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { isTemplateNode, type ContainerBlock, type PropValue, type TrackrNode } from "../api";
import { PageExportMenu, pageReports, pageRows } from "../PageExportMenu";
import { CURATED_ICONS } from "../NodePageView";

export interface ContainerHeroHeaderProps {
  container: TrackrNode;
  parentContainer: TrackrNode | null;
  isFullPageDb: boolean;
  defaultFullWidth?: boolean;
  editMode?: boolean;
  isPinned?: boolean;
  onOpenNode: (node: TrackrNode) => void;
  onQuickRename: (node: TrackrNode, title: string) => void;
  onQuickPropChange: (node: TrackrNode, key: string, value: PropValue) => void;
  onOpenContainerSettings?: () => void;
  onOpenLocalGraph?: () => void;
  onToggleEditMode?: () => void;
  onTogglePin?: () => void;
  onSwitchToPage?: () => void;
  onSaveAsTemplate?: () => void;
  /** For the Export menu: the page's rows and the reports kept on it. */
  allNodes?: TrackrNode[];
  allBlocks?: ContainerBlock[];
  onRunReportById?: (reportId: number) => void;
  /** Keyboard highlight on the title (k past the top of the page). */
  titleFocused?: boolean;
  /** Bumped to start editing the title (Enter on the highlight, or Shift+R). */
  editTitleTick?: number;
  /** Enter or Escape in the title input hands focus back to the highlight. */
  onTitleEditDone?: () => void;
}

export function ContainerHeroHeader(props: ContainerHeroHeaderProps) {
  const [iconPickerOpen, setIconPickerOpen] = createSignal(false);
  const [moreMenuOpen, setMoreMenuOpen] = createSignal(false);
  // The ⋯ menu shows the Export menu in its place while this is on.
  const [exportOpen, setExportOpen] = createSignal(false);
  createEffect(moreMenuOpen, (open) => {
    if (!open) setExportOpen(false);
  });
  const [headerTitleDraft, setHeaderTitleDraft] = createSignal<string | null>(null);
  const [headerDescDraft, setHeaderDescDraft] = createSignal<string | null>(null);
  let titleInputEl: HTMLInputElement | undefined;
  // Escape drops the draft. A plain flag, because the blur handler runs before a signal write lands.
  let titleCancelled = false;
  createEffect(
    () => props.editTitleTick ?? 0,
    (tick) => {
      if (!tick) return;
      titleInputEl?.focus();
      titleInputEl?.select();
    },
  );

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!moreMenuOpen() && !iconPickerOpen()) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (moreMenuOpen() && !target?.closest(".container-more-anchor")) {
        setMoreMenuOpen(false);
      }
      if (iconPickerOpen() && !target?.closest(".container-icon-anchor")) {
        setIconPickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (moreMenuOpen() || iconPickerOpen()) {
        e.preventDefault();
        e.stopPropagation();
        setMoreMenuOpen(false);
        setIconPickerOpen(false);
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

  const containerIcon = () => {
    const raw = props.container.props.icon;
    return typeof raw === "string" && raw.trim() ? raw.trim() : "";
  };

  const containerDesc = () => {
    const raw = props.container.props.description;
    return typeof raw === "string" ? raw : "";
  };

  const isFullWidth = () => {
    const raw = props.container.props.full_width;
    if (raw === true || raw === "true") return true;
    if (raw === false || raw === "false") return false;
    return props.defaultFullWidth === true;
  };

  function setWidthPref(nextFull: boolean) {
    if (isFullWidth() === nextFull) return;
    const colDefault = props.defaultFullWidth === true;
    props.onQuickPropChange(props.container, "full_width", nextFull === colDefault ? "" : nextFull);
  }

  return (
    <>
      <Show when={props.parentContainer}>
        {(parent) => (
          <div class="container-back-row">
            <button
              type="button"
              class="ghost-tool"
              title={`Back to ${parent().title} (U)`}
              onClick={() => props.onOpenNode(parent())}
            >
              ← Back to {parent().title}
            </button>
          </div>
        )}
      </Show>
      <header class="container-hero notion-page-header">
        <div class="container-hero-main">
          <div class="popover-anchor container-icon-anchor">
            <button
              type="button"
              class={containerIcon() ? "container-icon-btn has-icon" : "container-icon-btn"}
              title="Set container icon"
              onClick={() => setIconPickerOpen(!iconPickerOpen())}
            >
              {containerIcon() || (props.isFullPageDb ? "⊞" : "▣")}
            </button>
            <Show when={iconPickerOpen()}>
              <div class="base-popover icon-picker-popover">
                <div class="popover-label">Container Icon</div>
                <div class="icon-picker-grid">
                  <For each={CURATED_ICONS}>
                    {(ic) => (
                      <button
                        type="button"
                        class="icon-pick-cell"
                        onClick={() => {
                          props.onQuickPropChange(props.container, "icon", ic);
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

          <div class="container-hero-text">
            <input
              ref={titleInputEl}
              class={props.titleFocused ? "container-hero-title kbd-title-focused" : "container-hero-title"}
              value={headerTitleDraft() !== null ? headerTitleDraft()! : props.container.title}
              onInput={(e) => setHeaderTitleDraft(e.currentTarget.value)}
              onBlur={() => {
                const d = titleCancelled ? null : headerTitleDraft();
                titleCancelled = false;
                setHeaderTitleDraft(null);
                if (d !== null && d.trim() && d.trim() !== props.container.title) {
                  props.onQuickRename(props.container, d.trim());
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                  props.onTitleEditDone?.();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  titleCancelled = true;
                  setHeaderTitleDraft(null);
                  e.currentTarget.blur();
                  props.onTitleEditDone?.();
                }
              }}
              placeholder="Untitled container..."
            />
            <input
              class={
                containerDesc() || headerDescDraft()
                  ? "container-hero-desc has-desc"
                  : "container-hero-desc"
              }
              value={headerDescDraft() !== null ? headerDescDraft()! : containerDesc()}
              onInput={(e) => setHeaderDescDraft(e.currentTarget.value)}
              onBlur={() => {
                const d = headerDescDraft();
                setHeaderDescDraft(null);
                if (d !== null && d.trim() !== containerDesc()) {
                  props.onQuickPropChange(props.container, "description", d.trim());
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  setHeaderDescDraft(null);
                  e.currentTarget.blur();
                }
              }}
              placeholder="Add a short description..."
            />
          </div>
        </div>

        <div class="container-hero-meta notion-header-tools">
          <Show when={props.onSwitchToPage}>
            <button
              type="button"
              class="ghost-tool"
              title="Switch to Page view — text-first Markdown with inline embeds (Alt+Shift+L)"
              onClick={() => props.onSwitchToPage?.()}
            >
              ¶ Page
            </button>
          </Show>
          <div class="popover-anchor container-more-anchor">
            <button
              type="button"
              class={moreMenuOpen() ? "ghost-tool active" : "ghost-tool"}
              title="Container options, settings & layout"
              onClick={(e) => {
                e.stopPropagation();
                setIconPickerOpen(false);
                setMoreMenuOpen(!moreMenuOpen());
              }}
            >
              ⋯
            </button>
            <Show when={moreMenuOpen()}>
              <div
                class="base-popover"
                style="right: 0; top: calc(100% + 4px); min-width: 220px"
                onClick={(e) => e.stopPropagation()}
              >
                <Show when={exportOpen()}>
                  <PageExportMenu
                    page={() => props.container}
                    rows={pageRows(props.container, props.allNodes ?? [])}
                    reports={pageReports(props.container, props.allBlocks ?? [])}
                    onRunReport={props.onRunReportById}
                    onClose={() => setMoreMenuOpen(false)}
                  />
                </Show>
                <Show when={!exportOpen()}>
                <div class="popover-label">Page</div>
                <div class="popover-list">
                  <Show when={props.onOpenContainerSettings}>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        props.onOpenContainerSettings?.();
                      }}
                    >
                      <span class="base-view-icon">⚙</span>
                      <span class="popover-item-label">Hub Settings</span>
                      <span class="popover-item-meta">Ctrl,</span>
                    </button>
                  </Show>
                  <Show when={props.onOpenLocalGraph}>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        props.onOpenLocalGraph?.();
                      }}
                    >
                      <span class="base-view-icon">◈</span>
                      <span class="popover-item-label">Knowledge Graph</span>
                      <span class="popover-item-meta">⌘⇧G</span>
                    </button>
                  </Show>
                  <Show when={props.onTogglePin}>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => {
                        props.onTogglePin?.();
                      }}
                    >
                      <span class="base-view-icon">{props.isPinned ? "★" : "☆"}</span>
                      <span class="popover-item-label">
                        {props.isPinned ? "Unpin from Favorites" : "Pin to Favorites"}
                      </span>
                    </button>
                  </Show>
                  <Show when={props.onSaveAsTemplate && !isTemplateNode(props.container)}>
                    <button
                      type="button"
                      class="popover-item"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        props.onSaveAsTemplate?.();
                      }}
                    >
                      <span class="base-view-icon">✦</span>
                      <span class="popover-item-label">Save as template</span>
                    </button>
                  </Show>
                  <button type="button" class="popover-item page-export-open" onClick={() => setExportOpen(true)}>
                    <span class="base-view-icon">⤓</span>
                    <span class="popover-item-label">Export…</span>
                  </button>
                </div>
                <Show when={!props.isFullPageDb}>
                  <div class="popover-sep" />
                  <div class="popover-label">View</div>
                  <div class="popover-list">
                    <div class="popover-mode-row">
                      <span class="popover-mode-label">Width</span>
                      <div class="doc-mode-pills">
                        <button
                          type="button"
                          class={!isFullWidth() ? "ghost-pill active" : "ghost-pill"}
                          title="Standard centered width"
                          onClick={() => setWidthPref(false)}
                        >
                          Standard
                        </button>
                        <button
                          type="button"
                          class={isFullWidth() ? "ghost-pill active" : "ghost-pill"}
                          title="Full width layout"
                          onClick={() => setWidthPref(true)}
                        >
                          Full
                        </button>
                      </div>
                    </div>
                    <Show when={props.onToggleEditMode}>
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          props.onToggleEditMode?.();
                        }}
                      >
                        <span class="base-view-icon">⊞</span>
                        <span class="popover-item-label">Lock layout</span>
                        <Show when={props.editMode === false}>
                          <span class="popover-check">✓</span>
                        </Show>
                      </button>
                    </Show>
                  </div>
                </Show>
                </Show>
              </div>
            </Show>
          </div>
        </div>
      </header>
    </>
  );
}
