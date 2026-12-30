import { EditorView, WidgetType } from "@codemirror/view";
import {
  mutateMarkdownTable,
  serializeMarkdownTable,
  type MarkdownTableAction,
  type MarkdownTableData,
  type TableAlign,
} from "../markdownHelpers";
import { appendSafeInlineDom, type LivePreviewCallbacks } from "./inlineWidgets";
import { parseTsvGrid } from "./htmlPaste";

/**
 * Applies inline Markdown formatting shortcuts (`Mod+B`, `Mod+I`, `Mod+K`)
 * inside a table cell textarea.
 */
export function applyTableCellFormatShortcut(
  value: string,
  selStart: number,
  selEnd: number,
  key: "b" | "i" | "k",
): { value: string; nextStart: number; nextEnd: number } {
  const from = Math.max(0, Math.min(value.length, Math.min(selStart, selEnd)));
  const to = Math.max(from, Math.min(value.length, Math.max(selStart, selEnd)));
  const selected = value.slice(from, to);

  if (key === "k") {
    if (/^https?:\/\//i.test(selected.trim())) {
      const label = "link";
      const insert = `[${label}](${selected.trim()})`;
      return {
        value: value.slice(0, from) + insert + value.slice(to),
        nextStart: from + 1,
        nextEnd: from + 1 + label.length,
      };
    }
    const label = selected || "link";
    const insert = `[${label}](https://)`;
    const urlStart = from + label.length + 3;
    return {
      value: value.slice(0, from) + insert + value.slice(to),
      nextStart: urlStart,
      nextEnd: urlStart + 8,
    };
  }

  const marker = key === "b" ? "**" : "*";
  const mLen = marker.length;
  const before = from >= mLen ? value.slice(from - mLen, from) : "";
  const after = to + mLen <= value.length ? value.slice(to, to + mLen) : "";

  if (before === marker && after === marker) {
    return {
      value: value.slice(0, from - mLen) + selected + value.slice(to + mLen),
      nextStart: from - mLen,
      nextEnd: to - mLen,
    };
  }

  if (selected.length >= mLen * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
    const unwrapped = selected.slice(mLen, selected.length - mLen);
    return {
      value: value.slice(0, from) + unwrapped + value.slice(to),
      nextStart: from,
      nextEnd: from + unwrapped.length,
    };
  }

  const insert = `${marker}${selected}${marker}`;
  return {
    value: value.slice(0, from) + insert + value.slice(to),
    nextStart: from + mLen,
    nextEnd: to + mLen,
  };
}

/**
 * Pastes a 2D tab-separated grid (e.g., from Excel/Sheets/TableView) starting at
 * `(startRow, startCol)` where `startRow === -1` is the header row. Automatically
 * expands rows and columns to fit. Returns `null` if `tsvText` is not tabular TSV.
 */
export function applyTsvPasteToTable(
  table: MarkdownTableData,
  startRow: number,
  startCol: number,
  tsvText: string,
): { next: MarkdownTableData; endRow: number; endCol: number } | null {
  const grid = parseTsvGrid(tsvText);
  if (!grid || grid.length === 0) return null;

  const gridCols = grid.reduce((m, r) => Math.max(m, r.length), 0);
  const colCount = Math.max(1, table.headers.length, startCol + gridCols);
  const headers = Array.from({ length: colCount }, (_, i) => table.headers[i] ?? "");
  const alignments: TableAlign[] = Array.from(
    { length: colCount },
    (_, i) => table.alignments[i] ?? "left",
  );
  const rows = table.rows.map((r) => Array.from({ length: colCount }, (_, i) => r[i] ?? ""));

  const neededBodyRows = Math.max(rows.length, startRow + grid.length);
  while (rows.length < neededBodyRows) {
    rows.push(Array.from({ length: colCount }, () => ""));
  }

  let endRow = startRow;
  let endCol = startCol;
  for (let r = 0; r < grid.length; r++) {
    const targetRow = startRow + r;
    const gRow = grid[r];
    for (let c = 0; c < gRow.length; c++) {
      const targetCol = startCol + c;
      const cellVal = gRow[c].replace(/\r\n?/g, "\n").replace(/\n/g, "<br>").trim();
      if (targetRow === -1) {
        headers[targetCol] = cellVal;
      } else if (targetRow >= 0 && targetRow < rows.length) {
        rows[targetRow][targetCol] = cellVal;
      }
      endRow = targetRow;
      endCol = targetCol;
    }
  }

  return {
    next: { headers, alignments, rows },
    endRow,
    endCol,
  };
}

