import { type Text, type Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createSignal } from "solid-js";
import { parseStandaloneExternalEmbedLine, parseStandaloneMediaLine } from "../mediaEmbeds";
import { docRows, rowEndingAt, rowStartingAt } from "./embedBlocks";
import type { ObsidianEditorProps } from "./types";
import { exitVimInsertIfLoaded } from "./vim";

const mediaWidgetCache = new WeakMap<Text, boolean>();

function isMediaOrEmbedLineText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("![")) return false;
  return Boolean(parseStandaloneExternalEmbedLine(trimmed) || parseStandaloneMediaLine(trimmed));
}

function scanDocHasIframeOrMediaWidget(doc: Text): boolean {
  if (doc.lines > 800) return false;
  for (let ln = 1; ln <= doc.lines; ln++) {
    if (isMediaOrEmbedLineText(doc.line(ln).text)) {
      return true;
    }
  }
  return false;
}

function docHasIframeOrMediaWidget(view: EditorView, transactions?: readonly Transaction[]): boolean {
  const doc = view.state.doc;
  const cached = mediaWidgetCache.get(doc);
  if (cached !== undefined) return cached;
  if (doc.lines > 800) {
    mediaWidgetCache.set(doc, false);
    return false;
  }

  // Incremental O(1) check across changed lines when the prior doc's state is cached.
  if (transactions && transactions.length > 0) {
    const startDoc = transactions[0].startState.doc;
    const prevHas = mediaWidgetCache.get(startDoc);
    if (prevHas !== undefined && startDoc.lines <= 800) {
      let needsRescan = false;
      let foundNewMedia = false;
      for (let ti = 0; ti < transactions.length && !needsRescan; ti++) {
        const tr = transactions[ti];
        if (!tr.docChanged) continue;
        const oldD = tr.startState.doc;
        const newD = tr.state.doc;
        tr.changes.iterChanges((fromA, toA, fromB, toB) => {
          if (needsRescan) return;
          const sA = oldD.lineAt(fromA).number;
          const eA = oldD.lineAt(toA).number;
          const sB = newD.lineAt(fromB).number;
          const eB = newD.lineAt(toB).number;
          if (eA - sA > 40 || eB - sB > 40) {
            needsRescan = true;
            return;
          }
          if (prevHas) {
            for (let ln = sA; ln <= eA; ln++) {
              if (oldD.line(ln).text.trim().startsWith("![")) {
                needsRescan = true;
                return;
              }
            }
          }
          for (let ln = sB; ln <= eB; ln++) {
            if (isMediaOrEmbedLineText(newD.line(ln).text)) {
              foundNewMedia = true;
            }
          }
        });
      }
      if (!needsRescan) {
        const nextHas = prevHas || foundNewMedia;
        mediaWidgetCache.set(doc, nextHas);
        return nextHas;
      }
    }
  }

  const res = scanDocHasIframeOrMediaWidget(doc);
  mediaWidgetCache.set(doc, res);
  return res;
}

/**
 * Inline embeds inside the editor: one persistent host element per embedded
 * block (the editor portals the embed's UI into it), keyboard navigation into,
 * out of and between embeds, and inserting embed markers. Each function reads
 * the current view through getView() when it runs.
 */
