import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { isTemplateNode, type PageBlock, type TrackrNode } from "./api";
import { MobileSheetPortal } from "./MobileSheetPortal";
import type { EditorMode } from "./MarkdownEditor";
import { PageExportMenu, pageReports, pageRows } from "./PageExportMenu";
import { PAGE_VIEWS, VIEW_NAMES, viewIcon, type PageView } from "./pageView";
import { canEdit } from "./app/access";
import { activePageTimer, startPageTimer } from "./app/timeTracker";
import { writeClipboardText } from "./clipboardText";
import { IconSettings } from "./Icons";
import {
  FOCUS_MODE_CHANGE_EVENT,
  loadFocusModeEnabled,
  loadShowPageFooterLinks,
  PAGE_FOOTER_LINKS_CHANGE_EVENT,
  saveFocusModeEnabled,
  saveShowPageFooterLinks,
} from "./workspacePrefs";

export interface PageShareActions {
  getShare: () => Promise<{ shared: boolean; url?: string }>;
  createShare: () => Promise<{ shared: boolean; url?: string }>;
  revokeShare: () => Promise<void>;
  openStudio?: () => void;
  onToast?: (msg: string) => void;
}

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
  allBlocks: PageBlock[];
  onRunReport?: (reportId: number) => void;
  /** Saves unsaved title and text before an item acts on the page. */
  onBeforeAction?: () => void;
  onChangeView?: (view: PageView) => void;
  viewBlockedReason?: (view: PageView) => string | null;
  onOpenNewTab?: () => void;
  onRevealInSidebar?: () => void;
  onOpenSettings?: () => void;
  /** Automations and reports kept on the page, shown beside Page settings. */
  settingsCount?: number;
  onOpenGraph?: () => void;
  onOpenHistory?: () => void;
  onAttach?: () => void;
  attachBusy?: boolean;
  onOpenCoverPicker?: () => void;
  hasCover?: boolean;
  onOpenIconPicker?: () => void;
  hasIcon?: boolean;
  onAddDescription?: () => void;
  hasDescription?: boolean;
  onOpenModelPicker?: () => void;
  hasModels?: boolean;
  onMoveToCollection?: () => void;
  collectionBadgeLabel?: string;
  onToggleOutline?: () => void;
  outlineOpen?: boolean;
  isPinned?: boolean;
  onTogglePin?: () => void;
  fullWidth?: boolean;
  onSetFullWidth?: (full: boolean) => void;
  hideTitle?: boolean;
  onSetHideTitle?: (hide: boolean) => void;
  pageFont?: "sans" | "serif" | "mono";
  onSetPageFont?: (font: "sans" | "serif" | "mono") => void;
  smallText?: boolean;
  onSetSmallText?: (small: boolean) => void;
  pageLocked?: boolean;
  onToggleLock?: () => void;
  editorMode?: EditorMode;
  onSetEditorMode?: (mode: EditorMode) => void;
  /** Peeks only: the current peek shape and how to switch it. */
  peekMode?: "center" | "side";
  onTogglePeekMode?: () => void;
  onSaveAsTemplate?: () => void;
  onUseTemplate?: () => void;
  isDefaultTemplate?: boolean;
  onToggleDefaultTemplate?: () => void;
  shareActions?: PageShareActions;
  onDelete?: () => void;
  /** Extra export formats only some pages have (a canvas file). */
  exportExtra?: (close: () => void) => JSX.Element;
  /** Controls already visible in the adjacent PageHeader bar; omitted from PageMenu to avoid duplication. */
  headerControls?: {
    view?: boolean;
    pin?: boolean;
    model?: boolean;
    unlock?: boolean;
    peekMode?: boolean;
  };
}

/**
 * The ⋯ menu every page has, with the same items in the same order. Items
 * that don't apply to a page are left out.
 */
