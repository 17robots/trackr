import { createSignal } from "solid-js";

/** The drag data type of a block picked up by its grip (its id). */
export const BLOCK_DRAG_TYPE = "application/x-trackr-block";

/** The drag data type of a plain-text chunk (heading/paragraph) picked up by its gutter grip (0-based line). */
export const PROSE_DRAG_TYPE = "application/x-trackr-prose-line";

interface DraggedItemsPayload {
  nodeIds: number[];
  sourceBlockId: number | null;
  label: string;
}

const [activeNodeDrag, setActiveNodeDrag] = createSignal<DraggedItemsPayload | null>(null);
const [activeProseDrag, setActiveProseDrag] = createSignal<number | null>(null);

export type LayoutDragPayload =
  | { kind: "prose"; line: number; endLine?: number; label: string }
  | { kind: "block"; blockId: number; label: string };

export interface LayoutDropHandler {
  priority: "row" | "editor";
  onMove: (payload: LayoutDragPayload, x: number, y: number) => boolean;
  onDrop: (payload: LayoutDragPayload, x: number, y: number) => boolean;
  onClear: () => void;
}

const [activeLayoutDrag, setActiveLayoutDrag] = createSignal<LayoutDragPayload | null>(null);
const layoutDropHandlers = new Set<LayoutDropHandler>();

export { activeNodeDrag, activeProseDrag, activeLayoutDrag };

export function registerLayoutDropHandler(handler: LayoutDropHandler): () => void {
  layoutDropHandlers.add(handler);
  return () => {
    layoutDropHandlers.delete(handler);
  };
}

/**
 * Pointer-event drag-and-drop for layout grips (headings, paragraphs, blocks,
 * collections, text cells). Avoids HTML5 draggable="true" bugs in WebKitGTK on
 * Wayland where dragging beside contenteditable highlights text instead of dragging.
 */
export function startLayoutPointerDrag(
  e: PointerEvent,
  payload: LayoutDragPayload,
  opts?: { onStart?: () => void; onEnd?: () => void },
): void {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();

  const startX = e.clientX;
  const startY = e.clientY;
  let dragging = false;
  let ghostEl: HTMLDivElement | null = null;
  let activeOwner: LayoutDropHandler | null = null;

  const sortedHandlers = () => {
    const rows: LayoutDropHandler[] = [];
    const editors: LayoutDropHandler[] = [];
    for (const h of layoutDropHandlers) {
      if (h.priority === "row") rows.push(h);
      else editors.push(h);
    }
    return [...rows, ...editors];
  };

  const clearAllHandlers = (except?: LayoutDropHandler | null) => {
    for (const h of layoutDropHandlers) {
      if (h !== except) h.onClear();
    }
  };

  const positionGhost = (x: number, y: number) => {
    if (!ghostEl) return;
    ghostEl.style.left = `${Math.round(x + 14)}px`;
    ghostEl.style.top = `${Math.round(y + 10)}px`;
  };

  const activate = (x: number, y: number) => {
    dragging = true;
    window.getSelection()?.removeAllRanges();
    document.body.classList.add("trackr-dragging-layout");
    setActiveLayoutDrag(payload);
    if (payload.kind === "prose") setActiveProseDrag(payload.line);
    opts?.onStart?.();
    const el = document.createElement("div");
    el.className = "layout-drag-ghost";
    const svgNS = "http://www.w3.org/2000/svg";
    const icon = document.createElementNS(svgNS, "svg");
    icon.setAttribute("width", "13");
    icon.setAttribute("height", "13");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("fill", "currentColor");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("class", "ui-icon");
    for (const [cx, cy] of [
      ["6", "4"],
      ["10", "4"],
      ["6", "8"],
      ["10", "8"],
      ["6", "12"],
      ["10", "12"],
    ]) {
      const c = document.createElementNS(svgNS, "circle");
      c.setAttribute("cx", cx);
      c.setAttribute("cy", cy);
      c.setAttribute("r", "1.15");
      icon.appendChild(c);
    }
    const labelSpan = document.createElement("span");
    const text = payload.label.trim().replace(/\s+/g, " ");
    labelSpan.textContent = text.length > 36 ? `${text.slice(0, 35)}…` : text || "Block";
    el.appendChild(icon);
    el.appendChild(labelSpan);
    document.body.appendChild(el);
    ghostEl = el;
    positionGhost(x, y);
  };

  const finish = (commit: boolean, x: number, y: number) => {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("blur", onCancel);
    if (ghostEl) {
      ghostEl.remove();
      ghostEl = null;
    }
    document.body.classList.remove("trackr-dragging-layout");
    const owner = activeOwner;
    activeOwner = null;
    if (dragging) {
      if (commit && owner) {
        try {
          owner.onDrop(payload, x, y);
        } finally {
          clearAllHandlers();
        }
      } else {
        clearAllHandlers();
      }
      setActiveLayoutDrag(null);
      if (payload.kind === "prose") setActiveProseDrag(null);
      opts?.onEnd?.();
    }
  };

  const onMove = (ev: PointerEvent) => {
    if (!dragging) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
      activate(ev.clientX, ev.clientY);
    }
    ev.preventDefault();
    positionGhost(ev.clientX, ev.clientY);
    let nextOwner: LayoutDropHandler | null = null;
    for (const h of sortedHandlers()) {
      if (h.onMove(payload, ev.clientX, ev.clientY)) {
        nextOwner = h;
        break;
      }
    }
    activeOwner = nextOwner;
    clearAllHandlers(nextOwner);
  };

  const onUp = (ev: PointerEvent) => {
    if (dragging) ev.preventDefault();
    finish(true, ev.clientX, ev.clientY);
  };

  const onCancel = () => finish(false, 0, 0);

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      finish(false, 0, 0);
    }
  };

  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onCancel, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("blur", onCancel);
}

