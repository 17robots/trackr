import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { TrackrNode } from "../api";
import { IconChevronsUpDown, IconX } from "../Icons";
import { isCollectionPage, pageIcon } from "../pageView";
import type { CaptureCollectionTarget } from "../paletteHelpers";
import { createPointerHoverGuard } from "../pointerHoverGuard";
import { backdropCloser, scrollActiveItemIntoView, useDialogA11y } from "./backdropCloser";

export type NewItemLocation =
  | { kind: "root" }
  | { kind: "page"; page: TrackrNode }
  | { kind: "collection"; col: CaptureCollectionTarget };

type LocationOption =
  | { kind: "root"; key: "root"; label: string; hint: string; favorite?: boolean }
  | {
      kind: "collection";
      key: string;
      col: CaptureCollectionTarget;
      label: string;
      hint: string;
      favorite?: boolean;
    }
  | {
      kind: "page";
      key: string;
      page: TrackrNode;
      label: string;
      hint: string;
      favorite?: boolean;
    };

/**
 * Minimal Name + Location modal (Ctrl/⌘+N): pick a name and where it lives
 * (workspace root, under any page, or inside any collection).
 */
export function NewItemModal(props: {
  pages: TrackrNode[];
  collections: CaptureCollectionTarget[];
  workspaceName?: string;
  defaultPageId: number | null;
  defaultCollectionBlockId?: number | null;
  isPinned?: (nodeId: number) => boolean;
  initialTitle?: string;
  initialBody?: string;
  onClose: () => void;
  onCreate: (opts: {
    title: string;
    body_md: string;
    containerId: number | null;
    collectionBlockId: number | null;
  }) => Promise<TrackrNode | null>;
}) {
  const resolveInitialLocation = (): NewItemLocation => {
    if (props.defaultCollectionBlockId != null) {
      const col = props.collections.find((c) => c.block.id === props.defaultCollectionBlockId);
      if (col) return { kind: "collection", col };
    }
    if (props.defaultPageId != null) {
      const page = props.pages.find((p) => p.id === props.defaultPageId);
      if (page) {
        if (isCollectionPage(page)) {
          const primaryCol = props.collections.find((c) => c.containerId === page.id);
          if (primaryCol) return { kind: "collection", col: primaryCol };
        }
        return { kind: "page", page };
      }
    }
    return { kind: "root" };
  };

  const [title, setTitle] = createSignal(props.initialTitle ?? "");
  const [location, setLocation] = createSignal<NewItemLocation>(resolveInitialLocation());
  const [locOpen, setLocOpen] = createSignal(false);
  const [locQuery, setLocQuery] = createSignal("");
  const [locActiveIdx, setLocActiveIdx] = createSignal(0);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal("");

  const hoverGuard = createPointerHoverGuard();
  let dialogRef: HTMLFormElement | undefined;
  let nameInputRef: HTMLInputElement | undefined;
  let locSearchRef: HTMLInputElement | undefined;
  let locListRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);

  onSettled(() => {
    const onWinKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (locOpen()) closeLocationPicker(true);
        else props.onClose();
      }
    };
    window.addEventListener("keydown", onWinKey, true);
    return () => window.removeEventListener("keydown", onWinKey, true);
  });

  const wsName = () => props.workspaceName?.trim() || "Workspace";
  const titleById = createMemo(() => new Map(props.pages.map((p) => [p.id, p.title])));

  const options = createMemo((): LocationOption[] => {
    const q = locQuery().trim().toLowerCase();
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];
    const matches = (hay: string) => terms.length === 0 || terms.every((t) => hay.toLowerCase().includes(t));
    const pinned = props.isPinned;
    const favs: LocationOption[] = [];
    const rest: LocationOption[] = [];

    if (matches(`${wsName()} top level root workspace`)) {
      rest.push({
        kind: "root",
        key: "root",
        label: wsName(),
        hint: "Top level",
      });
    }
    for (const col of props.collections) {
      const isFav = Boolean(pinned?.(col.containerId));
      if (matches(`${col.title} ${col.containerTitle} ${col.models.join(" ")} collection ${isFav ? "favorite pinned" : ""}`)) {
        const opt: LocationOption = {
          kind: "collection",
          key: `col:${col.block.id}`,
          col,
          label: col.title,
          hint: col.containerTitle !== col.title ? `Collection · ${col.containerTitle}` : "Collection",
          favorite: isFav,
        };
        if (isFav) favs.push(opt);
        else rest.push(opt);
      }
    }
    let pageCount = 0;
    for (const p of props.pages) {
      if (isCollectionPage(p) && props.collections.some((c) => c.containerId === p.id)) {
        // Already represented directly as a Collection target above.
        continue;
      }
      const isFav = Boolean(pinned?.(p.id));
      const parentTitle = p.parent_id !== null ? (titleById().get(p.parent_id) ?? "") : "";
      if (!matches(`${p.title} ${parentTitle} page ${isFav ? "favorite pinned" : ""}`)) continue;
      const opt: LocationOption = {
        kind: "page",
        key: `page:${p.id}`,
        page: p,
        label: p.title,
        hint: parentTitle ? `in ${parentTitle}` : "Page",
        favorite: isFav,
      };
      if (isFav) {
        favs.push(opt);
      } else {
        rest.push(opt);
        if (++pageCount >= 80) break;
      }
    }
    return [...favs, ...rest];
  });

  const selectedKey = () => {
    const loc = location();
    if (loc.kind === "root") return "root";
    if (loc.kind === "collection") return `col:${loc.col.block.id}`;
    return `page:${loc.page.id}`;
  };

  const locationDisplay = () => {
    const loc = location();
    if (loc.kind === "root") return { icon: "⌂", label: wsName(), meta: "Top level" };
    if (loc.kind === "collection") return { icon: "⊞", label: loc.col.title, meta: "Collection" };
    return { icon: pageIcon(loc.page), label: loc.page.title, meta: "Page" };
  };

  const footerHint = () => {
    const loc = location();
    if (loc.kind === "collection") return `Adds item to ${loc.col.title}`;
    if (loc.kind === "page") return `New page under ${loc.page.title}`;
    return `New page in ${wsName()}`;
  };

  function openLocationPicker() {
    setLocQuery("");
    const opts = options();
    const curIdx = opts.findIndex((o) => o.key === selectedKey());
    setLocActiveIdx(curIdx >= 0 ? curIdx : 0);
    setLocOpen(true);
    queueMicrotask(() => {
      locSearchRef?.focus();
    });
  }

  function closeLocationPicker(refocusName = true) {
    setLocOpen(false);
    setLocQuery("");
    if (refocusName) {
      queueMicrotask(() => nameInputRef?.focus());
    }
  }

  function selectOption(opt: LocationOption) {
    if (opt.kind === "root") setLocation({ kind: "root" });
    else if (opt.kind === "collection") setLocation({ kind: "collection", col: opt.col });
    else setLocation({ kind: "page", page: opt.page });
    closeLocationPicker(true);
  }

  async function handleSubmit(ev?: SubmitEvent) {
    ev?.preventDefault();
    if (saving()) return;
    const trimmed = title().trim() || "Untitled";
    setSaving(true);
    setError("");
    try {
      const loc = location();
      await props.onCreate({
        title: trimmed,
        body_md: props.initialBody ?? "",
        containerId: loc.kind === "page" ? loc.page.id : loc.kind === "collection" ? loc.col.containerId : null,
        collectionBlockId: loc.kind === "collection" ? loc.col.block.id : null,
      });
      props.onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  }

  function handleModalKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (locOpen()) {
        closeLocationPicker(true);
      } else {
        props.onClose();
      }
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      if (locOpen()) closeLocationPicker(true);
      else openLocationPicker();
    }
  }

  function handleLocSearchKeyDown(e: KeyboardEvent) {
    const list = options();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      hoverGuard.lock();
      if (list.length > 0) {
        setLocActiveIdx((locActiveIdx() + 1) % list.length);
        queueMicrotask(() => scrollActiveItemIntoView(locListRef, ".new-item-loc-item.active"));
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      hoverGuard.lock();
      if (list.length > 0) {
        setLocActiveIdx((locActiveIdx() - 1 + list.length) % list.length);
        queueMicrotask(() => scrollActiveItemIntoView(locListRef, ".new-item-loc-item.active"));
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = list[locActiveIdx()] ?? list[0];
      if (target) selectOption(target);
    }
  }

  return (
    <div
      class="modal-backdrop new-item-backdrop"
      {...backdropCloser(() => {
        if (locOpen()) closeLocationPicker(false);
        else props.onClose();
      })}
    >
      <form
        ref={dialogRef}
        class="modal new-item-modal"
        role="dialog"
        aria-modal="true"
        aria-label="New"
        onClick={(e) => {
          e.stopPropagation();
          if (locOpen() && !(e.target as HTMLElement | null)?.closest(".new-item-loc-wrap")) {
            closeLocationPicker(false);
          }
        }}
        onKeyDown={handleModalKeyDown}
        onSubmit={(e) => void handleSubmit(e)}
      >
        <div class="modal-head">
          <h3>New</h3>
          <button type="button" class="icon-btn" aria-label="Close" onClick={props.onClose}><IconX size={14} /></button>
        </div>

        <Show when={error()}>{(msg) => <div class="error-banner">{msg()}</div>}</Show>

        <div class="field">
          <label for="new-item-name">
            <span>Name</span>
          </label>
          <input
            id="new-item-name"
            ref={(el) => {
              nameInputRef = el;
              queueMicrotask(() => {
                el.focus();
                if (el.value) el.select();
                requestAnimationFrame(() => el.focus());
              });
            }}
            class="input new-item-name-input"
            autofocus
            autocomplete="off"
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            placeholder="Untitled (or type a name…)"
          />
        </div>

        <div class="field new-item-loc-field">
          <label>
            <span>Location</span>
          </label>
          <div class="new-item-loc-wrap">
            <button
              type="button"
              class={locOpen() ? "new-item-loc-trigger open" : "new-item-loc-trigger"}
              aria-haspopup="listbox"
              aria-expanded={locOpen() ? "true" : "false"}
              onClick={() => (locOpen() ? closeLocationPicker(false) : openLocationPicker())}
            >
              <span class="new-item-loc-icon">{locationDisplay().icon}</span>
              <span class="new-item-loc-label">{locationDisplay().label}</span>
              <span class="new-item-loc-meta">{locationDisplay().meta}</span>
              <span class="new-item-loc-chev" aria-hidden="true">
                <IconChevronsUpDown size={13} />
              </span>
            </button>

            <Show when={locOpen()}>
              <div class="base-popover new-item-loc-popover" role="listbox" aria-label="Choose location">
                <input
                  ref={locSearchRef}
                  type="text"
                  class="new-item-loc-search"
                  placeholder="Filter pages & collections…"
                  value={locQuery()}
                  onInput={(e) => {
                    hoverGuard.lock();
                    setLocQuery(e.currentTarget.value);
                    setLocActiveIdx(0);
                  }}
                  onKeyDown={handleLocSearchKeyDown}
                />
                <div ref={(el) => { locListRef = el; }} class="new-item-loc-list">
                  <Show
                    when={options().length > 0}
                    fallback={<div class="new-item-loc-empty">No matching locations</div>}
                  >
                    <For each={options()}>
                      {(opt, idx) => (
                        <button
                          type="button"
                          role="option"
                          aria-selected={opt.key === selectedKey() ? "true" : "false"}
                          class={
                            locActiveIdx() === idx()
                              ? "popover-item new-item-loc-item active"
                              : opt.key === selectedKey()
                                ? "popover-item new-item-loc-item is-selected"
                                : "popover-item new-item-loc-item"
                          }
                          onMouseMove={(e) => hoverGuard.onMove(e, () => setLocActiveIdx(idx()))}
                          onClick={() => selectOption(opt)}
                        >
                          <span class="new-item-loc-icon">
                            {opt.kind === "root" ? "⌂" : opt.kind === "collection" ? "⊞" : pageIcon(opt.page)}
                          </span>
                          <span class="new-item-loc-item-label">{opt.label}</span>
                          <Show when={opt.favorite}>
                            <span class="new-item-loc-fav" title="Pinned" aria-label="Pinned">
                              ★
                            </span>
                          </Show>
                          <span class="new-item-loc-item-hint">{opt.hint}</span>
                        </button>
                      )}
                    </For>
                  </Show>
                </div>
              </div>
            </Show>
          </div>
        </div>

        <div class="new-item-footer">
          <span class="new-item-hint">{footerHint()}</span>
          <div class="new-item-actions">
            <button type="button" class="btn compact" onClick={props.onClose}>
              Cancel
            </button>
            <button
              type="submit"
              class="btn primary compact"
              disabled={saving()}
            >
              {saving() ? "Creating…" : "Create"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
