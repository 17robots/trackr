import type { EditorView } from "@codemirror/view";
import { BLOCK_ID_TAIL_RE, generateBlockId, type NotionColorName } from "../markdownHelpers";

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

  if (selected.length >= mLen * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
    const unwrapped = selected.slice(mLen, selected.length - mLen);
    view.dispatch({
      changes: { from, to, insert: unwrapped },
      selection: { anchor: from, head: from + unwrapped.length },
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

function selectedLineRange(view: EditorView): { startNum: number; endNum: number } {
  const { doc, selection } = view.state;
  const main = selection.main;
  const startLine = doc.lineAt(main.from);
  const endPos =
    !main.empty && main.to > main.from && doc.lineAt(main.to).from === main.to
      ? main.to - 1
      : main.to;
  const endLine = doc.lineAt(endPos);
  return { startNum: startLine.number, endNum: endLine.number };
}

export function indentListLine(view: EditorView, outdent: boolean): boolean {
  const { doc, selection } = view.state;
  const main = selection.main;
  const { startNum, endNum } = selectedLineRange(view);
  const reversed = main.anchor > main.head;

  if (!outdent) {
    const changes: { from: number; to: number; insert: string }[] = [];
    let totalAdded = 0;
    for (let n = startNum; n <= endNum; n++) {
      const line = doc.line(n);
      changes.push({ from: line.from, to: line.from, insert: "  " });
      totalAdded += 2;
    }
    const startLine = doc.line(startNum);
    let newFrom: number;
    let newTo: number;
    if (main.empty) {
      newFrom = main.from + 2;
      newTo = main.to + 2;
    } else {
      const keepStartAtLineEdge = startNum < endNum && main.from === startLine.from;
      newFrom = keepStartAtLineEdge ? main.from : main.from + 2;
      newTo = main.to + totalAdded;
    }
    view.dispatch({
      changes,
      selection: {
        anchor: reversed ? newTo : newFrom,
        head: reversed ? newFrom : newTo,
      },
    });
    return true;
  }

  const changes: { from: number; to: number; insert: string }[] = [];
  const removedByLine = new Map<number, number>();
  let totalRemoved = 0;
  for (let n = startNum; n <= endNum; n++) {
    const line = doc.line(n);
    const m = line.text.match(/^(?:\t| {1,2})/);
    if (!m) continue;
    const rm = m[0].length;
    changes.push({ from: line.from, to: line.from + rm, insert: "" });
    removedByLine.set(n, rm);
    totalRemoved += rm;
  }
  if (changes.length === 0) return true;

  const mapPos = (pos: number): number => {
    const ln = doc.lineAt(pos);
    let removedBefore = 0;
    for (let n = startNum; n < ln.number; n++) {
      removedBefore += removedByLine.get(n) ?? 0;
    }
    const rmOnLine = removedByLine.get(ln.number) ?? 0;
    const col = pos - ln.from;
    return ln.from - removedBefore + Math.max(0, col - rmOnLine);
  };

  const newFrom = mapPos(main.from);
  const newTo = main.empty
    ? newFrom
    : doc.lineAt(main.to).number > endNum
      ? main.to - totalRemoved
      : mapPos(main.to);

  view.dispatch({
    changes,
    selection: {
      anchor: reversed ? newTo : newFrom,
      head: reversed ? newFrom : newTo,
    },
  });
  return true;
}

export function outdentListLine(view: EditorView): boolean {
  return indentListLine(view, true);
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
  const { doc } = view.state;
  const { startNum, endNum } = selectedLineRange(view);

  if (startNum === endNum) {
    const line = doc.line(startNum);
    const taskMatch = line.text.match(/^(\s*[-*+]\s+)\[([ xX])\](\s|$)/);
    if (taskMatch) {
      const bracketPos = line.from + taskMatch[1].length;
      const next = taskMatch[2].toLowerCase() === "x" ? "[ ]" : "[x]";
      view.dispatch({
        changes: { from: bracketPos, to: bracketPos + 3, insert: next },
      });
      return true;
    }
    const bulletMatch = line.text.match(/^(\s*[-*+]\s+)/);
    if (bulletMatch) {
      const insertPos = line.from + bulletMatch[1].length;
      view.dispatch({
        changes: { from: insertPos, to: insertPos, insert: "[ ] " },
      });
      return true;
    }
    const indent = line.text.match(/^(\s*)/)?.[1] ?? "";
    view.dispatch({
      changes: { from: line.from + indent.length, to: line.from + indent.length, insert: "- [ ] " },
    });
    return true;
  }

  const lines = [];
  for (let n = startNum; n <= endNum; n++) lines.push(doc.line(n));
  const nonBlank = lines.filter((l) => l.text.trim().length > 0);
  const targets = nonBlank.length > 0 ? nonBlank : lines;

  const taskRe = /^(\s*[-*+]\s+)\[([ xX])\](\s|$)/;
  const bulletRe = /^(\s*[-*+]\s+)/;
  const parsed = targets.map((line) => ({
    line,
    task: line.text.match(taskRe),
    bullet: line.text.match(bulletRe),
  }));

  const allTasks = parsed.every((p) => p.task !== null);
  const allChecked = allTasks && parsed.every((p) => p.task![2].toLowerCase() === "x");
  const changes: { from: number; to: number; insert: string }[] = [];

  if (allTasks) {
    const nextBox = allChecked ? "[ ]" : "[x]";
    for (const p of parsed) {
      const bracketPos = p.line.from + p.task![1].length;
      changes.push({ from: bracketPos, to: bracketPos + 3, insert: nextBox });
    }
  } else {
    for (const p of parsed) {
      if (p.task) continue;
      if (p.bullet) {
        const insertPos = p.line.from + p.bullet[1].length;
        changes.push({ from: insertPos, to: insertPos, insert: "[ ] " });
      } else {
        const indent = p.line.text.match(/^(\s*)/)?.[1] ?? "";
        changes.push({
          from: p.line.from + indent.length,
          to: p.line.from + indent.length,
          insert: "- [ ] ",
        });
      }
    }
  }

  if (changes.length > 0) {
    view.dispatch({ changes });
  }
  return true;
}

const LINE_COMMENT_RE = /^(\s*)%%\s?(.*?)\s?%%(\s*)$/;

/**
 * Toggles Obsidian `%% ... %%` comments:
 * - Single-line non-empty selection: wraps/unwraps the selected range.
 * - Multi-line selection: wraps/unwraps every non-blank selected line.
 * - Empty selection (cursor only): wraps/unwraps the current line.
 */
export function toggleCommentLine(view: EditorView): boolean {
  const { doc, selection } = view.state;
  const main = selection.main;
  const { startNum, endNum } = selectedLineRange(view);

  // 1. Single-line non-empty selection: inline wrap/unwrap
  if (!main.empty && startNum === endNum) {
    const { from, to } = main;
    const selected = doc.sliceString(from, to);
    const innerMatch = selected.match(/^%%\s?([\s\S]*?)\s?%%$/);
    if (innerMatch) {
      const unwrapped = innerMatch[1];
      view.dispatch({
        changes: { from, to, insert: unwrapped },
        selection: { anchor: from, head: from + unwrapped.length },
      });
      return true;
    }
    const before3 = from >= 3 ? doc.sliceString(from - 3, from) : "";
    const after3 = to + 3 <= doc.length ? doc.sliceString(to, to + 3) : "";
    if (before3 === "%% " && after3 === " %%") {
      view.dispatch({
        changes: [
          { from: from - 3, to: from, insert: "" },
          { from: to, to: to + 3, insert: "" },
        ],
        selection: { anchor: from - 3, head: to - 3 },
      });
      return true;
    }
    const before2 = from >= 2 ? doc.sliceString(from - 2, from) : "";
    const after2 = to + 2 <= doc.length ? doc.sliceString(to, to + 2) : "";
    if (before2 === "%%" && after2 === "%%") {
      view.dispatch({
        changes: [
          { from: from - 2, to: from, insert: "" },
          { from: to, to: to + 2, insert: "" },
        ],
        selection: { anchor: from - 2, head: to - 2 },
      });
      return true;
    }
    view.dispatch({
      changes: { from, to, insert: `%% ${selected} %%` },
      selection: { anchor: from + 3, head: to + 3 },
    });
    return true;
  }

  // 2. Empty selection (cursor on single line)
  if (main.empty) {
    const line = doc.line(startNum);
    if (line.text.trim().length === 0) {
      const indent = line.text;
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: `${indent}%%  %%` },
        selection: { anchor: line.from + indent.length + 3 },
      });
      return true;
    }
    const cm = line.text.match(LINE_COMMENT_RE);
    if (cm) {
      const unwrapped = `${cm[1]}${cm[2]}${cm[3]}`;
      const prefixRemoved = line.text.indexOf("%%") >= 0
        ? (line.text.slice(cm[1].length).startsWith("%% ") ? 3 : 2)
        : 0;
      const nextPos = Math.max(
        line.from + cm[1].length,
        Math.min(line.from + unwrapped.length, main.head - prefixRemoved),
      );
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: unwrapped },
        selection: { anchor: nextPos },
      });
      return true;
    }
    const indent = line.text.match(/^(\s*)/)?.[1] ?? "";
    const body = line.text.slice(indent.length);
    const wrapped = `${indent}%% ${body} %%`;
    const nextPos = main.head >= line.from + indent.length ? main.head + 3 : main.head;
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: wrapped },
      selection: { anchor: nextPos },
    });
    return true;
  }

  // 3. Multi-line selection
  const lines = [];
  for (let n = startNum; n <= endNum; n++) lines.push(doc.line(n));
  const nonBlank = lines.filter((l) => l.text.trim().length > 0);
  const targets = nonBlank.length > 0 ? nonBlank : lines;
  const allCommented = targets.every((l) => LINE_COMMENT_RE.test(l.text));

  const changes: { from: number; to: number; insert: string }[] = [];
  for (const line of targets) {
    if (allCommented) {
      const cm = line.text.match(LINE_COMMENT_RE);
      if (cm) {
        changes.push({ from: line.from, to: line.to, insert: `${cm[1]}${cm[2]}${cm[3]}` });
      }
    } else if (!LINE_COMMENT_RE.test(line.text)) {
      const indent = line.text.match(/^(\s*)/)?.[1] ?? "";
      const body = line.text.slice(indent.length);
      changes.push({ from: line.from, to: line.to, insert: `${indent}%% ${body} %%` });
    }
  }
  if (changes.length > 0) {
    view.dispatch({ changes });
  }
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

