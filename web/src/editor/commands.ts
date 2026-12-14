import type { EditorView } from "@codemirror/view";

/* ============================================================================
 * Smart Obsidian Key Commands (Bold/Italic wrap, Smart List Enter, Tab Indent)
 * ============================================================================ */

export function toggleWrapSelection(view: EditorView, marker: string): boolean {
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);
  const mLen = marker.length;
  const before = from >= mLen ? view.state.sliceDoc(from - mLen, from) : "";
  const after = to + mLen <= view.state.doc.length ? view.state.sliceDoc(to, to + mLen) : "";

  if (before === marker && after === marker) {
    view.dispatch({
      changes: [
        { from: from - mLen, to: from, insert: "" },
        { from: to, to: to + mLen, insert: "" },
      ],
      selection: { anchor: from - mLen, head: to - mLen },
    });
    return true;
  }

  view.dispatch({
    changes: { from, to, insert: `${marker}${selected}${marker}` },
    selection: { anchor: from + mLen, head: to + mLen },
  });
  return true;
}

export function handleSmartEnter(view: EditorView): boolean {
  const { main } = view.state.selection;
  if (!main.empty) return false;
  const line = view.state.doc.lineAt(main.head);
  const textBefore = line.text.slice(0, main.head - line.from);

  // Task item continuation (- [ ] / - [x])
  const taskMatch = textBefore.match(/^(\s*[-*]\s+)\[[ xX]\]\s(.*)$/);
  if (taskMatch) {
    if (taskMatch[2].trim() === "" && main.head === line.to) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: "" } });
      return true;
    }
    const prefix = `${taskMatch[1]}[ ] `;
    view.dispatch({
      changes: { from: main.head, to: main.head, insert: `\n${prefix}` },
      selection: { anchor: main.head + 1 + prefix.length },
    });
    return true;
  }

  // Bullet list continuation (- / *)
  const bulletMatch = textBefore.match(/^(\s*[-*]\s)(.*)$/);
  if (bulletMatch) {
    if (bulletMatch[2].trim() === "" && main.head === line.to) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: "" } });
      return true;
    }
    const prefix = bulletMatch[1];
    view.dispatch({
      changes: { from: main.head, to: main.head, insert: `\n${prefix}` },
      selection: { anchor: main.head + 1 + prefix.length },
    });
    return true;
  }

  // Ordered list continuation (1. )
  const numMatch = textBefore.match(/^(\s*)(\d+)(\.\s)(.*)$/);
  if (numMatch) {
    if (numMatch[4].trim() === "" && main.head === line.to) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: "" } });
      return true;
    }
    const prefix = `${numMatch[1]}${Number(numMatch[2]) + 1}${numMatch[3]}`;
    view.dispatch({
      changes: { from: main.head, to: main.head, insert: `\n${prefix}` },
      selection: { anchor: main.head + 1 + prefix.length },
    });
    return true;
  }

  // Blockquote continuation (> )
  const quoteMatch = textBefore.match(/^(\s*>\s)(.*)$/);
  if (quoteMatch) {
    if (quoteMatch[2].trim() === "" && main.head === line.to) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: "" } });
      return true;
    }
    const prefix = quoteMatch[1];
    view.dispatch({
      changes: { from: main.head, to: main.head, insert: `\n${prefix}` },
      selection: { anchor: main.head + 1 + prefix.length },
    });
    return true;
  }

  return false;
}

export function indentListLine(view: EditorView, outdent: boolean): boolean {
  const { main } = view.state.selection;
  const line = view.state.doc.lineAt(main.head);
  if (!outdent) {
    view.dispatch({
      changes: { from: line.from, to: line.from, insert: "  " },
      selection: { anchor: main.anchor + 2, head: main.head + 2 },
    });
    return true;
  }
  const m = line.text.match(/^ {1,2}/);
  if (!m) return true;
  const rm = m[0].length;
  view.dispatch({
    changes: { from: line.from, to: line.from + rm, insert: "" },
    selection: {
      anchor: Math.max(line.from, main.anchor - rm),
      head: Math.max(line.from, main.head - rm),
    },
  });
  return true;
}

export function wrapAsLink(view: EditorView): boolean {
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);
  if (/^https?:\/\//i.test(selected.trim())) {
    const label = "link";
    const insert = `[${label}](${selected.trim()})`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + 1, head: from + 1 + label.length },
    });
    return true;
  }
  const label = selected || "link";
  const insert = `[${label}](https://)`;
  const urlStart = from + label.length + 3;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: urlStart, head: urlStart + 8 },
  });
  return true;
}