let cleanupInstalled = false;
function ensureGlobalDragCleanup() {
  if (cleanupInstalled || typeof window === "undefined") return;
  cleanupInstalled = true;
  const clear = () => {
    if (activeNodeDrag() !== null) setActiveNodeDrag(null);
    if (activeProseDrag() !== null) setActiveProseDrag(null);
  };
  window.addEventListener("dragend", clear, true);
  window.addEventListener("drop", () => {
    // Allow target onDrop handlers to read active drag signals synchronously first
    queueMicrotask(clear);
  });
}

export function startProseDrag(e: DragEvent, line: number): void {
  ensureGlobalDragCleanup();
  setActiveProseDrag(line);
  if (e.dataTransfer) {
    try {
      e.dataTransfer.setData(PROSE_DRAG_TYPE, String(line));
      e.dataTransfer.effectAllowed = "move";
    } catch {
      // ignore synthetic events
    }
  }
}

export function clearProseDrag(): void {
  setActiveProseDrag(null);
}

export function readDraggedProseLine(e?: DragEvent): number | null {
  const cur = activeProseDrag();
  if (cur !== null) return cur;
  if (!e?.dataTransfer) return null;
  const raw = e.dataTransfer.getData(PROSE_DRAG_TYPE);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export function startNodeDrag(
  e: DragEvent,
  payload: DraggedItemsPayload,
): void {
  ensureGlobalDragCleanup();
  if (payload.nodeIds.length === 0) return;
  setActiveNodeDrag(payload);
  if (e.dataTransfer) {
    try {
      e.dataTransfer.setData("application/x-trackr-nodes", JSON.stringify(payload.nodeIds));
      e.dataTransfer.setData("application/x-trackr-row", String(payload.nodeIds[0]));
      e.dataTransfer.setData("text/plain", String(payload.nodeIds[0]));
      e.dataTransfer.effectAllowed = "move";
    } catch {
      // ignore synthetic events
    }
  }
}

export function clearNodeDrag(): void {
  setActiveNodeDrag(null);
}

export function readDraggedNodeIds(e?: DragEvent): number[] {
  const cur = activeNodeDrag();
  if (cur && cur.nodeIds.length > 0) return cur.nodeIds;
  if (!e?.dataTransfer) return [];
  const rawMulti = e.dataTransfer.getData("application/x-trackr-nodes");
  if (rawMulti) {
    try {
      const arr = JSON.parse(rawMulti);
      if (Array.isArray(arr)) {
        return arr.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0);
      }
    } catch {
      // fall through
    }
  }
  const rawRow = e.dataTransfer.getData("application/x-trackr-row");
  if (rawRow) {
    const id = Number(rawRow);
    if (Number.isFinite(id) && id > 0) return [id];
  }
  return [];
}

/**
 * Returns true only when a `dragleave` event actually left `e.currentTarget`,
 * ignoring internal child-element boundary crossings and WebKitGTK null
 * `relatedTarget` flickers while the pointer is still inside the element rect.
 */
export function isDragLeavingElement(e: DragEvent): boolean {
  const host = e.currentTarget as HTMLElement | null;
  if (!host) return true;
  const rel = e.relatedTarget as Node | null;
  if (rel && host.contains(rel)) return false;
  if (!rel && typeof host.getBoundingClientRect === "function" && (e.clientX !== 0 || e.clientY !== 0)) {
    const r = host.getBoundingClientRect();
    if (
      r.width > 0 &&
      r.height > 0 &&
      e.clientX > r.left &&
      e.clientX < r.right &&
      e.clientY > r.top &&
      e.clientY < r.bottom
    ) {
      return false;
    }
  }
  return true;
}