export type BlockTurnTarget =
  | "text"
  | "h1"
  | "h2"
  | "h3"
  | "todo"
  | "bullet"
  | "numbered"
  | "quote"
  | "callout"
  | "toggle"
  | "code";

const STRIP_BLOCK_PREFIX_RE =
  /^(\s*)(?:#{1,6}\s+|[-*]\s+\[[ xX]\]\s+|[-*]\s+|\d+\.\s+|>\s?(?:\[![^\]]+\][+-]?\s*)?)/;

/** Strip common markdown block prefixes while preserving indentation. */
function stripBlockLinePrefix(text: string): { indent: string; body: string } {
  const m = text.match(STRIP_BLOCK_PREFIX_RE);
  if (!m) {
    const indent = text.match(/^(\s*)/)?.[1] ?? "";
    return { indent, body: text.slice(indent.length) };
  }
  return { indent: m[1] ?? "", body: text.slice(m[0].length) };
}

/** Transform a 0-based line (or range of lines) into a target Notion-style block type. */
export function turnLineRangeInto(
  view: EditorView,
  startLine0: number,
  endLine0: number,
  target: BlockTurnTarget,
): boolean {
  const doc = view.state.doc;
  const s = Math.max(1, Math.min(doc.lines, startLine0 + 1));
  const e = Math.max(s, Math.min(doc.lines, endLine0 + 1));
  const firstLine = doc.line(s);
  const lastLine = doc.line(e);
  const lines: string[] = [];
  for (let n = s; n <= e; n++) lines.push(doc.line(n).text);

  let next = "";
  if (target === "code") {
    const stripped = lines.map((l) => stripBlockLinePrefix(l).body).join("\n");
    next = `\`\`\`\n${stripped}\n\`\`\``;
  } else if (target === "callout") {
    const body = lines.map((l) => `> ${stripBlockLinePrefix(l).body}`).join("\n");
    next = `> [!note]\n${body}`;
  } else if (target === "toggle") {
    const firstBody = stripBlockLinePrefix(lines[0]).body || "Toggle";
    const rest = lines.slice(1).map((l) => stripBlockLinePrefix(l).body).join("\n");
    next = `<details open>\n<summary>${firstBody}</summary>\n\n${rest}\n</details>`;
  } else {
    const prefixFor = (idx: number): string => {
      switch (target) {
        case "text":
          return "";
        case "h1":
          return "# ";
        case "h2":
          return "## ";
        case "h3":
          return "### ";
        case "todo":
          return "- [ ] ";
        case "bullet":
          return "- ";
        case "numbered":
          return `${idx + 1}. `;
        case "quote":
          return "> ";
      }
    };
    next = lines
      .map((l, idx) => {
        const { indent, body } = stripBlockLinePrefix(l);
        return `${indent}${prefixFor(idx)}${body}`;
      })
      .join("\n");
  }

  view.dispatch({
    changes: { from: firstLine.from, to: lastLine.to, insert: next },
    selection: { anchor: firstLine.from + next.length },
    scrollIntoView: true,
  });
  view.focus();
  return true;
}

/** Apply or clear a Notion-style inline text color (`{c:red}...{/c}`) or highlight (`{bg:yellow}...{/bg}`). */
export function applyInlineColor(
  view: EditorView,
  kind: "c" | "bg",
  color: NotionColorName | "default",
  lineRange0?: { start: number; end: number },
): boolean {
  const doc = view.state.doc;
  let from: number;
  let to: number;
  if (lineRange0) {
    const s = Math.max(1, Math.min(doc.lines, lineRange0.start + 1));
    const e = Math.max(s, Math.min(doc.lines, lineRange0.end + 1));
    const first = doc.line(s);
    const last = doc.line(e);
    const prefixMatch = first.text.match(STRIP_BLOCK_PREFIX_RE);
    from = first.from + (prefixMatch ? prefixMatch[0].length : 0);
    to = last.to;
  } else {
    const sel = view.state.selection.main;
    if (sel.empty) {
      const line = doc.lineAt(sel.head);
      const prefixMatch = line.text.match(STRIP_BLOCK_PREFIX_RE);
      from = line.from + (prefixMatch ? prefixMatch[0].length : 0);
      to = line.to;
    } else {
      from = sel.from;
      to = sel.to;
    }
  }
  if (to <= from) return false;
  const selected = doc.sliceString(from, to);
  const tagRe = new RegExp(`^\\{${kind}:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\\}([\\s\\S]*)\\{\\/${kind}\\}$`);
  const innerRe = new RegExp(`\\{${kind}:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\\}([\\s\\S]*?)\\{\\/${kind}\\}`, "g");
  const outerClose = `{/${kind}}`;
  const beforeSlice = doc.sliceString(Math.max(0, from - 14), from);
  const afterSlice = doc.sliceString(to, Math.min(doc.length, to + outerClose.length));
  const outerOpenMatch = beforeSlice.match(new RegExp(`\\{${kind}:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\\}$`));

  // If the cursor selection is right inside an existing `{c:...}...{/c}` wrapper, replace the wrapper itself.
  if (outerOpenMatch && afterSlice === outerClose) {
    const wrapFrom = from - outerOpenMatch[0].length;
    const wrapTo = to + outerClose.length;
    const clean = selected.replace(innerRe, "$1");
    const insert = color === "default" ? clean : `{${kind}:${color}}${clean}{/${kind}}`;
    const innerStart = color === "default" ? wrapFrom : wrapFrom + `{${kind}:${color}}`.length;
    view.dispatch({
      changes: { from: wrapFrom, to: wrapTo, insert },
      selection: { anchor: innerStart, head: innerStart + clean.length },
    });
    return true;
  }

  const stripped = (tagRe.exec(selected)?.[1] ?? selected).replace(innerRe, "$1");
  const insert = color === "default" ? stripped : `{${kind}:${color}}${stripped}{/${kind}}`;
  const innerStart = color === "default" ? from : from + `{${kind}:${color}}`.length;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: innerStart, head: innerStart + stripped.length },
  });
  return true;
}

