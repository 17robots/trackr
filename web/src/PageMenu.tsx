import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { isTemplateNode, type ContainerBlock, type TrackrNode } from "./api";
import type { ObsidianMode } from "./ObsidianEditor";
import { PageExportMenu, pageReports, pageRows } from "./PageExportMenu";
import { PAGE_VIEWS, VIEW_NAMES, viewIcon, type PageView } from "./pageView";

export interface PageViewPickerProps {
  view: PageView;
  /** Why a view can't be picked now, or null when it can. */
  blockedReason?: (view: PageView) => string | null;
  onPick: (view: PageView) => void;
}

/** The four views as menu rows; the current one is checked. */
export function PageViewPicker(props: PageViewPickerProps) {
  return (
    <div class="popover-list page-view-picker">
      <For each={PAGE_VIEWS}>
        {(v) => {
          const blocked = () => (v === props.view ? null : (props.blockedReason?.(v) ?? null));
          return (
            <button
              type="button"
              class={v === props.view ? "popover-item page-view-option active" : "popover-item page-view-option"}
              data-view={v}
              disabled={blocked() !== null}
              title={blocked() ?? `Show this page as ${VIEW_NAMES[v].toLowerCase()}`}
              onClick={() => {
                if (v !== props.view) props.onPick(v);
              }}
            >
              <span class="base-view-icon">{viewIcon(v)}</span>
              <span class="popover-item-label">{VIEW_NAMES[v]}</span>
              <Show when={v === props.view}>
                <span class="popover-check">✓</span>
              </Show>
            </button>
          );
        }}
      </For>
    </div>
  );
}

export interface PageMenuProps {
  /** The page as it reads now, drafts included. */
  page: () => TrackrNode;
  view: PageView;
  allNodes: TrackrNode[];
  allBlocks: ContainerBlock[];
  onRunReport?: (reportId: number) => void;
  /** Saves unsaved title and text before an item acts on the page. */
  onBeforeAction?: () => void;
  onChangeView?: (view: PageView) => void;
  viewBlockedReason?: (view: PageView) => string | null;
  onOpenNewTab?: () => void;
  onOpenSettings?: () => void;
  /** Automations and reports kept on the page, shown beside Page settings. */
  settingsCount?: number;
  onOpenGraph?: () => void;
  onOpenHistory?: () => void;
  onAttach?: () => void;
  attachBusy?: boolean;
  isPinned?: boolean;
  onTogglePin?: () => void;
  fullWidth?: boolean;
  onSetFullWidth?: (full: boolean) => void;
  editorMode?: ObsidianMode;
  onSetEditorMode?: (mode: ObsidianMode) => void;
  /** Layout pages only: whether blocks are locked in place. */
  layoutLocked?: boolean;
  onToggleLayoutLock?: () => void;
  /** Peeks only: the current peek shape and how to switch it. */
  peekMode?: "center" | "side";
  onTogglePeekMode?: () => void;
  onSaveAsTemplate?: () => void;
  onDelete?: () => void;
  /** Extra export formats only some pages have (a canvas file). */
  exportExtra?: (close: () => void) => JSX.Element;
}

/**
 * The ⋯ menu every page has, with the same items in the same order. Items
 * that don't apply to a page are left out.
 */
