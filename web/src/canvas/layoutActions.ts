import type { Accessor } from "solid-js";
import { encodeFlatDcf, parseFlatDcf, type ContainerBlock } from "../api";
import { normalizeLayout, type DropZone, type LayoutRow } from "../gridLayout";
import type { GridCanvasProps } from "../GridCanvas";
import {
  changedBlocks,
  cloneLayout,
  findBlockCoords,
  planBlockDrop,
  planColTailDrop,
  planRowGapDrop,
} from "./layoutOps";

// Layout edits on the canvas (drops, Alt+arrow moves, section moves, column
// equalizing), each committed through props.onCommitBlocks. Extracted from
// GridCanvas; GridCanvas passes its derived layout state in.
export function createLayoutActions(deps: LayoutActionDeps) {
  const { props, layoutRows, cfgOf, sectionIdSet, blocksInSection, focusBlockById } = deps;

  function commitMany(nextBlocks: ContainerBlock[], label: string) {
    const changed = changedBlocks(props.blocks, nextBlocks);
    if (changed.length === 0) return;
    if (props.onCommitBlocks) {
      props.onCommitBlocks(changed, label);
    } else {
      for (const b of changed) props.onCommitBlock(b);
    }
  }

  function applyBlockDrop(srcId: number, targetId: number, zone: DropZone) {
    const normalized = planBlockDrop(layoutRows(), props.blocks, srcId, targetId, zone);
    if (!normalized) return;
    const label = zone === "left" || zone === "right" ? "Arrange columns" : "Move block";
    commitMany(normalized, label);
  }

  function applyRowGapDrop(srcId: number, insertRowIdx: number) {
    const normalized = planRowGapDrop(layoutRows(), props.blocks, srcId, insertRowIdx);
    if (!normalized) return;
    commitMany(normalized, "Move block to row");
  }

  function applyColTailDrop(srcId: number, tgtRowIdx: number, tgtColIdx: number) {
    const normalized = planColTailDrop(layoutRows(), props.blocks, srcId, tgtRowIdx, tgtColIdx);
    if (!normalized) return;
    commitMany(normalized, "Move block into column");
  }

  function moveBlockToSection(b: ContainerBlock, sectionId: number | null) {
    if (b.kind === "section") return;
    if (sectionId === null) {
      const prevSecId = Number(cfgOf(b).section_id || 0);
      const secPos = prevSecId > 0 ? findBlockCoords(layoutRows(), prevSecId) : null;
      if (secPos) {
        applyRowGapDrop(b.id, secPos.rowIdx + 1);
        return;
      }
      const cfg = parseFlatDcf(b.config_dcf);
      delete cfg.section_id;
      props.onCommitBlock({ ...b, config_dcf: encodeFlatDcf(cfg) });
      return;
    }
    const cfg = parseFlatDcf(b.config_dcf);
    cfg.section_id = String(sectionId);
    const nextY = blocksInSection(sectionId).reduce((m, x) => Math.max(m, x.y + 1), 0);
    props.onCommitBlock({ ...b, y: nextY, config_dcf: encodeFlatDcf(cfg) });
  }

  function moveFocusedBlockVertical(b: ContainerBlock, dir: -1 | 1) {
    const parentSecId = Number(cfgOf(b).section_id || 0);
    if (parentSecId > 0 && sectionIdSet().has(parentSecId)) {
      const siblings = blocksInSection(parentSecId);
      const sIdx = siblings.findIndex((x) => x.id === b.id);
      const nextIdx = sIdx + dir;
      if (sIdx >= 0 && nextIdx >= 0 && nextIdx < siblings.length) {
        const reordered = [...siblings];
        const [moved] = reordered.splice(sIdx, 1);
        reordered.splice(nextIdx, 0, moved);
        commitMany(
          reordered.map((blk, i) => ({ ...blk, y: i })),
          "Reorder block in section",
        );
        return;
      }
      // At top/bottom edge of section -> pop right out onto a row above/below the section!
      const secPos = findBlockCoords(layoutRows(), parentSecId);
      if (secPos) {
        applyRowGapDrop(b.id, dir < 0 ? secPos.rowIdx : secPos.rowIdx + 1);
      } else {
        moveBlockToSection(b, null);
      }
      return;
    }

    const current: LayoutRow[] = cloneLayout(layoutRows());
    const pos = findBlockCoords(current, b.id);
    if (!pos) return;
    const col = current[pos.rowIdx][pos.colIdx];

    // If stacked with sibling blocks in the same column, move within that column first
    if (col.length > 1) {
      const targetStack = pos.stackIdx + dir;
      if (targetStack >= 0 && targetStack < col.length) {
        const [moved] = col.splice(pos.stackIdx, 1);
        col.splice(targetStack, 0, moved);
        commitMany(normalizeLayout(current, new Set()), "Reorder block");
        return;
      }
      // At top/bottom of column stack -> pop onto its own row above/below
      applyRowGapDrop(b.id, dir < 0 ? pos.rowIdx : pos.rowIdx + 1);
      return;
    }

    // Single block in its column of a multi-column row -> pop out onto its own full-width row above/below
    if (current[pos.rowIdx].length > 1) {
      applyRowGapDrop(b.id, dir < 0 ? pos.rowIdx : pos.rowIdx + 1);
      focusBlockById(b.id);
      return;
    }

    // Full-width single-column row -> move INTO adjacent row!
    // - If adjacent row has 1 column: split it into 2 columns with `b` in column 0!
    // - If adjacent row already has 2+ columns: enter column 0 (then Alt+→ steps across & adds another split!)
    const targetRowIdx = pos.rowIdx + dir;
    if (targetRowIdx < 0 || targetRowIdx >= current.length) return;
    const [movedRow] = current.splice(pos.rowIdx, 1);
    const movedBlock = movedRow[0][0];
    const adjTargetIdx = dir < 0 ? targetRowIdx : targetRowIdx - 1;
    const targetRow = current[adjTargetIdx];
    const rebalance = new Set<number>();
    if (targetRow.length === 1) {
      targetRow.unshift([movedBlock]);
      rebalance.add(adjTargetIdx);
      commitMany(normalizeLayout(current, rebalance), "Split row");
    } else {
      const col0 = targetRow[0];
      const nextBlk = { ...movedBlock, w: col0[0]?.w ?? movedBlock.w };
      if (dir < 0) col0.push(nextBlk);
      else col0.unshift(nextBlk);
      commitMany(normalizeLayout(current, rebalance), "Move into first column");
    }
    focusBlockById(b.id);
  }

  function moveFocusedBlockHorizontal(b: ContainerBlock, dir: -1 | 1) {
    const parentSecId = Number(cfgOf(b).section_id || 0);
    if (parentSecId > 0 && sectionIdSet().has(parentSecId)) {
      // Alt+← on a block inside a section pops it straight out of the section!
      if (dir < 0) {
        moveBlockToSection(b, null);
        focusBlockById(b.id);
      }
      return;
    }

    const current: LayoutRow[] = cloneLayout(layoutRows());
    const pos = findBlockCoords(current, b.id);
    if (!pos) return;
    const row = current[pos.rowIdx];

    // Case 1: Already in a multi-column row
    if (row.length > 1) {
      const nextCol = pos.colIdx + dir;
      if (nextCol >= 0 && nextCol < row.length) {
        if (row[pos.colIdx].length === 1) {
          // Swap column positions cleanly
          const [movedCol] = row.splice(pos.colIdx, 1);
          row.splice(nextCol, 0, movedCol);
          commitMany(normalizeLayout(current, new Set()), "Move column");
        } else {
          // Move just this stacked block into the adjacent column
          const [moved] = row[pos.colIdx].splice(pos.stackIdx, 1);
          row[nextCol].push({ ...moved, w: row[nextCol][0]?.w ?? moved.w });
          commitMany(normalizeLayout(current, new Set()), "Move block to column");
        }
        focusBlockById(b.id);
        return;
      }
      // Stacked block pushed past left/right edge -> ADD ANOTHER SPLIT COLUMN (up to 4 cols)!
      if (row[pos.colIdx].length > 1 && row.length < 4) {
        const [moved] = row[pos.colIdx].splice(pos.stackIdx, 1);
        if (dir < 0) row.unshift([moved]);
        else row.push([moved]);
        commitMany(normalizeLayout(current, new Set([pos.rowIdx])), "Add column split");
        focusBlockById(b.id);
        return;
      }
      // Otherwise un-split onto its own full-width row above/below
      applyRowGapDrop(b.id, dir < 0 ? pos.rowIdx : pos.rowIdx + 1);
      focusBlockById(b.id);
      return;
    }

    // Case 2: Full-width single-column row -> pair side-by-side with neighbor row (above, or below if row 0)
    const neighborRowIdx = pos.rowIdx > 0 ? pos.rowIdx - 1 : pos.rowIdx + 1;
    if (neighborRowIdx < 0 || neighborRowIdx >= current.length) return;
    if (current[neighborRowIdx].length >= 4) return;
    const neighborTarget =
      dir < 0
        ? current[neighborRowIdx][0]?.[0]
        : current[neighborRowIdx][current[neighborRowIdx].length - 1]?.[0];
    if (!neighborTarget) return;
    applyBlockDrop(b.id, neighborTarget.id, dir < 0 ? "left" : "right");
    focusBlockById(b.id);
  }

  function makeBlockFullWidth(b: ContainerBlock) {
    const current = layoutRows();
    const pos = findBlockCoords(current, b.id);
    if (!pos || current[pos.rowIdx].length <= 1) return;
    applyRowGapDrop(b.id, pos.rowIdx + 1);
  }

  function equalizeRowColumns(rowIdx: number) {
    const current: LayoutRow[] = cloneLayout(layoutRows());
    if (!current[rowIdx] || current[rowIdx].length <= 1) return;
    commitMany(normalizeLayout(current, new Set([rowIdx])), "Equalize column widths");
  }

  return {
    commitMany,
    applyBlockDrop,
    applyRowGapDrop,
    applyColTailDrop,
    moveBlockToSection,
    moveFocusedBlockVertical,
    moveFocusedBlockHorizontal,
    makeBlockFullWidth,
    equalizeRowColumns,
  };
}

export type LayoutActions = ReturnType<typeof createLayoutActions>;

interface LayoutActionDeps {
  props: GridCanvasProps;
  layoutRows: Accessor<LayoutRow[]>;
  cfgOf: (b: ContainerBlock) => Record<string, string>;
  sectionIdSet: Accessor<Set<number>>;
  blocksInSection: (sectionId: number) => ContainerBlock[];
  focusBlockById: (id: number | null) => void;
}
