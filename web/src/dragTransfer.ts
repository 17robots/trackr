import { createSignal } from "solid-js";

/** The drag data type of a block picked up by its grip (its id). */
export const BLOCK_DRAG_TYPE = "application/x-trackr-block";

interface DraggedItemsPayload {
  nodeIds: number[];
  sourceBlockId: number | null;
  label: string;
}

const [activeNodeDrag, setActiveNodeDrag] = createSignal<DraggedItemsPayload | null>(null);

export { activeNodeDrag };

let cleanupInstalled = false;
function ensureGlobalDragCleanup() {
  if (cleanupInstalled || typeof window === "undefined") return;
  cleanupInstalled = true;
  const clear = () => {
    if (activeNodeDrag() !== null) setActiveNodeDrag(null);
  };
  window.addEventListener("dragend", clear, true);
  window.addEventListener("drop", () => {
    // Allow target onDrop handlers to read activeNodeDrag synchronously first
    queueMicrotask(clear);
  });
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