export function PageMenu(props: PageMenuProps) {
  const [open, setOpen] = createSignal(false);
  // The menu shows the Export or Share submenu in its place while active.
  const [exportOpen, setExportOpen] = createSignal(false);
  const [shareOpen, setShareOpen] = createSignal(false);
  const [styleOpen, setStyleOpen] = createSignal(false);
  const [shareLoading, setShareLoading] = createSignal(false);
  const [shareUrl, setShareUrl] = createSignal<string | null>(null);
  const [shareCopied, setShareCopied] = createSignal(false);
  const [focusMode, setFocusMode] = createSignal(loadFocusModeEnabled());
  const [footerLinks, setFooterLinks] = createSignal(loadShowPageFooterLinks());
  onSettled(() => {
    const onFocusEv = (ev: Event) => setFocusMode(Boolean((ev as CustomEvent<boolean>).detail));
    const onFooterEv = (ev: Event) => setFooterLinks(Boolean((ev as CustomEvent<boolean>).detail));
    window.addEventListener(FOCUS_MODE_CHANGE_EVENT, onFocusEv);
    window.addEventListener(PAGE_FOOTER_LINKS_CHANGE_EVENT, onFooterEv);
    return () => {
      window.removeEventListener(FOCUS_MODE_CHANGE_EVENT, onFocusEv);
      window.removeEventListener(PAGE_FOOTER_LINKS_CHANGE_EVENT, onFooterEv);
    };
  });
  createEffect(open, (isOpen) => {
    if (!isOpen) {
      setExportOpen(false);
      setShareOpen(false);
      setStyleOpen(false);
      setShareCopied(false);
    }
  });

  async function openShareMenu() {
    if (!props.shareActions) return;
    props.onBeforeAction?.();
    setShareOpen(true);
    setShareLoading(true);
    try {
      const res = await props.shareActions.getShare();
      setShareUrl(res.shared && res.url ? res.url : null);
    } catch {
      setShareUrl(null);
    } finally {
      setShareLoading(false);
    }
  }

  async function handleCreateShare() {
    if (!props.shareActions) return;
    setShareLoading(true);
    try {
      const res = await props.shareActions.createShare();
      const url = res.shared && res.url ? res.url : null;
      setShareUrl(url);
      if (url) {
        await writeClipboardText(url);
        setShareCopied(true);
        props.shareActions.onToast?.("Public read-only link copied");
      }
    } catch (e) {
      props.shareActions.onToast?.(
        `Could not create share link: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setShareLoading(false);
    }
  }

  async function handleRevokeShare() {
    if (!props.shareActions) return;
    setShareLoading(true);
    try {
      await props.shareActions.revokeShare();
      setShareUrl(null);
      setShareCopied(false);
      props.shareActions.onToast?.("Public share link revoked");
    } catch (e) {
      props.shareActions.onToast?.(
        `Could not revoke share link: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setShareLoading(false);
    }
  }
  const close = () => setOpen(false);
  const isTemplate = () => isTemplateNode(props.page());

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!open()) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (!t?.closest(".page-menu-anchor, .collection-toolbar-portal")) setOpen(false);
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
        aria-label="Page options"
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
        <MobileSheetPortal onClose={close}>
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
          <Show when={shareOpen() && props.shareActions}>
            <div style="padding: 8px 10px; display: flex; flex-direction: column; gap: 8px">
              <div class="row" style="justify-content: space-between; align-items: center">
                <button
                  type="button"
                  class="ghost-tool"
                  style="font-size: 12px; padding: 2px 6px"
                  onClick={() => setShareOpen(false)}
                >
                  ← Back
                </button>
                <span class="popover-label" style="margin: 0; padding: 0">Share link</span>
              </div>
              <Show
                when={!shareLoading()}
                fallback={<div class="muted" style="font-size: 12px; padding: 6px 2px">Loading…</div>}
              >
                <Show
                  when={shareUrl()}
                  fallback={
                    <>
                      <div class="muted" style="font-size: 12px; line-height: 1.4">
                        Anyone with the link can view a read-only copy of this page without signing in.
                      </div>
                      <button
                        type="button"
                        class="btn primary compact"
                        onClick={() => void handleCreateShare()}
                      >
                        Create &amp; copy link
                      </button>
                    </>
                  }
                >
                  {(url) => (
                    <>
                      <input
                        class="input compact"
                        readonly
                        value={url()}
                        onClick={(e) => e.currentTarget.select()}
                      />
                      <div class="row" style="gap: 6px">
                        <button
                          type="button"
                          class="btn primary compact"
                          style="flex: 1"
                          onClick={() => {
                            void writeClipboardText(url()).then((ok) => {
                              if (!ok) return;
                              setShareCopied(true);
                              props.shareActions?.onToast?.("Share link copied");
                            });
                          }}
                        >
                          {shareCopied() ? "✓ Copied" : "Copy link"}
                        </button>
                        <a
                          class="btn compact"
                          href={url()}
                          target="_blank"
                          rel="noreferrer"
                          style="text-decoration: none"
                        >
                          Open ↗
                        </a>
                      </div>
                      <button
                        type="button"
                        class="btn compact danger-text"
                        onClick={() => void handleRevokeShare()}
                      >
                        Revoke link
                      </button>
                    </>
                  )}
                </Show>
              </Show>
            </div>
          </Show>
          <Show when={!exportOpen() && !shareOpen()}>
            <Show when={props.onChangeView && canEdit() && !props.headerControls?.view}>
              <div class="popover-label">View</div>
              <PageViewPicker
                view={props.view}
                blockedReason={props.viewBlockedReason}
                onPick={(v) => run(() => props.onChangeView?.(v))()}
              />
              <div class="popover-sep" />
            </Show>

            <div class="popover-label">Page</div>
            <div class="popover-list">
                <Show when={props.onOpenNewTab}>
                  {item("page-menu-new-tab", "↗", "Open in new tab", run(() => props.onOpenNewTab?.()), <span class="popover-item-meta">⌘⇧↵</span>)}
                </Show>
                <Show when={props.onRevealInSidebar}>
                  {item("page-menu-reveal", "◎", "Reveal in sidebar", run(() => props.onRevealInSidebar?.()))}
                </Show>
                <Show when={props.onMoveToCollection && canEdit()}>
                  {item(
                    "page-menu-move",
                    isTemplate() ? "⇄" : "⊞",
                    <>
                      {isTemplate()
                        ? "Move out of Templates…"
                        : props.collectionBadgeLabel
                          ? `Collection: ${props.collectionBadgeLabel}`
                          : "Move page…"}
                    </>,
                    run(() => props.onMoveToCollection?.()),
                  )}
                </Show>
                <Show when={props.onOpenHistory}>
                  {item("page-menu-history", "◷", "Page History", run(() => props.onOpenHistory?.()))}
                </Show>
                <Show when={canEdit() && activePageTimer()?.nodeId !== props.page().id}>
                  {item(
                    "page-menu-timer",
                    "◷",
                    <>{activePageTimer() ? "Switch focus timer here" : "Start focus timer"}</>,
                    run(() => startPageTimer(props.page())),
                  )}
                </Show>
                <Show when={props.onToggleOutline}>
                  {item(
                    "page-menu-outline",
                    "≡",
                    <>{props.outlineOpen ? "Hide outline" : "Show outline"}</>,
                    run(() => props.onToggleOutline?.()),
                  )}
                </Show>
                <Show when={props.onAttach && canEdit()}>
                  {item("page-menu-attach", "+", <>{props.attachBusy ? "Uploading…" : "Attach image or file"}</>, run(() => props.onAttach?.()))}
                </Show>
                <Show when={props.onOpenGraph}>
                  {item("page-menu-graph", "◈", "Knowledge Graph", run(() => props.onOpenGraph?.()), <span class="popover-item-meta">⌘⇧G</span>)}
                </Show>
                <Show when={props.onOpenSettings}>
                  {item(
                    "page-menu-settings",
                    <IconSettings size={13} />,
                    "Page settings",
                    run(() => props.onOpenSettings?.()),
                    <Show when={(props.settingsCount ?? 0) > 0}>
                      <span class="popover-item-meta">{props.settingsCount}</span>
                    </Show>,
                  )}
                </Show>
                <Show when={props.onOpenModelPicker && canEdit() && !props.headerControls?.model}>
                  {item(
                    "page-menu-model",
                    "❖",
                    <>{props.hasModels ? "Manage models…" : "Attach model…"}</>,
                    run(() => props.onOpenModelPicker?.()),
                    <span class="popover-item-meta">M</span>,
                  )}
                </Show>
                <Show when={props.onTogglePin && canEdit() && !props.headerControls?.pin}>
                  {item(
                    "page-menu-pin",
                    <>{props.isPinned ? "★" : "☆"}</>,
                    <>{props.isPinned ? "Unpin from Favorites" : "Pin to Favorites"}</>,
                    () => props.onTogglePin?.(),
                  )}
                </Show>
            </div>

            <Show
              when={
                props.onSetFullWidth ||
                props.onSetHideTitle ||
                props.onSetPageFont ||
                props.onSetSmallText ||
                props.onSetEditorMode ||
                (props.onTogglePeekMode && !props.headerControls?.peekMode) ||
                (props.onOpenIconPicker && canEdit()) ||
                (props.onOpenCoverPicker && canEdit()) ||
                (props.onAddDescription && !props.hasDescription && canEdit()) ||
                (props.onToggleLock && canEdit() && !(props.pageLocked && props.headerControls?.unlock))
              }
            >
              <div class="popover-sep" />
              <div class="popover-list">
                <button
                  type="button"
                  class={styleOpen() ? "popover-item page-menu-style-toggle active" : "popover-item page-menu-style-toggle"}
                  aria-expanded={styleOpen() ? "true" : "false"}
                  onClick={() => setStyleOpen(!styleOpen())}
                >
                  <span class="base-view-icon">Aa</span>
                  <span class="popover-item-label">Style &amp; Editor</span>
                  <span class="popover-item-meta">
                    {[
                      props.fullWidth ? "Full" : null,
                      props.pageFont && props.pageFont !== "sans"
                        ? props.pageFont === "serif"
                          ? "Serif"
                          : "Mono"
                        : null,
                      props.editorMode && props.editorMode !== "live"
                        ? props.editorMode === "source"
                          ? "Source"
                          : "Read"
                        : null,
                      props.pageLocked ? "Locked" : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || (styleOpen() ? "▾" : "▸")}
                  </span>
                </button>
              </div>
              <Show when={styleOpen()}>
                <div class="popover-list page-menu-style-panel">
                  <Show when={props.onOpenIconPicker && canEdit()}>
                    {item(
                      "page-menu-icon",
                      "☺",
                      <>{props.hasIcon ? "Change icon" : "Add icon"}</>,
                      run(() => props.onOpenIconPicker?.()),
                    )}
                  </Show>
                  <Show when={props.onOpenCoverPicker && canEdit()}>
                    {item(
                      "page-menu-cover",
                      "▧",
                      <>{props.hasCover ? "Change cover" : "Add cover"}</>,
                      run(() => props.onOpenCoverPicker?.()),
                    )}
                  </Show>
                  <Show when={props.onAddDescription && !props.hasDescription && canEdit()}>
                    {item(
                      "page-menu-desc",
                      "¶",
                      "Add description",
                      run(() => props.onAddDescription?.()),
                    )}
                  </Show>
                  <Show when={props.onToggleLock && canEdit() && !(props.pageLocked && props.headerControls?.unlock)}>
                    {item(
                      props.pageLocked ? "page-menu-lock active" : "page-menu-lock",
                      <>{props.pageLocked ? "🔓" : "🔒"}</>,
                      <>{props.pageLocked ? "Unlock page" : "Lock page"}</>,
                      () => props.onToggleLock?.(),
                    )}
                  </Show>
                  <Show when={props.onSetFullWidth}>
                    <div class="popover-mode-row">
                      <span class="popover-mode-label">Width</span>
                      <div class="doc-mode-pills">
                        <button
                          type="button"
                          class={!props.fullWidth ? "ghost-pill active" : "ghost-pill"}
                          title="Standard width (Shift+W)"
                          onClick={() => {
                            if (props.fullWidth) props.onSetFullWidth?.(false);
                          }}
                        >
                          Standard
                        </button>
                        <button
                          type="button"
                          class={props.fullWidth ? "ghost-pill active" : "ghost-pill"}
                          title="Full width (Shift+W)"
                          onClick={() => {
                            if (!props.fullWidth) props.onSetFullWidth?.(true);
                          }}
                        >
                          Full
                        </button>
                      </div>
                    </div>
                  </Show>
                  <Show when={props.onSetHideTitle}>
                    <div class="popover-mode-row">
                      <span class="popover-mode-label">Title</span>
                      <div class="doc-mode-pills">
                        <button
                          type="button"
                          class={!props.hideTitle ? "ghost-pill active" : "ghost-pill"}
                          title="Show page title"
                          onClick={() => {
                            if (props.hideTitle) props.onSetHideTitle?.(false);
                          }}
                        >
                          Show
                        </button>
                        <button
                          type="button"
                          class={props.hideTitle ? "ghost-pill active" : "ghost-pill"}
                          title="Hide page title"
                          onClick={() => {
                            if (!props.hideTitle) props.onSetHideTitle?.(true);
                          }}
                        >
                          Hide
                        </button>
                      </div>
                    </div>
                  </Show>
                  <Show when={props.onSetPageFont}>
                    <div class="popover-mode-row">
                      <span class="popover-mode-label">Font</span>
                      <div class="doc-mode-pills">
                        <button
                          type="button"
                          class={(props.pageFont ?? "sans") === "sans" ? "ghost-pill active" : "ghost-pill"}
                          onClick={() => props.onSetPageFont?.("sans")}
                        >
                          Sans
                        </button>
                        <button
                          type="button"
                          class={props.pageFont === "serif" ? "ghost-pill active" : "ghost-pill"}
                          style="font-family: Georgia, serif"
                          onClick={() => props.onSetPageFont?.("serif")}
                        >
                          Serif
                        </button>
                        <button
                          type="button"
                          class={props.pageFont === "mono" ? "ghost-pill active" : "ghost-pill"}
                          style="font-family: var(--font-mono)"
                          onClick={() => props.onSetPageFont?.("mono")}
                        >
                          Mono
                        </button>
                      </div>
                    </div>
                  </Show>
                  <Show when={props.onSetSmallText}>
                    <div class="popover-mode-row">
                      <span class="popover-mode-label">Text size</span>
                      <div class="doc-mode-pills">
                        <button
                          type="button"
                          class={!props.smallText ? "ghost-pill active" : "ghost-pill"}
                          onClick={() => props.onSetSmallText?.(false)}
                        >
                          Default
                        </button>
                        <button
                          type="button"
                          class={props.smallText ? "ghost-pill active" : "ghost-pill"}
                          onClick={() => props.onSetSmallText?.(true)}
                        >
                          Small
                        </button>
                      </div>
                    </div>
                  </Show>
                  <Show when={props.onSetEditorMode}>
                    <div class="popover-mode-row">
                      <span class="popover-mode-label">Focus</span>
                      <div class="doc-mode-pills">
                        <button
                          type="button"
                          class={!focusMode() ? "ghost-pill active" : "ghost-pill"}
                          title="Normal brightness"
                          onClick={() => saveFocusModeEnabled(false)}
                        >
                          Off
                        </button>
                        <button
                          type="button"
                          class={focusMode() ? "ghost-pill active" : "ghost-pill"}
                          title="Spotlight active paragraph while writing"
                          onClick={() => saveFocusModeEnabled(true)}
                        >
                          Spotlight
                        </button>
                      </div>
                    </div>
                  </Show>
                  <div class="popover-mode-row">
                    <span class="popover-mode-label">Footer links</span>
                    <div class="doc-mode-pills">
                      <button
                        type="button"
                        class={!footerLinks() ? "ghost-pill active" : "ghost-pill"}
                        title="Keep Backlinks & Linked Relations in the Right Sidebar for cleaner, faster pages"
                        onClick={() => saveShowPageFooterLinks(false)}
                      >
                        Sidebar
                      </button>
                      <button
                        type="button"
                        class={footerLinks() ? "ghost-pill active" : "ghost-pill"}
                        title="Also show Backlinks, Outgoing Links, Relations & Comments below pages"
                        onClick={() => saveShowPageFooterLinks(true)}
                      >
                        In page
                      </button>
                    </div>
                  </div>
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
                  <Show when={props.onTogglePeekMode && !props.headerControls?.peekMode}>
                    {item(
                      "page-menu-peek-mode",
                      <>{props.peekMode === "center" ? "◧" : "◫"}</>,
                      <>{props.peekMode === "center" ? "Switch to Side peek" : "Switch to Center card"}</>,
                      run(() => props.onTogglePeekMode?.()),
                    )}
                  </Show>
                </div>
              </Show>
            </Show>

            <div class="popover-sep" />
            <div class="popover-list">
              <Show when={props.shareActions && !isTemplate() && canEdit()}>
                {item("page-share-open", "↗", "Publish & Share…", () => {
                  if (props.shareActions?.openStudio) {
                    props.onBeforeAction?.();
                    setOpen(false);
                    props.shareActions.openStudio();
                  } else {
                    void openShareMenu();
                  }
                })}
              </Show>
              {item("page-export-open", "⤓", "Export…", () => {
                props.onBeforeAction?.();
                setExportOpen(true);
              })}
              <Show when={props.onSaveAsTemplate && !isTemplate() && canEdit()}>
                {item("page-menu-template", "✦", "Save as template", run(() => props.onSaveAsTemplate?.()))}
              </Show>
              <Show when={props.onUseTemplate && isTemplate() && canEdit()}>
                {item("page-menu-use-template", "✦", "Use template", run(() => props.onUseTemplate?.()))}
              </Show>
              <Show when={props.onToggleDefaultTemplate && isTemplate() && canEdit()}>
                {item(
                  "page-menu-default-template",
                  props.isDefaultTemplate ? "★" : "☆",
                  <>{props.isDefaultTemplate ? "Remove default template" : "Set as default template"}</>,
                  run(() => props.onToggleDefaultTemplate?.()),
                )}
              </Show>
            </div>

            <Show when={props.onDelete && canEdit()}>
              <div class="popover-sep" />
              <div class="popover-list">
                {item("page-menu-delete danger-text", "×", <>{isTemplate() ? "Delete template" : "Delete page"}</>, run(() => props.onDelete?.()))}
              </div>
            </Show>
          </Show>
          </div>
        </MobileSheetPortal>
      </Show>
    </div>
  );
}