// Live Preview table widget: renders a GFM pipe table as an editable grid and
// writes edits back to the Markdown source.

type PendingTableFocus = {
  tableFrom: number;
  row: number;
  col: number;
  selectAll?: boolean;
};

let pendingTableFocus: PendingTableFocus | null = null;
const pendingTableFocusByView = new WeakMap<EditorView, PendingTableFocus>();

/** Lets the slash menu ask the next rendered table to focus a cell. */
export function setPendingTableFocus(next: PendingTableFocus | null) {
  pendingTableFocus = next;
}

function renderTableCellInlineDom(
  el: HTMLElement,
  raw: string,
  opts: LivePreviewCallbacks,
) {
  el.textContent = "";
  const parts = raw.split(/<br\s*\/?>/gi);
  parts.forEach((part, idx) => {
    if (idx > 0) el.appendChild(document.createElement("br"));
    if (part) appendSafeInlineDom(el, part, opts);
  });
  if (!raw.trim()) {
    const empty = document.createElement("span");
    empty.className = "md-tbl-placeholder";
    empty.textContent = "\u00a0";
    el.appendChild(empty);
  }
}

const widgetCleanupMap = new WeakMap<HTMLElement, () => void>();

export class MarkdownTableWidget extends WidgetType {
  constructor(
    readonly headers: string[],
    readonly alignments: TableAlign[],
    readonly rows: string[][],
    readonly tableFrom: number,
    readonly tableTo: number,
    readonly opts: LivePreviewCallbacks,
  ) {
    super();
  }
  eq(other: MarkdownTableWidget) {
    if (
      other.tableTo - other.tableFrom !== this.tableTo - this.tableFrom ||
      other.headers.length !== this.headers.length ||
      other.rows.length !== this.rows.length
    ) {
      return false;
    }
    for (let i = 0; i < this.headers.length; i++) {
      if (this.headers[i] !== other.headers[i] || this.alignments[i] !== other.alignments[i]) {
        return false;
      }
    }
    for (let r = 0; r < this.rows.length; r++) {
      const a = this.rows[r];
      const b = other.rows[r];
      if (a.length !== b.length) return false;
      for (let c = 0; c < a.length; c++) {
        if (a[c] !== b[c]) return false;
      }
    }
    return true;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "md-table-wrap cm-md-table-widget md-edit-table-wrap";

    const data: MarkdownTableData = {
      headers: [...this.headers],
      alignments: [...this.alignments],
      rows: this.rows.map((r) => [...r]),
    };
    const initialFrom = this.tableFrom;
    const tableLen = this.tableTo - this.tableFrom;
    const opts = this.opts;

    const gap = document.createElement("div");
    gap.className = "cm-block-gap cm-table-gap";
    gap.appendChild(wrap);

    const liveBounds = () => {
      const from = gap.isConnected ? view.posAtDOM(gap) : initialFrom;
      const to = Math.min(from + tableLen, view.state.doc.length);
      return { from, to };
    };

    let openMenuEl: HTMLElement | null = null;
    let menuDismissHandler: ((ev: MouseEvent) => void) | null = null;
    const closeMenu = () => {
      if (openMenuEl) {
        openMenuEl.remove();
        openMenuEl = null;
      }
      if (menuDismissHandler) {
        if (typeof document !== "undefined") {
          document.removeEventListener("mousedown", menuDismissHandler, true);
        }
        menuDismissHandler = null;
      }
    };
    let destroyed = false;
    widgetCleanupMap.set(gap, () => {
      destroyed = true;
      closeMenu();
    });

    const commitData = (
      next: MarkdownTableData,
      focusTarget?: { row: number; col: number; selectAll?: boolean } | null,
    ) => {
      closeMenu();
      const { from, to } = liveBounds();
      const nextMd = serializeMarkdownTable(next.headers, next.alignments, next.rows);
      const currentSlice = view.state.sliceDoc(from, to);
      if (nextMd === currentSlice) {
        if (focusTarget) {
          activateCell(focusTarget.row, focusTarget.col, focusTarget.selectAll);
        }
        return;
      }
      if (focusTarget) {
        pendingTableFocusByView.set(view, { tableFrom: from, ...focusTarget });
      } else {
        pendingTableFocusByView.delete(view);
      }
      view.dispatch({
        changes: { from, to, insert: nextMd },
      });
    };

    const applyAction = (
      action: MarkdownTableAction,
      focusTarget?: { row: number; col: number; selectAll?: boolean } | null,
    ) => {
      const next = mutateMarkdownTable(data, action);
      commitData(next, focusTarget);
    };

    const exitToEditor = (where: "above" | "below") => {
      closeMenu();
      const { from, to } = liveBounds();
      const docLen = view.state.doc.length;
      const targetPos =
        where === "above" ? Math.max(0, from - 1) : Math.min(docLen, to + 1);
      view.dispatch({ selection: { anchor: targetPos } });
      try {
        view.contentDOM.focus({ preventScroll: true });
      } catch {
        view.focus();
      }
    };

    // Floating hover tools (raw Markdown toggle)
    const tools = document.createElement("div");
    tools.className = "md-edit-table-tools";
    const rawBtn = document.createElement("button");
    rawBtn.type = "button";
    rawBtn.className = "md-edit-table-tool-btn";
    rawBtn.title = "Edit raw Markdown pipes";
    rawBtn.textContent = "</>";
    rawBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
      view.dispatch({ selection: { anchor: liveBounds().from } });
      view.focus();
    });
    tools.appendChild(rawBtn);
    wrap.appendChild(tools);

    const gridRow = document.createElement("div");
    gridRow.className = "md-edit-table-grid";

    const table = document.createElement("table");
    table.className = "md-table md-edit-table";

    const cellEls = new Map<string, HTMLElement>();
    const cellKey = (r: number, c: number) => `${r}:${c}`;

    let activeEditor: {
      row: number;
      col: number;
      ta: HTMLTextAreaElement;
      cellEl: HTMLElement;
      committed: boolean;
    } | null = null;

    const getCellRaw = (r: number, c: number): string =>
      r === -1 ? (data.headers[c] ?? "") : (data.rows[r]?.[c] ?? "");

    const finishActiveEditor = (
      save: boolean,
      nextFocus?: { row: number; col: number; selectAll?: boolean } | null,
    ) => {
      const cur = activeEditor;
      if (!cur || cur.committed) return;
      cur.committed = true;
      activeEditor = null;
      const nextVal = cur.ta.value.replace(/\r\n?/g, "\n").replace(/\n/g, "<br>").trim();
      const prevVal = getCellRaw(cur.row, cur.col);
      cur.cellEl.classList.remove("editing");
      if (!save) {
        renderTableCellInlineDom(cur.cellEl, prevVal, opts);
        return;
      }
      if (nextVal !== prevVal) {
        if (cur.row === -1) data.headers[cur.col] = nextVal;
        else if (data.rows[cur.row]) data.rows[cur.row][cur.col] = nextVal;
        renderTableCellInlineDom(cur.cellEl, nextVal, opts);
        commitData(data, nextFocus);
      } else {
        renderTableCellInlineDom(cur.cellEl, prevVal, opts);
        if (nextFocus) {
          activateCell(nextFocus.row, nextFocus.col, nextFocus.selectAll);
        }
      }
    };

    const activateCell = (row: number, col: number, selectAll = false) => {
      if (activeEditor && activeEditor.row === row && activeEditor.col === col) {
        activeEditor.ta.focus();
        return;
      }
      if (activeEditor) finishActiveEditor(true, null);
      const cellEl = cellEls.get(cellKey(row, col));
      if (!cellEl) return;
      closeMenu();

      const raw = getCellRaw(row, col);
      const editableText = raw.replace(/<br\s*\/?>/gi, "\n");
      cellEl.textContent = "";
      cellEl.classList.add("editing");

      const ta = document.createElement("textarea");
      ta.className = "md-tbl-editor";
      ta.rows = 1;
      ta.value = editableText;
      ta.style.textAlign = data.alignments[col] ?? "left";
      const autoSize = () => {
        ta.style.height = "auto";
        ta.style.height = `${Math.max(20, ta.scrollHeight)}px`;
      };
      ta.addEventListener("input", autoSize);

      ta.addEventListener("keydown", (e) => {
        const mod = e.metaKey || e.ctrlKey;
        const lowKey = e.key.toLowerCase();
        if (mod && !e.altKey && lowKey === "s") {
          // Commit current cell edit and let Mod+S propagate to save without stopping propagation.
          e.preventDefault();
          finishActiveEditor(true, { row, col });
          opts.onDocMutateSave?.(view.state.doc.toString());
          return;
        }
        if (mod && !e.altKey && !e.shiftKey && (lowKey === "b" || lowKey === "i" || lowKey === "k")) {
          e.preventDefault();
          e.stopPropagation();
          const res = applyTableCellFormatShortcut(
            ta.value,
            ta.selectionStart ?? 0,
            ta.selectionEnd ?? 0,
            lowKey,
          );
          ta.value = res.value;
          ta.setSelectionRange?.(res.nextStart, res.nextEnd);
          autoSize();
          return;
        }
        e.stopPropagation();
        const colCount = data.headers.length;
        const rowCount = data.rows.length;
        if (e.key === "Tab") {
          e.preventDefault();
          const dir = e.shiftKey ? -1 : 1;
          let nr = row;
          let nc = col + dir;
          if (nc >= colCount) {
            nc = 0;
            nr += 1;
          } else if (nc < 0) {
            nc = colCount - 1;
            nr -= 1;
          }
          if (nr >= rowCount) {
            // Tab past last cell appends a new row
            const val = ta.value.replace(/\r\n?/g, "\n").replace(/\n/g, "<br>").trim();
            if (activeEditor) activeEditor.committed = true;
            activeEditor = null;
            let next = mutateMarkdownTable(data, { kind: "setCell", row, col, value: val });
            next = mutateMarkdownTable(next, { kind: "insertRow", at: rowCount });
            commitData(next, { row: rowCount, col: 0 });
            return;
          }
          if (nr < -1) {
            finishActiveEditor(true, null);
            exitToEditor("above");
            return;
          }
          finishActiveEditor(true, { row: nr, col: nc });
          return;
        }
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          const nr = row + 1;
          if (nr >= rowCount) {
            const val = ta.value.replace(/\r\n?/g, "\n").replace(/\n/g, "<br>").trim();
            if (activeEditor) activeEditor.committed = true;
            activeEditor = null;
            let next = mutateMarkdownTable(data, { kind: "setCell", row, col, value: val });
            next = mutateMarkdownTable(next, { kind: "insertRow", at: rowCount });
            commitData(next, { row: rowCount, col });
            return;
          }
          finishActiveEditor(true, { row: nr, col });
          return;
        }
        if (e.key === "ArrowUp") {
          const beforeCaret = ta.value.slice(0, ta.selectionStart ?? 0);
          if (!beforeCaret.includes("\n")) {
            e.preventDefault();
            if (row > -1) finishActiveEditor(true, { row: row - 1, col });
            else {
              finishActiveEditor(true, null);
              exitToEditor("above");
            }
          }
          return;
        }
        if (e.key === "ArrowDown") {
          const afterCaret = ta.value.slice(ta.selectionEnd ?? ta.value.length);
          if (!afterCaret.includes("\n")) {
            e.preventDefault();
            if (row < rowCount - 1) finishActiveEditor(true, { row: row + 1, col });
            else {
              finishActiveEditor(true, null);
              exitToEditor("below");
            }
          }
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          finishActiveEditor(false, null);
          exitToEditor("below");
        }
      });

      ta.addEventListener("paste", (e) => {
        const plain = e.clipboardData?.getData("text/plain") ?? "";
        const pasted = applyTsvPasteToTable(data, row, col, plain);
        if (!pasted) return;
        e.preventDefault();
        e.stopPropagation();
        if (activeEditor) activeEditor.committed = true;
        activeEditor = null;
        commitData(pasted.next, { row: pasted.endRow, col: pasted.endCol });
      });

      ta.addEventListener("blur", () => {
        finishActiveEditor(true, null);
      });

      cellEl.appendChild(ta);
      activeEditor = { row, col, ta, cellEl, committed: false };
      autoSize();
      try {
        ta.focus({ preventScroll: true });
      } catch {
        ta.focus();
      }
      if (selectAll) {
        ta.select();
      } else {
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    };

    const showFloatingMenu = (
      anchorBtn: HTMLElement,
      items: Array<{
        label: string;
        danger?: boolean;
        disabled?: boolean;
        sep?: boolean;
        run?: () => void;
      }>,
    ) => {
      closeMenu();
      const menu = document.createElement("div");
      menu.className = "md-tbl-menu";
      for (const it of items) {
        if (it.sep) {
          const hr = document.createElement("div");
          hr.className = "md-tbl-menu-sep";
          menu.appendChild(hr);
          continue;
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = it.danger
          ? "md-tbl-menu-item danger"
          : "md-tbl-menu-item";
        btn.textContent = it.label;
        btn.disabled = Boolean(it.disabled);
        btn.addEventListener("mousedown", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (it.disabled) return;
          closeMenu();
          it.run?.();
        });
        menu.appendChild(btn);
      }
      wrap.appendChild(menu);
      const wRect = wrap.getBoundingClientRect();
      const bRect = anchorBtn.getBoundingClientRect();
      menu.style.left = `${Math.max(4, bRect.left - wRect.left)}px`;
      menu.style.top = `${bRect.bottom - wRect.top + 4}px`;
      openMenuEl = menu;
      menuDismissHandler = (ev: MouseEvent) => {
        if (!menu.contains(ev.target as Node) && ev.target !== anchorBtn) {
          closeMenu();
        }
      };
      document.addEventListener("mousedown", menuDismissHandler, true);
    };

    // Header row
    const thead = document.createElement("thead");
    const htr = document.createElement("tr");
    const cornerTh = document.createElement("th");
    cornerTh.className = "md-tbl-row-gutter corner";
    htr.appendChild(cornerTh);

    data.headers.forEach((h, cIdx) => {
      const th = document.createElement("th");
      th.className = "md-tbl-th";
      th.style.textAlign = data.alignments[cIdx] ?? "left";

      const colMenuBtn = document.createElement("button");
      colMenuBtn.type = "button";
      colMenuBtn.className = "md-tbl-col-menu-btn";
      colMenuBtn.title = "Column options";
      colMenuBtn.textContent = "⋯";
      colMenuBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (activeEditor) finishActiveEditor(true, null);
        showFloatingMenu(colMenuBtn, [
          {
            label: `${data.alignments[cIdx] === "left" ? "✓ " : ""}Align left`,
            run: () => applyAction({ kind: "setAlign", col: cIdx, align: "left" }),
          },
          {
            label: `${data.alignments[cIdx] === "center" ? "✓ " : ""}Align center`,
            run: () => applyAction({ kind: "setAlign", col: cIdx, align: "center" }),
          },
          {
            label: `${data.alignments[cIdx] === "right" ? "✓ " : ""}Align right`,
            run: () => applyAction({ kind: "setAlign", col: cIdx, align: "right" }),
          },
          { label: "", sep: true },
          {
            label: "← Insert column left",
            run: () => applyAction({ kind: "insertCol", at: cIdx }, { row: -1, col: cIdx }),
          },
          {
            label: "Insert column right →",
            run: () =>
              applyAction({ kind: "insertCol", at: cIdx + 1 }, { row: -1, col: cIdx + 1 }),
          },
          {
            label: "← Move column left",
            disabled: cIdx === 0,
            run: () => applyAction({ kind: "moveCol", col: cIdx, delta: -1 }),
          },
          {
            label: "Move column right →",
            disabled: cIdx >= data.headers.length - 1,
            run: () => applyAction({ kind: "moveCol", col: cIdx, delta: 1 }),
          },
          { label: "", sep: true },
          {
            label: "✕ Delete column",
            danger: true,
            disabled: data.headers.length <= 1,
            run: () => applyAction({ kind: "deleteCol", col: cIdx }),
          },
        ]);
      });
      th.appendChild(colMenuBtn);

      const cell = document.createElement("div");
      cell.className = "md-tbl-cell";
      renderTableCellInlineDom(cell, h, opts);
      cell.addEventListener("mousedown", (e) => {
        if ((e.target as HTMLElement | null)?.closest("a, button")) return;
        e.preventDefault();
        e.stopPropagation();
        activateCell(-1, cIdx);
      });
      th.appendChild(cell);
      cellEls.set(cellKey(-1, cIdx), cell);
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    table.appendChild(thead);

    // Body rows
    const tbody = document.createElement("tbody");
    data.rows.forEach((row, rIdx) => {
      const tr = document.createElement("tr");
      const gutterTd = document.createElement("td");
      gutterTd.className = "md-tbl-row-gutter";
      const rowMenuBtn = document.createElement("button");
      rowMenuBtn.type = "button";
      rowMenuBtn.className = "md-tbl-row-menu-btn";
      rowMenuBtn.title = "Row options";
      rowMenuBtn.textContent = "⋮";
      rowMenuBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (activeEditor) finishActiveEditor(true, null);
        showFloatingMenu(rowMenuBtn, [
          {
            label: "↑ Insert row above",
            run: () => applyAction({ kind: "insertRow", at: rIdx }, { row: rIdx, col: 0 }),
          },
          {
            label: "↓ Insert row below",
            run: () => applyAction({ kind: "insertRow", at: rIdx + 1 }, { row: rIdx + 1, col: 0 }),
          },
          {
            label: "↑ Move row up",
            disabled: rIdx === 0,
            run: () => applyAction({ kind: "moveRow", row: rIdx, delta: -1 }),
          },
          {
            label: "↓ Move row down",
            disabled: rIdx >= data.rows.length - 1,
            run: () => applyAction({ kind: "moveRow", row: rIdx, delta: 1 }),
          },
          {
            label: "⧉ Duplicate row",
            run: () => applyAction({ kind: "duplicateRow", row: rIdx }, { row: rIdx + 1, col: 0 }),
          },
          { label: "", sep: true },
          {
            label: "✕ Delete row",
            danger: true,
            disabled: data.rows.length <= 1,
            run: () => applyAction({ kind: "deleteRow", row: rIdx }),
          },
        ]);
      });
      gutterTd.appendChild(rowMenuBtn);
      tr.appendChild(gutterTd);

      row.forEach((cellVal, cIdx) => {
        const td = document.createElement("td");
        td.className = "md-tbl-td";
        td.style.textAlign = data.alignments[cIdx] ?? "left";
        const cell = document.createElement("div");
        cell.className = "md-tbl-cell";
        renderTableCellInlineDom(cell, cellVal, opts);
        cell.addEventListener("mousedown", (e) => {
          if ((e.target as HTMLElement | null)?.closest("a, button")) return;
          e.preventDefault();
          e.stopPropagation();
          activateCell(rIdx, cIdx);
        });
        td.appendChild(cell);
        cellEls.set(cellKey(rIdx, cIdx), cell);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    gridRow.appendChild(table);

    // Right-edge + column button
    const addColBtn = document.createElement("button");
    addColBtn.type = "button";
    addColBtn.className = "md-tbl-add-col";
    addColBtn.title = "Add column";
    addColBtn.textContent = "+";
    addColBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeEditor) finishActiveEditor(true, null);
      applyAction(
        { kind: "insertCol", at: data.headers.length },
        { row: -1, col: data.headers.length },
      );
    });
    gridRow.appendChild(addColBtn);
    wrap.appendChild(gridRow);

    // Bottom-edge + row button
    const addRowBtn = document.createElement("button");
    addRowBtn.type = "button";
    addRowBtn.className = "md-tbl-add-row";
    addRowBtn.title = "Add row";
    addRowBtn.textContent = "+";
    addRowBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeEditor) finishActiveEditor(true, null);
      applyAction({ kind: "insertRow", at: data.rows.length }, { row: data.rows.length, col: 0 });
    });
    wrap.appendChild(addRowBtn);

    const viewPending = pendingTableFocusByView.get(view);
    if (viewPending && viewPending.tableFrom === initialFrom) {
      pendingTableFocusByView.delete(view);
      queueMicrotask(() => {
        if (!destroyed && typeof document !== "undefined") {
          activateCell(viewPending.row, viewPending.col, viewPending.selectAll);
        }
      });
    } else if (pendingTableFocus && pendingTableFocus.tableFrom === initialFrom) {
      const target = pendingTableFocus;
      pendingTableFocus = null;
      queueMicrotask(() => {
        if (!destroyed && typeof document !== "undefined") {
          activateCell(target.row, target.col, target.selectAll);
        }
      });
    }

    return gap;
  }
  override destroy(dom: HTMLElement) {
    const cleanup = widgetCleanupMap.get(dom);
    if (cleanup) {
      cleanup();
      widgetCleanupMap.delete(dom);
    }
  }
  ignoreEvent() {
    return true;
  }
}
