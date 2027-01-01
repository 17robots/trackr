import { createEffect, createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import { Portal, type JSX } from "@solidjs/web";
import { computeAnchoredPopoverStyle } from "./anchoredPopover";
import { MobileSheetPortal } from "./MobileSheetPortal";
import type { Attachment, Model, PresenceViewer, PropValue, TrackrNode } from "./api";
import { PageViewPicker } from "./PageMenu";
import { canEdit } from "./app/access";
import {
  activePageTimer,
  computeLoggedHoursPatch,
  currentTimerNow,
  discardPageTimer,
  elapsedTimerMs,
  formatTimerClock,
  pausePageTimer,
  resumePageTimer,
} from "./app/timeTracker";
import { COVER_GRADIENTS, resolveCoverValue } from "./pageCovers";
import { VIEW_NAMES, viewIcon, type PageView } from "./pageView";
import { QUICK_MODEL_PRESETS } from "./app/modelGraduation";
import { IconChevronsUpDown } from "./Icons";

/** The icons the icon picker offers. */
export const CURATED_ICONS = ["▣", "⊞", "¶", "◈", "◇", "◉", "◎", "✦", "★", "❖", "◷", "⇄", "↗", "≡", "▤", "◫", "✓", "ƒ", "Σ", "#"];

export const ICON_CATEGORIES: ReadonlyArray<{ id: string; label: string; icons: readonly string[] }> = [
  { id: "symbols", label: "Symbols", icons: CURATED_ICONS },
  {
    id: "work",
    label: "Work",
    icons: ["📋", "📝", "📊", "📈", "🎯", "🚀", "💡", "⚡", "🔥", "✅", "📌", "🗂️", "📁", "📅", "⏰", "🛠️", "⚙️", "🔍", "🧪", "🏁"],
  },
  {
    id: "objects",
    label: "Objects",
    icons: ["📚", "📖", "💻", "🖥️", "📱", "🎧", "🎨", "🎬", "🎵", "📷", "🔑", "🔒", "💎", "🎁", "💰", "💳", "🏠", "🏢", "✈️", "🚗"],
  },
  {
    id: "nature",
    label: "Nature",
    icons: ["🌱", "🌿", "🌳", "🌻", "🌸", "🌊", "⛰️", "☀️", "🌙", "⭐", "🌈", "❄️", "🍀", "🪴", "🦋", "🐝", "🦊", "🦉", "🐱", "🐶"],
  },
  {
    id: "people",
    label: "Mood",
    icons: ["😀", "😎", "🤓", "🥳", "🤔", "🙌", "👏", "🤝", "💪", "🧠", "❤️", "💜", "💙", "💚", "🧡", "✨", "🎉", "🏆", "🥇", "🧭"],
  },
];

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
  onDescriptionEnter?: () => void;
  onDescriptionArrowDown?: () => void;
  /** Keyboard highlight on the title row. */
  titleFocused?: boolean;
  /** data-item-slot of the title row, for pages that number title, properties and text. */
  titleSlot?: number;
  onTitleRowClick?: () => void;
  /** Shown after the title (a canvas's card and link count). */
  titleExtra?: JSX.Element;

  onUpdateProp: (node: TrackrNode, key: string, value: PropValue) => void;
  /** Optional blob base URL + image upload handler for page cover banners. */
  blobBaseUrl?: string;
  onUploadCover?: (file: File) => Promise<Attachment | null>;
  /** Bumped from the PageMenu to open the cover picker popover. */
  coverPickerTick?: number;
  /** Bumped from the PageMenu to open the icon picker popover. */
  iconPickerTick?: number;
  /** Bumped from the PageMenu to focus the page description input. */
  descEditTick?: number;

  /** Models: tags with edit and detach, and "+ Model" to attach one. */
  availableModels?: Model[];
  onEditModel?: (modelName: string) => void;
  onNewModel?: () => void;
  onCreatePresetModel?: (presetId: string, node: TrackrNode) => Promise<void> | void;
  onUpdateModels?: (node: TrackrNode, nextModels: string[]) => void;
  onModelAttached?: () => void;
  /** Bumped to open or close the model picker (m). */
  modelPickerTick?: number;

  /** View picker; left out where the view can't change (templates). */
  onChangeView?: (view: PageView) => void;
  viewBlockedReason?: (view: PageView) => string | null;

  isPinned?: boolean;
  onTogglePin?: () => void;
  locked?: boolean;
  onUnlock?: () => void;

  /** Left of the bar after the back link: sibling steps, collection badge. */
  barLeft?: JSX.Element;
  /** Right of the bar before the view picker: tools only one view has. */
  barRight?: JSX.Element;
  /** Other live viewers currently on this page. */
  viewers?: PresenceViewer[];
  /** The page's ⋯ menu. */
  menu: JSX.Element;
  /** Hide the hero title/icon/description row while keeping the top action bar. */
  hideTitle?: boolean;

  /** Peeks keep their own controls: open in full, side or center, and close. */
  isPeek?: boolean;
  onExpandPeek?: () => void;
  peekMode?: "center" | "side";
  onTogglePeekMode?: () => void;
  onClosePeek?: () => void;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  onToast?: (msg: string, canUndo?: boolean, durationMs?: number) => void;
}