/** Duplicate a 0-based line range right below itself. */
export function duplicateLineRange(view: EditorView, startLine0: number, endLine0: number): boolean {
  const doc = view.state.doc;
  const s = Math.max(1, Math.min(doc.lines, startLine0 + 1));
  const e = Math.max(s, Math.min(doc.lines, endLine0 + 1));
  const first = doc.line(s);
  const last = doc.line(e);
  const text = doc.sliceString(first.from, last.to);
  view.dispatch({
    changes: { from: last.to, to: last.to, insert: `\n${text}` },
    selection: { anchor: last.to + 1 + text.length },
    scrollIntoView: true,
  });
  view.focus();
  return true;
}

/** Delete a 0-based line range cleanly (including its trailing/leading newline). */
export function deleteLineRange(view: EditorView, startLine0: number, endLine0: number): boolean {
  const doc = view.state.doc;
  const s = Math.max(1, Math.min(doc.lines, startLine0 + 1));
  const e = Math.max(s, Math.min(doc.lines, endLine0 + 1));
  const first = doc.line(s);
  const last = doc.line(e);
  let from = first.from;
  let to = last.to;
  if (e < doc.lines) {
    to = last.to + 1;
  } else if (s > 1) {
    from = first.from - 1;
  }
  view.dispatch({
    changes: { from, to, insert: "" },
    selection: { anchor: Math.min(from, doc.length - (to - from)) },
    scrollIntoView: true,
  });
  view.focus();
  return true;
}