export function PageMenu(props: PageMenuProps) {
  const [open, setOpen] = createSignal(false);
  // The menu shows the Export menu in its place while this is on.
  const [exportOpen, setExportOpen] = createSignal(false);
  createEffect(open, (isOpen) => {
    if (!isOpen) setExportOpen(false);
  });
  const close = () => setOpen(false);
  const isTemplate = () => isTemplateNode(props.page());

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!open()) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (!t?.closest(".page-menu-anchor")) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !open()) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      setOpen(false);
      if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".page-menu-popover")) {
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

  // Runs an item: closes the menu and saves drafts first.
  const run = (fn?: () => void) => () => {
    close();
    props.onBeforeAction?.();
    fn?.();
  };

  const item = (cls: string, icon: JSX.Element, label: JSX.Element, onClick: () => void, meta?: JSX.Element) => (
    <button type="button" class={`popover-item ${cls}`} onClick={onClick}>
      <span class="base-view-icon">{icon}</span>
      <span class="popover-item-label">{label}</span>
      {meta}
    </button>
  );

  return (
    <div class="popover-anchor page-menu-anchor">
      <button
        type="button"
        class={open() ? "ghost-tool active page-menu-btn" : "ghost-tool page-menu-btn"}
        title="Page options: view, settings, graph, history, export"
        aria-haspopup="menu"
        aria-expanded={open() ? "true" : "false"}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open());
        }}
      >
        ⋯
      </button>
      <Show when={open()}>
        <div
          class="base-popover page-menu-popover"
          style="right: 0; top: calc(100% + 4px); min-width: 235px; max-height: 76vh; overflow-y: auto"
          onClick={(e) => e.stopPropagation()}
        >
          <Show when={exportOpen()}>
            <PageExportMenu
              page={props.page}
              rows={pageRows(props.page(), props.allNodes)}
              reports={pageReports(props.page(), props.allBlocks)}
              onRunReport={props.onRunReport}
              onClose={close}
              extra={props.exportExtra?.(close)}
            />
          </Show>
          <Show when={!exportOpen()}>
            <Show when={props.onChangeView && !isTemplate()}>
              <div class="popover-label">View</div>
              <PageViewPicker
                view={props.view}
                blockedReason={props.viewBlockedReason}
                onPick={(v) => run(() => props.onChangeView?.(v))()}
              />
              <div class="popover-sep" />
            </Show>

            <Show when={!isTemplate()}>
              <div class="popover-label">Page</div>
              <div class="popover-list">
                <Show when={props.onOpenNewTab}>
                  {item("page-menu-new-tab", "↗", "Open in new tab", run(() => props.onOpenNewTab?.()), <span class="popover-item-meta">⌘⇧↵</span>)}
                </Show>
                <Show when={props.onOpenSettings}>
                  {item(
                    "page-menu-settings",
                    "⚙",
                    "Page settings",
                    run(() => props.onOpenSettings?.()),
                    <span class="popover-item-meta">
                      {(props.settingsCount ?? 0) > 0 ? `${props.settingsCount} · Ctrl,` : "Ctrl,"}
                    </span>,
                  )}
                </Show>
                <Show when={props.onOpenGraph}>
                  {item("page-menu-graph", "◈", "Knowledge Graph", run(() => props.onOpenGraph?.()), <span class="popover-item-meta">⌘⇧G</span>)}
                </Show>
                <Show when={props.onOpenHistory}>
                  {item("page-menu-history", "◷", "Page History", run(() => props.onOpenHistory?.()))}
                </Show>
                <Show when={props.onAttach}>
                  {item("page-menu-attach", "+", <>{props.attachBusy ? "Uploading…" : "Attach image or file"}</>, run(() => props.onAttach?.()))}
                </Show>
                <Show when={props.onTogglePin}>
                  {item(
                    "page-menu-pin",
                    <>{props.isPinned ? "★" : "☆"}</>,
                    <>{props.isPinned ? "Unpin from Favorites" : "Pin to Favorites"}</>,
                    () => props.onTogglePin?.(),
                  )}
                </Show>
              </div>
            </Show>

            <Show when={props.onSetFullWidth || props.onSetEditorMode || props.onToggleLayoutLock || props.onTogglePeekMode}>
              <div class="popover-sep" />
              <div class="popover-label">Display</div>
              <div class="popover-list">
                <Show when={props.onSetFullWidth}>
                  <div class="popover-mode-row">
                    <span class="popover-mode-label">Width</span>
                    <div class="doc-mode-pills">
                      <button
                        type="button"
                        class={!props.fullWidth ? "ghost-pill active" : "ghost-pill"}
                        title="Standard centered width (Shift+W)"
                        onClick={() => {
                          if (props.fullWidth) props.onSetFullWidth?.(false);
                        }}
                      >
                        Standard
                      </button>
                      <button
                        type="button"
                        class={props.fullWidth ? "ghost-pill active" : "ghost-pill"}
                        title="Full width layout (Shift+W)"
                        onClick={() => {
                          if (!props.fullWidth) props.onSetFullWidth?.(true);
                        }}
                      >
                        Full
                      </button>
                    </div>
                  </div>
                </Show>
                <Show when={props.onSetEditorMode}>
                  <div class="popover-mode-row">
                    <span class="popover-mode-label">Editor</span>
                    <div class="doc-mode-pills">
                      <button
                        type="button"
                        class={props.editorMode === "live" ? "ghost-pill active" : "ghost-pill"}
                        onClick={() => props.onSetEditorMode?.("live")}
                      >
                        Live
                      </button>
                      <button
                        type="button"
                        class={props.editorMode === "source" ? "ghost-pill active" : "ghost-pill"}
                        onClick={() => props.onSetEditorMode?.("source")}
                      >
                        Source
                      </button>
                      <button
                        type="button"
                        class={props.editorMode === "preview" ? "ghost-pill active" : "ghost-pill"}
                        title="Reading view (⌘E)"
                        onClick={() => props.onSetEditorMode?.("preview")}
                      >
                        Read
                      </button>
                    </div>
                  </div>
                </Show>
                <Show when={props.onToggleLayoutLock}>
                  {item(
                    "page-menu-lock",
                    "⊞",
                    "Lock layout",
                    run(() => props.onToggleLayoutLock?.()),
                    <Show when={props.layoutLocked}>
                      <span class="popover-check">✓</span>
                    </Show>,
                  )}
                </Show>
                <Show when={props.onTogglePeekMode}>
                  {item(
                    "page-menu-peek-mode",
                    <>{props.peekMode === "center" ? "◧" : "◫"}</>,
                    <>{props.peekMode === "center" ? "Switch to Side peek" : "Switch to Center card"}</>,
                    run(() => props.onTogglePeekMode?.()),
                  )}
                </Show>
              </div>
            </Show>

            <Show when={!isTemplate()}>
              <div class="popover-sep" />
              <div class="popover-list">
                {item("page-export-open", "⤓", "Export…", () => {
                  props.onBeforeAction?.();
                  setExportOpen(true);
                })}
                <Show when={props.onSaveAsTemplate}>
                  {item("page-menu-template", "✦", "Save as template", run(() => props.onSaveAsTemplate?.()))}
                </Show>
              </div>
            </Show>

            <Show when={props.onDelete}>
              <div class="popover-sep" />
              <div class="popover-list">
                {item("page-menu-delete danger-text", "×", <>{isTemplate() ? "Delete template" : "Delete page"}</>, run(() => props.onDelete?.()))}
              </div>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
}