/**
 * The header every page has, whatever its view: back to the parent page,
 * models, view picker, pin and ⋯ menu on the bar; icon, title and
 * description below it.
 */
export function PageHeader(props: PageHeaderProps) {
  const [iconPickerOpen, setIconPickerOpen] = createSignal(false);
  const [iconCategory, setIconCategory] = createSignal("symbols");
  const [customIconDraft, setCustomIconDraft] = createSignal("");
  const [modelPickerOpen, setModelPickerOpen] = createSignal(false);
  const [viewPickerOpen, setViewPickerOpen] = createSignal(false);
  const [coverPickerOpen, setCoverPickerOpen] = createSignal(false);
  const [coverUrlDraft, setCoverUrlDraft] = createSignal("");
  const [coverUploading, setCoverUploading] = createSignal(false);
  const [descDraft, setDescDraft] = createSignal<string | null>(null);
  const [confirmDiscardTimer, setConfirmDiscardTimer] = createSignal(false);
  let coverFileInput: HTMLInputElement | undefined;
  let descInputEl: HTMLInputElement | undefined;

  function watchTick(getTick: () => number | undefined, onTick: () => void) {
    let last = getTick() ?? 0;
    createEffect(
      () => getTick() ?? 0,
      (tick) => {
        if (tick === last) return;
        last = tick;
        onTick();
      },
    );
  }

  watchTick(() => props.modelPickerTick, () => setModelPickerOpen(!modelPickerOpen()));
  watchTick(() => props.coverPickerTick, () => {
    setCoverUrlDraft(typeof props.node.props.cover === "string" && !props.node.props.cover.startsWith("gradient:") ? props.node.props.cover : "");
    setCoverPickerOpen(true);
  });
  watchTick(() => props.iconPickerTick, () => {
    setCustomIconDraft("");
    setIconPickerOpen(true);
  });
  watchTick(() => props.descEditTick, () => {
    setDescDraft(description());
    queueMicrotask(() => descInputEl?.focus());
  });

  let lastNodeId = props.node.id;
  createEffect(
    () => props.node.id,
    (id) => {
      if (id === lastNodeId) return;
      lastNodeId = id;
      setIconPickerOpen(false);
      setModelPickerOpen(false);
      setViewPickerOpen(false);
      setCoverPickerOpen(false);
      setDescDraft(null);
    },
  );

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (iconPickerOpen() && !t?.closest(".page-icon-anchor, .collection-toolbar-portal")) setIconPickerOpen(false);
      if (modelPickerOpen() && !t?.closest(".model-picker-anchor, .collection-toolbar-portal")) setModelPickerOpen(false);
      if (viewPickerOpen() && !t?.closest(".page-view-anchor, .page-view-popover")) {
        setViewPickerOpen(false);
      }
      if (coverPickerOpen() && !t?.closest(".page-cover-anchor, .collection-toolbar-portal")) setCoverPickerOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (!iconPickerOpen() && !modelPickerOpen() && !viewPickerOpen() && !coverPickerOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      setIconPickerOpen(false);
      setModelPickerOpen(false);
      setViewPickerOpen(false);
      setCoverPickerOpen(false);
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
  const resolvedCover = () => resolveCoverValue(props.node.props.cover, props.blobBaseUrl);

  async function handleCoverFileChange(file: File | null) {
    if (!file || !props.onUploadCover) return;
    setCoverUploading(true);
    try {
      const att = await props.onUploadCover(file);
      if (att?.url) {
        props.onUpdateProp(props.node, "cover", att.url);
        setCoverPickerOpen(false);
      }
    } finally {
      setCoverUploading(false);
    }
  }

  const isQuietPlainPage = () =>
    props.view === "text" &&
    !props.isPeek &&
    props.node.models.length === 0 &&
    !icon() &&
    !resolvedCover();

  return (
    <header
      class={[
        "page-header",
        props.isPeek ? "in-peek" : isQuietPlainPage() ? "is-quiet" : "",
        props.hideTitle ? "title-hidden" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-view={props.view}
    >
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
          <Show when={props.locked}>
            <button
              type="button"
              class="ghost-tool page-locked-pill"
              title="Page is locked to prevent accidental edits — click to unlock"
              onClick={() => props.onUnlock?.()}
            >
              🔒 Locked
            </button>
          </Show>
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
          <Show when={props.onUpdateModels}>
            <div class="popover-anchor model-picker-anchor">
              <Show when={props.node.models.length > 0}>
                <button
                  type="button"
                  class="ghost-tool"
                  style="font-size: 12px"
                  title="Attach or create a Model (M)"
                  onClick={() => setModelPickerOpen(!modelPickerOpen())}
                >
                  + Model
                </button>
              </Show>
              <Show when={modelPickerOpen()}>
                <MobileSheetPortal onClose={() => setModelPickerOpen(false)}>
                  <div class="base-popover" style="left: 0; top: calc(100% + 4px); min-width: 240px; max-width: 290px">
                    <div class="popover-label">Attach Model</div>
                    <div class="muted" style="font-size: 11px; padding: 0 6px 4px; line-height: 1.4">
                      Live fields shared across pages — edit once, updates everywhere.
                    </div>
                    <Show when={(props.availableModels?.length ?? 0) > 0}>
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
                    </Show>
                    <Show when={props.onCreatePresetModel && (props.availableModels?.length ?? 0) === 0}>
                      <div class="popover-divider" />
                      <div class="popover-label">Quick-start a Model</div>
                      <div class="popover-list">
                        <For each={QUICK_MODEL_PRESETS}>
                          {(preset) => (
                            <button
                              type="button"
                              class="popover-item"
                              onClick={() => {
                                setModelPickerOpen(false);
                                void props.onCreatePresetModel?.(preset.id, props.node);
                                props.onModelAttached?.();
                              }}
                            >
                              <span class="base-view-icon">{preset.icon}</span>
                              <span class="popover-item-label">{preset.label}</span>
                              <span class="popover-item-meta">preset</span>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                    <Show when={props.onNewModel}>
                      <div class="popover-divider" />
                      <button
                        type="button"
                        class="popover-item add-view-btn"
                        onClick={() => {
                          setModelPickerOpen(false);
                          props.onNewModel?.();
                        }}
                      >
                        <span>+</span>
                        <span>Create new Model…</span>
                      </button>
                    </Show>
                  </div>
                </MobileSheetPortal>
              </Show>
            </div>
          </Show>
        </div>

        <div class="page-header-bar-right">
          <Show when={(props.viewers?.length ?? 0) > 0}>
            <div
              class="presence-stack"
              title={`Also viewing: ${(props.viewers ?? []).map((v) => v.name).join(", ")}`}
              aria-label={`Also viewing: ${(props.viewers ?? []).map((v) => v.name).join(", ")}`}
            >
              <For each={(props.viewers ?? []).slice(0, 4)}>
                {(v) => {
                  const initials = (v.name || "V")
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((s) => s[0]?.toUpperCase() ?? "")
                    .join("");
                  return <span class="presence-avatar">{initials || "V"}</span>;
                }}
              </For>
              <Show when={(props.viewers?.length ?? 0) > 4}>
                <span class="presence-avatar is-more">+{(props.viewers?.length ?? 0) - 4}</span>
              </Show>
            </div>
          </Show>
          {props.barRight}
          <Show when={!props.isPeek && props.onChangeView && canEdit()}>
            {(() => {
              let viewBtnEl: HTMLButtonElement | undefined;
              return (
                <div class="popover-anchor page-view-anchor edit-only">
                  <button
                    ref={(el) => {
                      viewBtnEl = el;
                    }}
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
                    {viewIcon(props.view)} {VIEW_NAMES[props.view]}
                    <span class="base-caret" aria-hidden="true">
                      <IconChevronsUpDown size={12} />
                    </span>
                  </button>
                  <Show when={viewPickerOpen()}>
                    <Portal>
                      <div
                        class="base-popover page-view-popover"
                        style={computeAnchoredPopoverStyle(viewBtnEl, {
                          minWidth: 190,
                          maxHeight: 280,
                          align: "right",
                        })}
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
                    </Portal>
                  </Show>
                </div>
              );
            })()}
          </Show>
          <Show when={canEdit()}>
            {(() => {
              const timer = () => activePageTimer();
              const isHere = () => timer()?.nodeId === props.node.id;
              const elapsed = () => elapsedTimerMs(timer(), currentTimerNow());
              return (
                <Show when={isHere()}>
                  <div class="page-timer-pill" title="Live focus timer — Log adds elapsed time to Hours">
                    <span class={timer()?.paused ? "page-timer-dot paused" : "page-timer-dot"} />
                    <span class="page-timer-clock">{formatTimerClock(elapsed())}</span>
                    <button
                      type="button"
                      class="page-timer-act"
                      title={timer()?.paused ? "Resume timer" : "Pause timer"}
                      onClick={() => (timer()?.paused ? resumePageTimer() : pausePageTimer())}
                    >
                      {timer()?.paused ? "▶" : "❚❚"}
                    </button>
                    <button
                      type="button"
                      class="page-timer-act log"
                      title="Log elapsed time to this page's Hours property"
                      onClick={() => {
                        const patch = computeLoggedHoursPatch(props.node, elapsed());
                        props.onUpdateProp(props.node, patch.key, patch.value);
                        discardPageTimer();
                      }}
                    >
                      Log
                    </button>
                    <button
                      type="button"
                      class={confirmDiscardTimer() ? "page-timer-act danger" : "page-timer-act"}
                      title={confirmDiscardTimer() ? "Click again to discard timer" : "Discard timer"}
                      aria-label={confirmDiscardTimer() ? "Confirm discard timer" : "Discard timer"}
                      onClick={async () => {
                        const ms = elapsed();
                        if (ms > 0) {
                          const clock = formatTimerClock(ms);
                          if (props.askConfirm) {
                            const ok = await props.askConfirm({
                              title: "Discard focus timer?",
                              message: `Discard ${clock} of unlogged focus time on "${props.node.title || "this page"}"?`,
                              confirmLabel: "Discard timer",
                              danger: true,
                            });
                            if (!ok) return;
                          } else if (!confirmDiscardTimer()) {
                            setConfirmDiscardTimer(true);
                            window.setTimeout(() => setConfirmDiscardTimer(false), 4000);
                            return;
                          }
                        }
                        setConfirmDiscardTimer(false);
                        discardPageTimer();
                      }}
                    >
                      {confirmDiscardTimer() ? "Discard?" : "×"}
                    </button>
                  </div>
                </Show>
              );
            })()}
          </Show>
          <Show when={!props.isPeek && props.onTogglePin && canEdit()}>
            <button
              type="button"
              class={props.isPinned ? "ghost-tool active page-pin-btn" : "ghost-tool page-pin-btn"}
              title={props.isPinned ? "Unpin from Favorites" : "Pin to Favorites"}
              aria-label={props.isPinned ? "Unpin from Favorites" : "Pin to Favorites"}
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
              aria-label="Close"
              onClick={() => props.onClosePeek?.()}
            >
              ×
            </button>
          </Show>
        </div>
      </div>

      <Show when={resolvedCover() || coverPickerOpen()}>
        <div class="page-cover-anchor">
          <Show when={resolvedCover()}>
            {(cov) => {
              const savedCoverPos = () => {
                const n = Number(props.node.props._cover_pos);
                return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 50;
              };
              const [repositioning, setRepositioning] = createSignal(false);
              const [dragPos, setDragPos] = createSignal(savedCoverPos());
              let dragStartY = 0;
              let dragStartPos = 50;
              let detachDrag: (() => void) | null = null;
              onCleanup(() => {
                detachDrag?.();
                detachDrag = null;
              });

              function onCoverPointerDown(e: PointerEvent) {
                if (!repositioning()) return;
                e.preventDefault();
                detachDrag?.();
                dragStartY = e.clientY;
                dragStartPos = dragPos();
                const onMove = (ev: PointerEvent) => {
                  const dy = ev.clientY - dragStartY;
                  const next = Math.max(0, Math.min(100, Math.round(dragStartPos - dy * 0.45)));
                  setDragPos(next);
                };
                const detach = () => {
                  window.removeEventListener("pointermove", onMove);
                  window.removeEventListener("pointerup", detach);
                  window.removeEventListener("pointercancel", detach);
                  if (detachDrag === detach) detachDrag = null;
                };
                detachDrag = detach;
                window.addEventListener("pointermove", onMove);
                window.addEventListener("pointerup", detach);
                window.addEventListener("pointercancel", detach);
              }

              return (
              <div
                class={
                  (cov().kind === "gradient" ? "page-cover-banner is-gradient" : "page-cover-banner") +
                  (repositioning() ? " is-repositioning" : "")
                }
                style={cov().kind === "gradient" ? { background: (cov() as { kind: "gradient"; css: string }).css } : undefined}
                onPointerDown={onCoverPointerDown}
              >
                <Show when={cov().kind === "image"}>
                  <img
                    class="page-cover-img"
                    src={(cov() as { kind: "image"; url: string }).url}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    style={{
                      "object-position": `50% ${repositioning() ? dragPos() : savedCoverPos()}%`,
                    }}
                  />
                </Show>
                <Show when={repositioning()}>
                  <div class="page-cover-reposition-hint">Drag vertically to reposition</div>
                  <div class="page-cover-actions always-visible">
                    <button
                      type="button"
                      class="page-cover-action-btn primary"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onUpdateProp(props.node, "_cover_pos", String(dragPos()));
                        setRepositioning(false);
                      }}
                    >
                      Save position
                    </button>
                    <button
                      type="button"
                      class="page-cover-action-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDragPos(savedCoverPos());
                        setRepositioning(false);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </Show>
                <Show when={canEdit() && !repositioning()}>
                  <div class="page-cover-actions">
                    <button
                      type="button"
                      class="page-cover-action-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCoverUrlDraft(cov().kind === "image" ? cov().raw : "");
                        setCoverPickerOpen(!coverPickerOpen());
                      }}
                    >
                      Change cover
                    </button>
                    <Show when={cov().kind === "image"}>
                      <button
                        type="button"
                        class="page-cover-action-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDragPos(savedCoverPos());
                          setRepositioning(true);
                        }}
                      >
                        Reposition
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="page-cover-action-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onUpdateProp(props.node, "cover", "");
                        setCoverPickerOpen(false);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </Show>
              </div>
              );
            }}
          </Show>

          <Show when={coverPickerOpen() && canEdit()}>
            <MobileSheetPortal onClose={() => setCoverPickerOpen(false)}>
              <div class="base-popover cover-picker-popover" onClick={(e) => e.stopPropagation()}>
              <div class="popover-label">Cover gradient</div>
              <div class="cover-gradient-grid">
                <For each={COVER_GRADIENTS}>
                  {(g) => (
                    <button
                      type="button"
                      class={props.node.props.cover === g.id ? "cover-swatch active" : "cover-swatch"}
                      style={{ background: g.css }}
                      title={g.label}
                      aria-label={g.label}
                      onClick={() => {
                        props.onUpdateProp(props.node, "cover", g.id);
                        setCoverPickerOpen(false);
                      }}
                    />
                  )}
                </For>
              </div>
              <Show when={props.onUploadCover}>
                <input
                  ref={(el) => {
                    coverFileInput = el;
                  }}
                  type="file"
                  accept="image/*"
                  style="display: none"
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0] ?? null;
                    e.currentTarget.value = "";
                    void handleCoverFileChange(f);
                  }}
                />
                <button
                  type="button"
                  class="btn compact"
                  style="width: 100%; margin-top: 8px"
                  disabled={coverUploading()}
                  onClick={() => coverFileInput?.click()}
                >
                  {coverUploading() ? "Uploading cover…" : "Upload image…"}
                </button>
              </Show>
              <form
                class="cover-url-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const u = coverUrlDraft().trim();
                  if (!u) return;
                  props.onUpdateProp(props.node, "cover", u);
                  setCoverPickerOpen(false);
                }}
              >
                <input
                  type="url"
                  class="input compact"
                  placeholder="Or paste image URL (https://…)"
                  value={coverUrlDraft()}
                  onInput={(e) => setCoverUrlDraft(e.currentTarget.value)}
                />
                <button type="submit" class="btn primary compact">
                  Apply
                </button>
              </form>
              </div>
            </MobileSheetPortal>
          </Show>
        </div>
      </Show>

      <Show when={!props.hideTitle}>
      <div
        data-item-slot={props.titleSlot}
        class={[
          "page-header-hero",
          props.titleFocused ? "item-row-focused" : "",
          icon() || iconPickerOpen() ? "has-custom-icon" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        onClick={() => props.onTitleRowClick?.()}
      >
        <div class="popover-anchor page-icon-anchor">
          <Show
            when={canEdit()}
            fallback={
              <span class={icon() ? "page-icon-btn has-icon" : "page-icon-btn"} aria-hidden="true">
                {icon() || viewIcon(props.view)}
              </span>
            }
          >
            <button
              type="button"
              class={icon() ? "page-icon-btn has-icon" : "page-icon-btn"}
              title="Set icon"
              aria-label="Set page icon"
              onClick={(e) => {
                e.stopPropagation();
                setIconPickerOpen(!iconPickerOpen());
              }}
            >
              {icon() || viewIcon(props.view)}
            </button>
          </Show>
          <Show when={canEdit() && iconPickerOpen()}>
            <MobileSheetPortal onClose={() => setIconPickerOpen(false)}>
              <div class="base-popover icon-picker-popover" onClick={(e) => e.stopPropagation()}>
                <div class="icon-picker-header">
                  <div class="popover-label" style="padding: 0">Choose Icon</div>
                  <Show when={icon()}>
                    <button
                      type="button"
                      class="ghost-tool danger-hover"
                      style="font-size: 11px; padding: 2px 6px"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onUpdateProp(props.node, "icon", "");
                        setIconPickerOpen(false);
                      }}
                    >
                      Remove icon
                    </button>
                  </Show>
                </div>
                <div class="icon-picker-tabs" role="tablist">
                  <For each={ICON_CATEGORIES}>
                    {(cat) => (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={iconCategory() === cat.id ? "true" : "false"}
                        class={iconCategory() === cat.id ? "icon-picker-tab active" : "icon-picker-tab"}
                        onClick={(e) => {
                          e.stopPropagation();
                          setIconCategory(cat.id);
                        }}
                      >
                        {cat.label}
                      </button>
                    )}
                  </For>
                </div>
                <div class="icon-picker-grid">
                  <For
                    each={
                      ICON_CATEGORIES.find((c) => c.id === iconCategory())?.icons ?? CURATED_ICONS
                    }
                  >
                    {(ic) => (
                      <button
                        type="button"
                        class={icon() === ic ? "icon-pick-cell active" : "icon-pick-cell"}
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
                <form
                  class="icon-picker-custom-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const v = customIconDraft().trim();
                    if (!v) return;
                    props.onUpdateProp(props.node, "icon", Array.from(v).slice(0, 2).join(""));
                    setCustomIconDraft("");
                    setIconPickerOpen(false);
                  }}
                >
                  <input
                    class="input compact"
                    style="flex: 1; min-width: 0"
                    maxlength={8}
                    value={customIconDraft()}
                    placeholder="Custom emoji or symbol…"
                    onInput={(e) => setCustomIconDraft(e.currentTarget.value)}
                  />
                  <button type="submit" class="btn compact primary" disabled={!customIconDraft().trim()}>
                    Set
                  </button>
                </form>
              </div>
            </MobileSheetPortal>
          </Show>
        </div>

        <div class="page-header-text">
          <div class="page-header-title-row">
            <input
              ref={(el) => props.titleRef?.(el)}
              class="page-title-input"
              readonly={!canEdit() || props.locked}
              value={props.titleValue}
              placeholder={props.titlePlaceholder ?? "Untitled"}
              onInput={(e) => props.onTitleInput(e.currentTarget.value)}
              onBlur={() => props.onTitleBlur()}
              onKeyDown={(e) => props.onTitleKeyDown?.(e)}
            />
            {props.titleExtra}
          </div>
          <input
            ref={(el) => {
              descInputEl = el;
            }}
            class={description() || descDraft() !== null ? "page-desc-input has-desc" : "page-desc-input"}
            readonly={!canEdit() || props.locked}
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
              if (e.key === "Enter" || e.key === "ArrowDown") {
                e.preventDefault();
                const d = descDraft();
                setDescDraft(null);
                if (d !== null && d.trim() !== description()) {
                  props.onUpdateProp(props.node, "description", d.trim());
                }
                e.currentTarget.blur();
                if (e.key === "ArrowDown") {
                  (props.onDescriptionArrowDown ?? props.onDescriptionEnter)?.();
                } else {
                  props.onDescriptionEnter?.();
                }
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
      </Show>
    </header>
  );
}