export function createEmbedSlots(
  props: Pick<ObsidianEditorProps, "embedBlockIds" | "mode" | "onExitUp" | "onRowKey" | "onRowSelect" | "rowCell">,
  getView: () => EditorView | undefined,
) {
  /** The rows in the editor's text. */
  const rowsOf = (view: EditorView) => docRows(view.state.doc, props.embedBlockIds ?? []);
  /** The first and last editor line (1-based) of the row led by `leadId`. */
  function slotLines(leadId: number): { first: number; last: number } | null {
    const cmView = getView();
    if (!cmView) return null;
    return rowsOf(cmView).find((r) => r.lead === leadId) ?? null;
  }
  /** The block in a row that Enter, Space and z act on: the row's selected one, else the whole slot. */
  function slotScope(slotEl: HTMLElement, leadId: number): HTMLElement {
    const id = props.rowCell?.(leadId) ?? null;
    const cell = id !== null ? slotEl.querySelector(`[data-block-id="${id}"]`) : null;
    return cell instanceof HTMLElement ? cell : slotEl;
  }
  /** A selected block is Normal mode's: typing ends when the text hands the keys to one,
   * so the text is back in the mode the user typed `i` from (Normal) when they return. */
  function leaveVimInsert(view: EditorView) {
    exitVimInsertIfLoaded(view);
  }
  const embedDomCache = new Map<number, HTMLDivElement>();
  const [embedMounts, setEmbedMounts] = createSignal<{ blockId: number; el: HTMLDivElement }[]>([]);
  // Guard against CodeMirror scroll/viewport DOM sync inadvertently dropping focus from an active embed
  let activeEmbedFocusTarget: HTMLElement | null = null;
  let intentionalEmbedExit = false;

  function getOrCreateEmbedHost(blockId: number): HTMLDivElement {
    let el = embedDomCache.get(blockId);
    if (!el) {
      el = document.createElement("div");
      el.className = "cm-embed-slot";
      el.setAttribute("contenteditable", "false");
      el.tabIndex = 0;
      el.dataset.embedBlockId = String(blockId);

      // Isolate embedded collections/containers from CodeMirror's contenteditable ancestor
      // WITHOUT calling stopPropagation() on delegated SolidJS events (keydown, pointerdown,
      // mousedown, input, etc.) — CodeMirror & Vim are guarded via Prec.highest(domEventHandlers)
      // so SolidJS 2 event delegation at `document` receives every event inside the Portal!
      el.addEventListener("mousedown", (e) => {
        const t = e.target instanceof HTMLElement ? e.target : null;
        // Note: NEVER check t.closest("[contenteditable='true']") here — el sits INSIDE
        // .cm-content[contenteditable="true"] (with contenteditable="false" on el), so
        // closest("[contenteditable='true']") always matches .cm-content! t.isContentEditable
        // natively respects the contenteditable="false" boundary on el.
        const isNativeOrDraggable = Boolean(
          t &&
            (t.tagName === "INPUT" ||
              t.tagName === "TEXTAREA" ||
              t.tagName === "SELECT" ||
              t.isContentEditable ||
              t.closest("input, textarea, select, [draggable='true']")),
        );
        if (!isNativeOrDraggable) {
          // Prevent the parent contenteditable="true" (.cm-content) from stealing focus back
          e.preventDefault();
          const btn = t?.closest("button, a, [tabindex]");
          if (btn instanceof HTMLElement && el!.contains(btn)) {
            btn.focus({ preventScroll: true });
          } else {
            const clickedBlock = t?.closest(".notion-block");
            const baseWrap =
              t?.closest(".base-wrap") ??
              (clickedBlock ? clickedBlock.querySelector(".base-wrap") : el!.querySelector(".base-wrap"));
            if (baseWrap instanceof HTMLElement && el!.contains(baseWrap)) {
              baseWrap.focus({ preventScroll: true });
            } else {
              el!.focus({ preventScroll: true });
            }
          }
        }
      });
      // For draggable rows/cards inside embedded collections (where mousedown cannot preventDefault
      // without breaking HTML5 drag-and-drop), restore focus from .cm-content on mouseup & click!
      const restoreFocusFromEditor = (e: MouseEvent) => {
        const t = e.target instanceof HTMLElement ? e.target : null;
        if (
          t &&
          (t.tagName === "INPUT" ||
            t.tagName === "TEXTAREA" ||
            t.tagName === "SELECT" ||
            t.isContentEditable ||
            t.closest("input, textarea, select"))
        ) {
          return;
        }
        const active = document.activeElement;
        if (!active || !el!.contains(active)) {
          const clickedBlock = t?.closest(".notion-block");
          const baseWrap =
            t?.closest(".base-wrap") ??
            (clickedBlock ? clickedBlock.querySelector(".base-wrap") : el!.querySelector(".base-wrap"));
          const btn = t?.closest("button, a, [tabindex]");
          const focusTarget =
            btn instanceof HTMLElement && el!.contains(btn)
              ? btn
              : baseWrap instanceof HTMLElement && el!.contains(baseWrap)
                ? baseWrap
                : el!;
          focusTarget.focus({ preventScroll: true });
          activeEmbedFocusTarget = focusTarget;
          intentionalEmbedExit = false;
        }
      };
      el.addEventListener("mouseup", restoreFocusFromEditor);
      el.addEventListener("click", restoreFocusFromEditor);
      let pendingSlotZ = 0;
      let pendingSlotG = 0;
      el.addEventListener("keydown", (e) => {
        const cmView = getView();
        const mod = e.metaKey || e.ctrlKey;
        // Level 1: The outer collection/container card itself is selected
        if (e.target === el) {
          // A row moves between its blocks (j/k in a stack, h/l across columns) before
          // the keys below leave it.
          if (props.onRowKey?.(blockId, e)) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (mod || e.altKey) return;
          if (e.key === "z") {
            e.preventDefault();
            e.stopPropagation();
            pendingSlotZ = Date.now();
            pendingSlotG = 0;
            return;
          }
          if (e.key === " " || (e.key === "a" && Date.now() - pendingSlotZ < 600)) {
            pendingSlotZ = 0;
            pendingSlotG = 0;
            const foldBtn = slotScope(el!, blockId).querySelector(
              ".doc-col-fold-btn, .doc-embedded-collapsed-main",
            );
            if (foldBtn instanceof HTMLElement) {
              e.preventDefault();
              e.stopPropagation();
              foldBtn.click();
              requestAnimationFrame(() => el!.focus({ preventScroll: true }));
              return;
            }
          }
          pendingSlotZ = 0;
          // Vim `gg` -> top of document; `gs` -> Jump to section; `G` -> bottom of document
          if (e.key === "g" && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            if (Date.now() - pendingSlotG < 600) {
              pendingSlotG = 0;
              if (cmView) {
                intentionalEmbedExit = true;
                activeEmbedFocusTarget = null;
                leaveVimInsert(cmView);
                cmView.dispatch({ selection: { anchor: 0 }, scrollIntoView: true });
                cmView.focus();
              }
            } else {
              pendingSlotG = Date.now();
            }
            return;
          }
          if (e.key === "s" && !e.shiftKey && Date.now() - pendingSlotG < 700) {
            pendingSlotG = 0;
            e.preventDefault();
            e.stopPropagation();
            window.dispatchEvent(new CustomEvent("trackr:open-section-jump"));
            return;
          }
          pendingSlotG = 0;
          if (e.key === "G" && e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            if (cmView) {
              const doc = cmView.state.doc;
              let lastLn = doc.lines;
              while (lastLn > 1 && !doc.line(lastLn).text.trim()) lastLn -= 1;
              const lastLine = doc.line(lastLn);
              const lastRow = rowEndingAt(rowsOf(cmView), lastLn);
              if (lastRow !== null) {
                selectEmbedSlot(lastRow.lead, "end");
              } else {
                intentionalEmbedExit = true;
                activeEmbedFocusTarget = null;
                leaveVimInsert(cmView);
                cmView.dispatch({ selection: { anchor: lastLine.from }, scrollIntoView: true });
                cmView.focus();
              }
            }
            return;
          }
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            activateEmbedSlot(blockId, "start");
            return;
          }
          if (e.key === "ArrowDown" || e.key === "j") {
            e.preventDefault();
            e.stopPropagation();
            focusAroundEmbed(blockId, "below");
            return;
          }
          if (e.key === "ArrowUp" || e.key === "k") {
            e.preventDefault();
            e.stopPropagation();
            focusAroundEmbed(blockId, "above");
            return;
          }
          if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "h" || e.key === "l") {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            // With no text above the row, Escape lets go instead of leaving the text.
            if ((slotLines(blockId)?.first ?? 1) > 1) {
              focusAroundEmbed(blockId, "above");
            } else {
              intentionalEmbedExit = true;
              activeEmbedFocusTarget = null;
              el!.blur();
            }
            return;
          }
          // Swallow any remaining printable character while the outer embed card itself
          // is selected so it can never leak into the parent contenteditable CodeMirror doc.
          if (e.key.length === 1) {
            e.preventDefault();
            e.stopPropagation();
          }
        } else if (!mod && !e.altKey && e.key.length === 1) {
          // Guard non-typing children inside an embed slot (e.g. collapsed bars, fold buttons)
          // from letting printable Vim keys bubble into the outer contenteditable `.cm-content`.
          const t = e.target instanceof HTMLElement ? e.target : null;
          const isEditableChild = Boolean(
            t &&
              (t.tagName === "INPUT" ||
                t.tagName === "TEXTAREA" ||
                t.tagName === "SELECT" ||
                t.isContentEditable ||
                t.closest("input, textarea, select, .base-wrap, .row-text-cell .cm-editor")),
          );
          if (!isEditableChild) {
            e.preventDefault();
            e.stopPropagation();
          }
        }
      });
      el.addEventListener("focusin", (e) => {
        if (e.target instanceof HTMLElement) {
          activeEmbedFocusTarget = e.target;
          intentionalEmbedExit = false;
        }
        const cmView = getView();
        if (cmView) leaveVimInsert(cmView);
      });
      el.addEventListener("focusout", (e) => {
        if (intentionalEmbedExit) return;
        const nextTarget = e.relatedTarget as HTMLElement | null;
        if (nextTarget && el!.contains(nextTarget)) return;
        if (nextTarget && nextTarget !== document.body && nextTarget !== document.documentElement) {
          activeEmbedFocusTarget = null;
          return;
        }
        // If focus dropped to document.body (e.g. during a CodeMirror viewport redraw on scroll)
        // while the slot is still mounted, restore focus cleanly without scrolling!
        const restoreEl = activeEmbedFocusTarget;
        requestAnimationFrame(() => {
          if (intentionalEmbedExit || !restoreEl || !el!.isConnected) return;
          const cur = document.activeElement;
          if (!cur || cur === document.body || cur === document.documentElement) {
            if (restoreEl.isConnected) {
              restoreEl.focus({ preventScroll: true });
            } else {
              const bw = el!.querySelector(".base-wrap");
              if (bw instanceof HTMLElement) bw.focus({ preventScroll: true });
            }
          }
        });
      });
      el.addEventListener("trackr:collection-exit-escape", (e) => {
        e.stopPropagation();
        const from = e.target instanceof HTMLElement ? e.target.closest("[data-block-id]") : null;
        const cellId = Number(from?.getAttribute("data-block-id") ?? NaN);
        selectEmbedSlot(blockId, "start", Number.isFinite(cellId) ? cellId : undefined);
      });

      embedDomCache.set(blockId, el);
    }
    return el;
  }

  function syncEmbedViewportLock(embedCount: number, transactions?: readonly Transaction[]) {
    const cmView = getView();
    if (!cmView) return;
    const vs = (cmView as unknown as { viewState?: { printing?: boolean } }).viewState;
    if (!vs) return;
    // CodeMirror 6's ±1000px viewport virtualization detaches tall embedded collection widgets
    // into giant blank `.cm-gap` voids (and destroys/reloads live iframe players with a flash)
    // when scrolling inside `.node-page-scroll`. Keep widgets mounted for normal-sized docs
    // containing inline embed blocks or media/iframe embeds.
    const wantFullViewport =
      props.mode === "live" &&
      cmView.state.doc.lines <= 800 &&
      (embedCount > 0 || docHasIframeOrMediaWidget(cmView, transactions));
    if (vs.printing !== wantFullViewport) {
      vs.printing = wantFullViewport;
      cmView.requestMeasure();
    }
  }

  function syncEmbedMounts(transactions?: readonly Transaction[]) {
    const cmView = getView();
    if (!cmView || props.mode !== "live") {
      if (embedMounts().length > 0) setEmbedMounts([]);
      syncEmbedViewportLock(0, transactions);
      return;
    }
    const ids = rowsOf(cmView).map((r) => r.lead);
    const prev = embedMounts();
    if (prev.length === ids.length && prev.every((item, i) => item.blockId === ids[i])) {
      syncEmbedViewportLock(ids.length, transactions);
      return;
    }
    setEmbedMounts(ids.map((id) => ({ blockId: id, el: getOrCreateEmbedHost(id) })));
    if (embedDomCache.size > ids.length) {
      const activeIds = new Set(ids);
      for (const cachedId of embedDomCache.keys()) {
        if (!activeIds.has(cachedId)) embedDomCache.delete(cachedId);
      }
    }
    syncEmbedViewportLock(ids.length, transactions);
  }

  function clearEmbedDomCache() {
    embedDomCache.clear();
    activeEmbedFocusTarget = null;
  }

  function findEmbedLinePos(blockId: number): number | null {
    const cmView = getView();
    if (!cmView) return null;
    const lines = slotLines(blockId);
    return lines === null ? null : cmView.state.doc.line(lines.first).from;
  }

  /** Level 1: Select/highlight the embedded collection/container card itself (Enter to dive in, j/k to skip past). */
  /**
   * Focus an embed slot. `edge` is the side the user arrives from: a slot taller than the
   * window is scrolled so that edge is visible rather than whichever edge is nearest.
   */
  function selectEmbedSlot(blockId: number, edge: "start" | "end" = "start", cellId?: number) {
    props.onRowSelect?.(blockId, edge, cellId);
    const cmView = getView();
    intentionalEmbedExit = false;
    if (cmView) {
      leaveVimInsert(cmView);
      cmView.contentDOM.blur();
    }
    const slotEl = getOrCreateEmbedHost(blockId);
    const focusMountedSlot = () => {
      if (!slotEl.isConnected) return false;
      activeEmbedFocusTarget = slotEl;
      const tall = slotEl.getBoundingClientRect().height > window.innerHeight;
      slotEl.scrollIntoView({ block: tall ? edge : "nearest" });
      slotEl.focus({ preventScroll: true });
      return true;
    };
    if (focusMountedSlot()) return;

    // If the embed is currently outside CodeMirror's rendered viewport (e.g. tall multi-collection doc),
    // ask CodeMirror to scroll that marker line into the viewport so the widget mounts, then focus it!
    const pos = findEmbedLinePos(blockId);
    if (cmView && pos !== null) {
      cmView.dispatch({
        effects: EditorView.scrollIntoView(pos, { y: edge, yMargin: 48 }),
      });
      cmView.requestMeasure({
        read: () => null,
        write: () => {
          if (!focusMountedSlot()) {
            requestAnimationFrame(() => {
              focusMountedSlot();
            });
          }
        },
      });
    }
  }

  /** Level 2: Enter inside the embedded collection (or open compact container / expand collapsed bar). */
  function activateEmbedSlot(blockId: number, edge: "start" | "end") {
    const cmView = getView();
    intentionalEmbedExit = false;
    if (cmView) {
      leaveVimInsert(cmView);
      cmView.contentDOM.blur();
    }
    const slotEl = getOrCreateEmbedHost(blockId);
    const focusInner = () => {
      if (!slotEl.isConnected) return false;
      const scope = slotScope(slotEl, blockId);
      scope.scrollIntoView({ block: "nearest" });
      // A text cell: into its editor.
      const cellEditor = scope.classList.contains("row-text-cell") ? scope.querySelector(".cm-content") : null;
      if (cellEditor instanceof HTMLElement) {
        activeEmbedFocusTarget = cellEditor;
        cellEditor.focus({ preventScroll: true });
        return true;
      }
      const baseWrap = scope.querySelector(".base-wrap");
      if (baseWrap instanceof HTMLElement) {
        activeEmbedFocusTarget = baseWrap;
        baseWrap.focus({ preventScroll: true });
        baseWrap.dispatchEvent(
          new CustomEvent("trackr:collection-focus-edge", { detail: { edge } }),
        );
        return true;
      }
      const compactBtn = scope.querySelector(
        ".doc-embedded-collapsed-main, .notion-page-link, .notion-inline-btn",
      );
      if (compactBtn instanceof HTMLElement) {
        compactBtn.click();
        return true;
      }
      return false;
    };
    if (focusInner()) return;

    const pos = findEmbedLinePos(blockId);
    if (cmView && pos !== null) {
      cmView.dispatch({
        effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 48 }),
      });
      cmView.requestMeasure({
        read: () => null,
        write: () => {
          if (!focusInner()) {
            requestAnimationFrame(() => {
              focusInner();
            });
          }
        },
      });
    }
  }

  function enterEmbedSlot(blockId: number, edge: "start" | "end", cellId?: number) {
    selectEmbedSlot(blockId, edge, cellId);
  }

  function focusAroundEmbed(blockId: number, side: "above" | "below") {
    const cmView = getView();
    intentionalEmbedExit = true;
    activeEmbedFocusTarget = null;
    if (!cmView) return;
    const doc = cmView.state.doc;
    const span = slotLines(blockId);
    if (!span) {
      leaveVimInsert(cmView);
      cmView.focus();
      return;
    }
    const rows = rowsOf(cmView);
    if (side === "above") {
      if (span.first > 1) {
        const prevLine = doc.line(span.first - 1);
        const prevRow = rowEndingAt(rows, span.first - 1);
        if (prevRow !== null) {
          enterEmbedSlot(prevRow.lead, "end");
          return;
        }
        leaveVimInsert(cmView);
        cmView.dispatch({ selection: { anchor: prevLine.to }, scrollIntoView: true });
        cmView.focus();
      } else {
        // The page above takes the highlight, so the row lets go of focus first.
        leaveVimInsert(cmView);
        embedDomCache.get(blockId)?.blur();
        props.onExitUp?.();
      }
    } else {
      if (span.last < doc.lines) {
        const nextLine = doc.line(span.last + 1);
        const nextRow = rowStartingAt(rows, span.last + 1);
        if (nextRow !== null) {
          enterEmbedSlot(nextRow.lead, "start");
          return;
        }
        leaveVimInsert(cmView);
        cmView.dispatch({ selection: { anchor: nextLine.from }, scrollIntoView: true });
        cmView.focus();
      } else {
        // Embed is on the very last line — append a fresh line below it
        leaveVimInsert(cmView);
        const end = doc.length;
        cmView.dispatch({
          changes: { from: end, to: end, insert: "\n" },
          selection: { anchor: end + 1 },
          scrollIntoView: true,
        });
        cmView.focus();
      }
    }
  }

  function focusAtBottomOfEditor() {
    const cmView = getView();
    if (!cmView) return;
    const doc = cmView.state.doc;
    if (rowEndingAt(rowsOf(cmView), doc.lines) !== null) {
      const end = doc.length;
      cmView.dispatch({
        changes: { from: end, to: end, insert: "\n" },
        selection: { anchor: end + 1 },
        scrollIntoView: true,
      });
    } else {
      cmView.dispatch({
        selection: { anchor: doc.length },
        scrollIntoView: true,
      });
    }
    cmView.focus();
  }

  /** Window capture listener: a click outside every embed ends embed focus. */
  const handleDocPointerDown = (e: PointerEvent) => {
    const t = e.target as HTMLElement | null;
    if (!t?.closest(".cm-embed-slot")) {
      intentionalEmbedExit = true;
      activeEmbedFocusTarget = null;
    }
  };

  return {
    embedMounts,
    setEmbedMounts,
    getOrCreateEmbedHost,
    syncEmbedMounts,
    clearEmbedDomCache,
    enterEmbedSlot,
    focusAroundEmbed,
    focusAtBottomOfEditor,
    handleDocPointerDown,
  };
}