/** Ensure a 0-based line ends with an Obsidian `^blockid` anchor and return the block ID. */
export function ensureLineBlockId(view: EditorView, line0: number): string {
  const doc = view.state.doc;
  const ln = Math.max(1, Math.min(doc.lines, line0 + 1));
  const line = doc.line(ln);
  const existing = line.text.match(BLOCK_ID_TAIL_RE);
  if (existing) return existing[1];
  const id = generateBlockId();
  const sep = line.text.endsWith(" ") || line.text.length === 0 ? "" : " ";
  view.dispatch({
    changes: { from: line.to, to: line.to, insert: `${sep}^${id}` },
  });
  return id;
}

/** Insert a fresh line below `line0` (or reuse it if blank) and type `/` to pop open the slash menu. */
export function insertSlashLineAfter(view: EditorView, line0: number): boolean {
  const doc = view.state.doc;
  const ln = Math.max(1, Math.min(doc.lines, line0 + 1));
  const line = doc.line(ln);
  if (!line.text.trim()) {
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: "/" },
      selection: { anchor: line.from + 1 },
      scrollIntoView: true,
    });
  } else {
    view.dispatch({
      changes: { from: line.to, to: line.to, insert: "\n/" },
      selection: { anchor: line.to + 2 },
      scrollIntoView: true,
    });
  }
  view.focus();
  return true;
}