export function toggleLinePrefix(view: EditorView, prefix: string): boolean {
  const { main } = view.state.selection;
  const line = view.state.doc.lineAt(main.from);
  if (line.text.startsWith(prefix)) {
    view.dispatch({
      changes: { from: line.from, to: line.from + prefix.length, insert: "" },
    });
    return true;
  }
  const existing = line.text.match(/^(#{1,6}\s+|>\s?)/);
  if (existing) {
    view.dispatch({
      changes: { from: line.from, to: line.from + existing[0].length, insert: prefix },
      selection:
        main.empty && main.head <= line.from + existing[0].length
          ? { anchor: line.from + prefix.length }
          : undefined,
    });
    return true;
  }
  view.dispatch({
    changes: { from: line.from, to: line.from, insert: prefix },
    selection:
      main.empty && main.head === line.from ? { anchor: line.from + prefix.length } : undefined,
  });
  return true;
}

export function toggleTaskLine(view: EditorView): boolean {
  const { main } = view.state.selection;
  const line = view.state.doc.lineAt(main.head);
  const taskMatch = line.text.match(/^(\s*[-*]\s+)\[([ xX])\](\s)/);
  if (taskMatch) {
    const bracketPos = line.from + taskMatch[1].length;
    const next = taskMatch[2].toLowerCase() === "x" ? "[ ]" : "[x]";
    view.dispatch({
      changes: { from: bracketPos, to: bracketPos + 3, insert: next },
    });
    return true;
  }
  const bulletMatch = line.text.match(/^(\s*[-*]\s+)/);
  if (bulletMatch) {
    const insertPos = line.from + bulletMatch[1].length;
    view.dispatch({
      changes: { from: insertPos, to: insertPos, insert: "[ ] " },
    });
    return true;
  }
  view.dispatch({
    changes: { from: line.from, to: line.from, insert: "- [ ] " },
  });
  return true;
}

export function handleSmartBackspace(view: EditorView): boolean {
  const { main } = view.state.selection;
  if (!main.empty) return false;
  const line = view.state.doc.lineAt(main.head);
  const before = line.text.slice(0, main.head - line.from);
  // Pressing Backspace right after an empty markdown block prefix clears it in one tap
  if (/^(\s*)(?:[-*]\s+\[[ xX]\]\s|[-*]\s|\d+\.\s|>\s|#{1,6}\s)$/.test(before)) {
    const indent = before.match(/^(\s*)/)?.[1] ?? "";
    view.dispatch({
      changes: { from: line.from + indent.length, to: main.head, insert: "" },
      selection: { anchor: line.from + indent.length },
    });
    return true;
  }
  return false;
}

/**
 * Alt+↑ / Alt+↓: the selected lines trade places with the line above or below, or
 * with a whole row of blocks there (`rowAt` gives the first and last line of the
 * row holding a line), so lines step past a row in one go.
 */
export function moveLinesVertically(
  view: EditorView,
  dir: -1 | 1,
  rowAt?: (line: number) => { first: number; last: number } | null,
): boolean {
  const { doc, selection } = view.state;
  const sel = selection.main;
  const startLine = doc.lineAt(sel.from);
  const endLine = doc.lineAt(sel.to > sel.from && sel.to === doc.lineAt(sel.to).from ? sel.to - 1 : sel.to);
  const blockText = doc.sliceString(startLine.from, endLine.to);
  if (dir === -1) {
    if (startLine.number <= 1) return false;
    const row = rowAt?.(startLine.number - 1);
    const prevFrom = doc.line(row ? row.first : startLine.number - 1).from;
    const prevText = doc.sliceString(prevFrom, startLine.from - 1);
    const delta = -(prevText.length + 1);
    view.dispatch({
      changes: { from: prevFrom, to: endLine.to, insert: `${blockText}\n${prevText}` },
      selection: { anchor: sel.anchor + delta, head: sel.head + delta },
      scrollIntoView: true,
    });
    return true;
  }
  if (endLine.number >= doc.lines) return false;
  const row = rowAt?.(endLine.number + 1);
  const nextTo = doc.line(row ? row.last : endLine.number + 1).to;
  const nextText = doc.sliceString(endLine.to + 1, nextTo);
  const delta = nextText.length + 1;
  view.dispatch({
    changes: { from: startLine.from, to: nextTo, insert: `${nextText}\n${blockText}` },
    selection: { anchor: sel.anchor + delta, head: sel.head + delta },
    scrollIntoView: true,
  });
  return true;
}

export function duplicateLinesDown(view: EditorView): boolean {
  const { doc, selection } = view.state;
  const sel = selection.main;
  const startLine = doc.lineAt(sel.from);
  const endLine = doc.lineAt(sel.to > sel.from && sel.to === doc.lineAt(sel.to).from ? sel.to - 1 : sel.to);
  const blockText = doc.sliceString(startLine.from, endLine.to);
  const shift = blockText.length + 1;
  view.dispatch({
    changes: { from: endLine.to, to: endLine.to, insert: `\n${blockText}` },
    selection: { anchor: sel.anchor + shift, head: sel.head + shift },
    scrollIntoView: true,
  });
  return true;
}
