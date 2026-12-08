import { encodeFlatDcf, parseFlatDcf, type ContainerBlock } from "../api";
import { normalizeLayout, type DropZone, type LayoutRow } from "../gridLayout";

// Pure layout planning for the Layout canvas. Each plan takes the current rows
// and returns the normalized blocks to commit, or null when nothing moves.
// Extracted from GridCanvas so drops and keyboard moves can be unit-tested.

export interface BlockCoords {
  rowIdx: number;
  colIdx: number;
  stackIdx: number;
}

export function findBlockCoords(rows: LayoutRow[], blockId: number): BlockCoords | null {
  for (let r = 0; r < rows.length; r += 1) {
    for (let c = 0; c < rows[r].length; c += 1) {
      const s = rows[r][c].findIndex((x) => x.id === blockId);
      if (s >= 0) return { rowIdx: r, colIdx: c, stackIdx: s };
    }
  }
  return null;
}

/** Copies rows and columns so a plan can splice them without touching the input. */
export function cloneLayout(rows: LayoutRow[]): LayoutRow[] {
  return rows.map((row) => row.map((col) => [...col]));
}

/**
 * Takes `srcId` out of `current` (mutating it). A block that is not in the grid
 * is looked up in `blocks`, which lets a block move out of a section.
 */
export function removeBlockFromLayout(
  current: LayoutRow[],
  srcId: number,
  blocks: ContainerBlock[],
): { srcBlock: ContainerBlock | null; rebalance: Set<number> } {
  const rebalance = new Set<number>();
  for (let r = 0; r < current.length; r++) {
    for (let c = 0; c < current[r].length; c++) {
      const s = current[r][c].findIndex((b) => b.id === srcId);
      if (s >= 0) {
        const [srcBlock] = current[r][c].splice(s, 1);
        if (current[r][c].length === 0) {
          current[r].splice(c, 1);
          rebalance.add(r);
        }
        return { srcBlock, rebalance };
      }
    }
  }
  // Also support dragging/moving a block straight OUT of a collapsible Section!
  const nested = blocks.find((b) => b.id === srcId);
  if (nested) {
    const cfg = parseFlatDcf(nested.config_dcf);
    if (cfg.section_id) {
      delete cfg.section_id;
      return {
        srcBlock: { ...nested, config_dcf: encodeFlatDcf(cfg) },
        rebalance,
      };
    }
    return { srcBlock: { ...nested }, rebalance };
  }
  return { srcBlock: null, rebalance };
}

/** Drop `srcId` on one edge of `targetId`: beside it as a new column, or above/below it. */
export function planBlockDrop(
  rows: LayoutRow[],
  blocks: ContainerBlock[],
  srcId: number,
  targetId: number,
  zone: DropZone,
): ContainerBlock[] | null {
  if (srcId === targetId) return null;
  const current = cloneLayout(rows);
  const { srcBlock, rebalance } = removeBlockFromLayout(current, srcId, blocks);
  if (!srcBlock) return null;

  let tgtRowIdx = -1;
  let tgtColIdx = -1;
  let tgtStackIdx = -1;
  for (let r = 0; r < current.length; r++) {
    for (let c = 0; c < current[r].length; c++) {
      const s = current[r][c].findIndex((b) => b.id === targetId);
      if (s >= 0) {
        tgtRowIdx = r;
        tgtColIdx = c;
        tgtStackIdx = s;
        break;
      }
    }
    if (tgtRowIdx >= 0) break;
  }
  if (tgtRowIdx < 0) return null;

  if (zone === "left" || zone === "right") {
    if (current[tgtRowIdx].length < 4) {
      const insertCol = zone === "left" ? tgtColIdx : tgtColIdx + 1;
      current[tgtRowIdx].splice(insertCol, 0, [srcBlock]);
      rebalance.add(tgtRowIdx);
    } else {
      current.splice(tgtRowIdx + 1, 0, [[srcBlock]]);
    }
  } else if (current[tgtRowIdx].length > 1) {
    // Target is inside a multi-column row: stack directly inside that column!
    const insertStack = zone === "above" ? tgtStackIdx : tgtStackIdx + 1;
    current[tgtRowIdx][tgtColIdx].splice(insertStack, 0, {
      ...srcBlock,
      w: current[tgtRowIdx][tgtColIdx][0]?.w ?? srcBlock.w,
    });
  } else {
    // Single-column row: insert as a new full-width row above/below
    const insertAt = zone === "above" ? tgtRowIdx : tgtRowIdx + 1;
    current.splice(insertAt, 0, [[srcBlock]]);
    const shifted = new Set<number>([insertAt]);
    for (const i of rebalance) shifted.add(i >= insertAt ? i + 1 : i);
    rebalance.clear();
    for (const i of shifted) rebalance.add(i);
  }

  return normalizeLayout(current, rebalance);
}

/** Move `srcId` onto its own full-width row at `insertRowIdx`. */
export function planRowGapDrop(
  rows: LayoutRow[],
  blocks: ContainerBlock[],
  srcId: number,
  insertRowIdx: number,
): ContainerBlock[] | null {
  const current = cloneLayout(rows);
  const { srcBlock, rebalance } = removeBlockFromLayout(current, srcId, blocks);
  if (!srcBlock) return null;
  const clamped = Math.max(0, Math.min(current.length, insertRowIdx));
  current.splice(clamped, 0, [[srcBlock]]);
  const shifted = new Set<number>([clamped]);
  for (const i of rebalance) shifted.add(i >= clamped ? i + 1 : i);
  return normalizeLayout(current, shifted);
}

/** Append `srcId` to the bottom of column `tgtColIdx` in row `tgtRowIdx`. */
export function planColTailDrop(
  rows: LayoutRow[],
  blocks: ContainerBlock[],
  srcId: number,
  tgtRowIdx: number,
  tgtColIdx: number,
): ContainerBlock[] | null {
  const current = cloneLayout(rows);
  const targetAnchor = current[tgtRowIdx]?.[tgtColIdx]?.[0];
  if (!targetAnchor) return null;
  const { srcBlock, rebalance } = removeBlockFromLayout(current, srcId, blocks);
  if (!srcBlock) return null;
  // Locate the target column by its anchor block in case an earlier column collapsed
  for (let r = 0; r < current.length; r++) {
    for (let c = 0; c < current[r].length; c++) {
      if (current[r][c].some((b) => b.id === targetAnchor.id)) {
        current[r][c].push({ ...srcBlock, w: current[r][c][0]?.w ?? srcBlock.w });
        return normalizeLayout(current, rebalance);
      }
    }
  }
  return null;
}

/** The blocks in `next` whose position, size or config differ from `prev` (or are new). */
export function changedBlocks(prev: ContainerBlock[], next: ContainerBlock[]): ContainerBlock[] {
  const prevById = new Map(prev.map((b) => [b.id, b]));
  return next.filter((b) => {
    const p = prevById.get(b.id);
    return (
      !p ||
      p.x !== b.x ||
      p.y !== b.y ||
      p.w !== b.w ||
      p.h !== b.h ||
      p.config_dcf !== b.config_dcf
    );
  });
}
