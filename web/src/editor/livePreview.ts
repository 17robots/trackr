import {
  StateField,
  type Extension,
  type Range,
  type SelectionRange,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  WidgetType,
  type ViewUpdate,
} from "@codemirror/view";
import { getNodeTitleSet, resolveBlobUrl } from "../api";
import { isBlockMarkerLine } from "../docEmbeds";
import {
  BLOCK_ID_TAIL_RE,
  CALLOUT_HEAD_RE,
  FOOTNOTE_DEF_RE,
  highlightCodeLine,
  INLINE_TOKEN_RE,
  isMarkdownTableSeparator,
  isTextColorName,
  listIndentLevel,
  parseCalloutHeader,
  followWikilink,
  parseWikilinkRef,
  trimAutoLinkTrailing,
  type CalloutTone,
  type FootnoteDef,
} from "../markdownHelpers";
import { safeMediaUrl } from "../urlSafety";
import { parseWikiImageEmbedInner, type ParsedWikiImageEmbed } from "./transclusion";
import {
  BulletWidget,
  CalloutHeaderWidget,
  CheckboxWidget,
  CodeFenceCapWidget,
  DateChipWidget,
  ExternalLinkWidget,
  FootnoteRefWidget,
  HiddenPrefixWidget,
  HrWidget,
  ImageWidget,
  MathInlineWidget,
  TagWidget,
  WikilinkWidget,
  type LivePreviewCallbacks,
} from "./inlineWidgets";

/* ============================================================================
 * Live Preview Decoration Builder (hybrid Markdown rendering)
 * ============================================================================ */

/** Markdown state that carries from one line to the next. */
interface LineState {
  inCodeBlock: boolean;
  codeLang: string;
  inCommentBlock: boolean;
  activeCalloutTone: CalloutTone | null;
  inMdTable: boolean;
}

/**
 * Saved line state every CHECKPOINT_EVERY lines (keyed by line number, the state before
 * that line). A rebuild resumes from the nearest checkpoint above the viewport instead
 * of rescanning from the top. A checkpoint for line n depends on lines 1..n (table
 * detection looks one line ahead), so an edit drops checkpoints from its line on.
 */
const CHECKPOINT_EVERY = 256;
type LineCheckpoints = Map<number, LineState>;

function dropCheckpointsFrom(points: LineCheckpoints, firstChangedLine: number) {
  for (const ln of points.keys()) {
    if (ln >= firstChangedLine) points.delete(ln);
  }
}

class WikiImageInlineWidget extends WidgetType {
  constructor(
    readonly image: ParsedWikiImageEmbed,
    readonly onOpenLightbox: (src: string, alt: string) => void,
  ) {
    super();
  }
  eq(other: WikiImageInlineWidget) {
    return (
      other.image.src === this.image.src &&
      other.image.alt === this.image.alt &&
      other.image.width === this.image.width &&
      other.image.height === this.image.height
    );
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-md-image-wrap cm-wiki-image-inline";
    const safeSrc = safeMediaUrl(this.image.src, "image");
    if (!safeSrc) {
      const span = document.createElement("span");
      span.textContent = this.image.alt || "Blocked image";
      wrap.appendChild(span);
      return wrap;
    }
    const img = document.createElement("img");
    img.className = "cm-md-image";
    img.src = safeSrc;
    img.alt = this.image.alt || "Image";
    img.loading = "lazy";
    img.decoding = "async";
    img.draggable = false;
    if (this.image.width) img.style.width = `${this.image.width}px`;
    if (this.image.height) img.style.height = `${this.image.height}px`;
    img.title = `${this.image.alt || "Image"} · Click to zoom · Alt-click to edit markdown`;
    img.addEventListener("mousedown", (e) => {
      if (e.altKey) {
        e.preventDefault();
        const pos = view.posAtDOM(wrap);
        view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + 3) } });
        view.focus();
        return;
      }
      e.stopPropagation();
    });
    img.addEventListener("click", (e) => {
      if (e.altKey) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this.onOpenLightbox(safeSrc, this.image.alt);
    });
    wrap.appendChild(img);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

function extractFootnoteDefsFromDoc(doc: Text): Map<string, FootnoteDef> {
  const map = new Map<string, FootnoteDef>();
  let inCode = false;
  let lineIdx = 0;
  for (const line of doc.iterLines()) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      inCode = !inCode;
      lineIdx++;
      continue;
    }
    if (!inCode && line.includes("[^")) {
      const m = line.match(FOOTNOTE_DEF_RE);
      if (m) {
        map.set(m[1], { id: m[1], text: m[2].trim(), lineIdx });
      }
    }
    lineIdx++;
  }
  return map;
}

const footnoteDefsField = StateField.define<Map<string, FootnoteDef>>({
  create(state) {
    return extractFootnoteDefsFromDoc(state.doc);
  },
  update(prev, tr) {
    if (!tr.docChanged) return prev;
    const oldDoc = tr.startState.doc;
    const newDoc = tr.state.doc;
    let needsRescan = false;
    tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
      if (needsRescan) return;
      if (inserted.lines > 40) {
        needsRescan = true;
        return;
      }
      const sA = oldDoc.lineAt(fromA).number;
      const eA = oldDoc.lineAt(toA).number;
      if (eA - sA > 40) {
        needsRescan = true;
        return;
      }
      const ins = inserted.toString();
      if (ins.includes("[^") || ins.includes("```")) {
        needsRescan = true;
        return;
      }
      for (let ln = sA; ln <= eA; ln++) {
        const t = oldDoc.line(ln).text;
        if (t.includes("[^") || t.includes("```")) {
          needsRescan = true;
          return;
        }
      }
      const sB = newDoc.lineAt(fromB).number;
      const eB = newDoc.lineAt(toB).number;
      for (let ln = sB; ln <= eB; ln++) {
        const t = newDoc.line(ln).text;
        if (t.includes("[^") || t.includes("```")) {
          needsRescan = true;
          return;
        }
      }
    });
    return needsRescan ? extractFootnoteDefsFromDoc(newDoc) : prev;
  },
});

/** Characters or patterns that can change live-preview decorations when the cursor moves onto/off a line. */
const CURSOR_SENSITIVE_LINE_RE =
  /[*_~`[\]!$={}%#@^>|\t]|^\s*(?:[-*+]|\d+\.)\s|https?:\/\/|:::/;

function selectionLineNumbers(doc: Text, ranges: readonly SelectionRange[]): number[] {
  const lines: number[] = [];
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i];
    const startLn = doc.lineAt(r.from).number;
    const endLn = r.to === r.from ? startLn : doc.lineAt(r.to).number;
    for (let ln = startLn; ln <= endLn; ln++) {
      if (lines.length === 0 || lines[lines.length - 1] !== ln) {
        lines.push(ln);
      }
    }
  }
  return lines;
}

interface CachedLineDecos {
  from: number;
  positionFree: boolean;
  decos: Range<Decoration>[];
}

const MAX_LINE_CACHE_ENTRIES = 600;

function hasPositionCapturingWidget(r: Range<Decoration>): boolean {
  const w = r.value.spec?.widget;
  return (
    w instanceof CheckboxWidget ||
    w instanceof MathInlineWidget ||
    w instanceof FootnoteRefWidget ||
    w instanceof ExternalLinkWidget ||
    w instanceof TagWidget
  );
}

export function createLivePreviewPlugin(opts: LivePreviewCallbacks): Extension {
  const targetExists = (rawTarget: string): boolean => {
    const ref = parseWikilinkRef(rawTarget);
    if (!ref.page) return true;
    return getNodeTitleSet(opts.getAllNodes()).has(ref.page.toLowerCase());
  };

  const openLinkOrHeading = (target: string, inNewTab?: boolean) =>
    followWikilink(target, inNewTab ?? false, opts.onOpenWikilink, opts.onJumpToHeading);

  function buildDecorations(
    view: EditorView,
    points: LineCheckpoints,
    lineCache: Map<string, CachedLineDecos>,
  ): DecorationSet {
    const decos: Range<Decoration>[] = [];
    const offscreen: Range<Decoration>[] = [];
    const viewport = view.viewport;
    const doc = view.state.doc;
    const ranges = view.state.selection.ranges;
    const footnoteDefs = view.state.field(footnoteDefsField);

    const cursorTouches = (from: number, to: number) =>
      ranges.some((r) => r.from <= to && r.to >= from);

    const cursorOnLine = (from: number, to: number) =>
      ranges.some((r) => r.from <= to && r.to >= from);

    // Focus Mode (Active Paragraph Spotlight): find contiguous non-blank lines around main cursor
    const focusMode = Boolean(opts.isFocusMode?.());
    let focusStartLine = -1;
    let focusEndLine = -1;
    if (focusMode) {
      const curLn = doc.lineAt(view.state.selection.main.head).number;
      focusStartLine = curLn;
      focusEndLine = curLn;
      while (focusStartLine > 1 && doc.line(focusStartLine - 1).text.trim() !== "") {
        focusStartLine -= 1;
      }
      while (focusEndLine < doc.lines && doc.line(focusEndLine + 1).text.trim() !== "") {
        focusEndLine += 1;
      }
    }

    // Only lines up to the end of the viewport are scanned, starting from the nearest
    // checkpoint above it.
    const firstViewLine = doc.lineAt(viewport.from).number;
    const lastViewLine = doc.lineAt(viewport.to).number;
    let startLine = firstViewLine - ((firstViewLine - 1) % CHECKPOINT_EVERY);
    while (startLine > 1 && !points.has(startLine)) startLine -= CHECKPOINT_EVERY;
    const resume = points.get(startLine);
    let inCodeBlock = resume?.inCodeBlock ?? false;
    let codeLang = resume?.codeLang ?? "";
    let inCommentBlock = resume?.inCommentBlock ?? false;
    let activeCalloutTone: CalloutTone | null = resume?.activeCalloutTone ?? null;
    let inMdTable = resume?.inMdTable ?? false;
    for (let ln = startLine; ln <= lastViewLine; ln++) {
      if ((ln - 1) % CHECKPOINT_EVERY === 0 && !points.has(ln)) {
        points.set(ln, { inCodeBlock, codeLang, inCommentBlock, activeCalloutTone, inMdTable });
      }
      const line = doc.line(ln);
      const text = line.text;
      // Lines outside the viewport still run the cheap prefix checks, because fence,
      // comment, callout and table state carries across lines, but their decorations
      // are dropped and the costly work (inline tokens, code highlighting) is skipped.
      const inView = line.to >= viewport.from && line.from <= viewport.to;
      const out = inView ? decos : offscreen;
      offscreen.length = 0;
      const focusActive = focusMode && ln >= focusStartLine && ln <= focusEndLine;
      const onLine = cursorOnLine(line.from, line.to);
      // Fast per-line reuse for unchanged non-cursor lines (pure selectionSet / viewport scroll):
      // avoids re-running INLINE_TOKEN_RE / highlightCodeLine on every non-cursor line in viewport.
      const trimmed = text.trim();
      const canUseLineCache =
        inView &&
        !onLine &&
        !isBlockMarkerLine(trimmed) &&
        !trimmed.startsWith("```") &&
        trimmed !== "%%" &&
        !inCommentBlock &&
        activeCalloutTone === null &&
        !trimmed.startsWith(">") &&
        !inMdTable &&
        !text.includes("|");
      const fnSig = footnoteDefs.size > 0 && text.includes("[^") ? `|fn:${footnoteDefs.size}` : "";
      const lineCacheKey = canUseLineCache
        ? `${inCodeBlock ? 1 : 0}|${codeLang}|${focusActive ? 1 : 0}${fnSig}\0${text}`
        : "";
      if (canUseLineCache) {
        const hit = lineCache.get(lineCacheKey);
        if (hit) {
          if (hit.from === line.from) {
            for (let k = 0; k < hit.decos.length; k++) {
              decos.push(hit.decos[k]);
            }
            continue;
          }
          if (hit.positionFree) {
            const delta = line.from - hit.from;
            for (let k = 0; k < hit.decos.length; k++) {
              const d = hit.decos[k];
              decos.push(d.value.range(d.from + delta, d.to + delta));
            }
            continue;
          }
        }
      }
      const lineStartIdx = inView ? decos.length : 0;
      if (inView && focusActive) {
        out.push(Decoration.line({ class: "cm-focus-active" }).range(line.from));
      }
      if (isBlockMarkerLine(trimmed)) {
        activeCalloutTone = null;
        inMdTable = false;
        continue;
      }

      // Fenced code blocks (with language badge + Copy button + syntax highlighting)
      const fenceMatch = text.match(/^\s*```(.*)$/);
      if (fenceMatch) {
        activeCalloutTone = null;
        inMdTable = false;
        if (!inCodeBlock) {
          inCodeBlock = true;
          codeLang = fenceMatch[1].trim();
          const hasCodeBody =
            inView && ln + 1 <= doc.lines && !/^\s*```/.test(doc.line(ln + 1).text);
          const startClass = !onLine && !codeLang
            ? "cm-md-code-line cm-md-code-start cm-md-code-start-plain"
            : "cm-md-code-line cm-md-code-start";
          out.push(Decoration.line({ class: startClass }).range(line.from));
          if (!onLine && line.from < line.to) {
            out.push(
              Decoration.replace({
                widget: new CodeFenceCapWidget(codeLang, false, hasCodeBody),
              }).range(line.from, line.to),
            );
          } else if (line.from < line.to) {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.to));
          }
        } else {
          inCodeBlock = false;
          codeLang = "";
          out.push(
            Decoration.line({
              class: onLine
                ? "cm-md-code-line cm-md-code-end"
                : "cm-md-code-line cm-md-code-end cm-md-code-closed",
            }).range(line.from),
          );
          if (!onLine && line.from < line.to) {
            out.push(
              Decoration.replace({
                widget: new CodeFenceCapWidget("", true, false),
              }).range(line.from, line.to),
            );
          } else if (line.from < line.to) {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.to));
          }
        }
        continue;
      }

      if (inCodeBlock) {
        if (!inView) continue;
        out.push(Decoration.line({ class: "cm-md-code-line" }).range(line.from));
        for (const tok of highlightCodeLine(text, codeLang)) {
          if (tok.kind !== "plain" && tok.to > tok.from) {
            out.push(
              Decoration.mark({ class: `cm-tok-${tok.kind}` }).range(
                line.from + tok.from,
                line.from + tok.to,
              ),
            );
          }
        }
        if (canUseLineCache) {
          if (lineCache.size >= MAX_LINE_CACHE_ENTRIES && !lineCache.has(lineCacheKey)) {
            lineCache.clear();
          }
          lineCache.set(lineCacheKey, {
            from: line.from,
            positionFree: true,
            decos: decos.slice(lineStartIdx),
          });
        }
        continue;
      }

      // Multi-line Markdown comment blocks (%% ... %%)
      if (trimmed === "%%") {
        inCommentBlock = !inCommentBlock;
        out.push(Decoration.line({ class: "cm-md-comment-line" }).range(line.from));
        if (line.from < line.to) {
          out.push(Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.to));
        }
        continue;
      }
      if (inCommentBlock) {
        out.push(Decoration.line({ class: "cm-md-comment-line" }).range(line.from));
        continue;
      }

      // Horizontal rule (--- / *** / ___)
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(text)) {
        activeCalloutTone = null;
        inMdTable = false;
        out.push(Decoration.line({ class: "cm-md-hr-line" }).range(line.from));
        if (!onLine && line.from < line.to) {
          out.push(Decoration.replace({ widget: new HrWidget() }).range(line.from, line.to));
        } else if (line.from < line.to) {
          out.push(Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.to));
        }
        continue;
      }

      // Markdown pipe tables (raw editing styling when cursor is inside the table;
      // when cursor is outside, makeRichBlockExtension renders the full HTML table widget)
      if (
        !inMdTable &&
        text.includes("|") &&
        ln < doc.lines &&
        isMarkdownTableSeparator(doc.line(ln + 1).text)
      ) {
        activeCalloutTone = null;
        inMdTable = true;
        out.push(Decoration.line({ class: "cm-md-table-line cm-md-table-head" }).range(line.from));
      } else if (inMdTable) {
        if (isMarkdownTableSeparator(text)) {
          const nextIsRow = ln < doc.lines && doc.line(ln + 1).text.trim().includes("|");
          out.push(
            Decoration.line({
              class: nextIsRow
                ? "cm-md-table-line cm-md-table-sep"
                : "cm-md-table-line cm-md-table-sep cm-md-table-end",
            }).range(line.from),
          );
          if (line.from < line.to) {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.to));
          }
          continue;
        } else if (trimmed.includes("|")) {
          const nextIsRow = ln < doc.lines && doc.line(ln + 1).text.trim().includes("|");
          out.push(
            Decoration.line({
              class: nextIsRow
                ? "cm-md-table-line cm-md-table-row"
                : "cm-md-table-line cm-md-table-row cm-md-table-end",
            }).range(line.from),
          );
        } else {
          inMdTable = false;
        }
      }

      let inlineStartOffset = 0;

      if (!inMdTable) {
        // Headings (# .. ######)
        // Keep `# ` cleanly hidden whenever the caret is in the heading text (after the space)
        // so selecting Heading from `/` or tapping into a heading never jumps text horizontally.
        const hMatch = text.match(/^(#{1,6})(\s+)/);
        if (hMatch) {
          activeCalloutTone = null;
          const level = hMatch[1].length;
          const prefixLen = hMatch[0].length;
          const emptyHeading = text.length === prefixLen;
          out.push(
            Decoration.line({
              class: emptyHeading
                ? `cm-md-h cm-md-h${level} cm-md-h-empty`
                : `cm-md-h cm-md-h${level}`,
              attributes: emptyHeading ? { "data-h-placeholder": `Heading ${level}` } : undefined,
            }).range(line.from),
          );
          if (!cursorTouches(line.from, line.from + prefixLen - 1)) {
            out.push(
              Decoration.replace({ widget: new HiddenPrefixWidget() }).range(
                line.from,
                line.from + prefixLen,
              ),
            );
          } else {
            out.push(
              Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.from + prefixLen),
            );
          }
          inlineStartOffset = prefixLen;
        } else {
          // Footnote definition ([^id]: text)
          const fnDef = text.match(FOOTNOTE_DEF_RE);
          const calloutParsed = parseCalloutHeader(text);
          const qMatch = text.match(/^(\s*)(>\s?)/);
          if (fnDef) {
            activeCalloutTone = null;
            const prefixLen = fnDef[1].length + 4; // [^id]:
            out.push(Decoration.line({ class: "cm-md-footnote-def" }).range(line.from));
            out.push(
              Decoration.mark({ class: "cm-md-footnote-def-id" }).range(
                line.from,
                Math.min(line.to, line.from + prefixLen),
              ),
            );
            inlineStartOffset = Math.min(text.length, prefixLen);
          } else if (calloutParsed) {
            activeCalloutTone = calloutParsed.tone;
            const nextLineText = ln < doc.lines ? doc.line(ln + 1).text : "";
            const hasBody = /^\s*>/.test(nextLineText) && !CALLOUT_HEAD_RE.test(nextLineText);
            const isFolded = calloutParsed.fold === "closed";
            out.push(
              Decoration.line({
                class: `cm-md-callout cm-md-callout-head cm-md-callout-${calloutParsed.tone}${
                  !hasBody || isFolded ? " cm-md-callout-end" : ""
                }`,
              }).range(line.from),
            );
            if (!onLine && line.from < line.to) {
              out.push(
                Decoration.replace({
                  widget: new CalloutHeaderWidget(
                    calloutParsed.icon,
                    calloutParsed.title,
                    calloutParsed.tone,
                    calloutParsed.fold,
                    hasBody,
                    line.from,
                    line.to,
                    opts.onDocMutateSave,
                  ),
                }).range(line.from, line.to),
              );
              continue;
            } else {
              const syntaxEnd = Math.min(line.to, line.from + calloutParsed.markerEnd);
              if (line.from < syntaxEnd) {
                out.push(
                  Decoration.mark({ class: "cm-md-syntax" }).range(line.from, syntaxEnd),
                );
              }
              inlineStartOffset = Math.min(text.length, calloutParsed.markerEnd);
            }
          } else if (qMatch) {
            const qFrom = line.from + qMatch[1].length;
            const qTo = qFrom + qMatch[2].length;
            if (activeCalloutTone) {
              const nextLineText = ln < doc.lines ? doc.line(ln + 1).text : "";
              const nextContinues =
                /^\s*>/.test(nextLineText) && !CALLOUT_HEAD_RE.test(nextLineText);
              out.push(
                Decoration.line({
                  class: `cm-md-callout cm-md-callout-body cm-md-callout-${activeCalloutTone}${
                    nextContinues ? "" : " cm-md-callout-end"
                  }`,
                }).range(line.from),
              );
            } else {
              out.push(Decoration.line({ class: "cm-md-quote-line" }).range(line.from));
            }
            if (!cursorTouches(qFrom, qTo - 1)) {
              out.push(Decoration.replace({ widget: new HiddenPrefixWidget() }).range(qFrom, qTo));
            } else {
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(qFrom, qTo));
            }
            inlineStartOffset = qMatch[0].length;
          } else {
            activeCalloutTone = null;
            // Task list item (- [ ] / - [x]) with nesting
            const taskMatch = text.match(/^(\s*)([-*+]\s+)(\[([ xX])\])(\s)/);
            if (taskMatch) {
              const indent = listIndentLevel(taskMatch[1]);
              const indentLen = taskMatch[1].length;
              const checked = taskMatch[4].toLowerCase() === "x";
              const markerFrom = line.from + indentLen;
              const bracketPos = markerFrom + taskMatch[2].length;
              const markerTo = bracketPos + 3;
              out.push(
                Decoration.line({
                  class: indent > 0 ? "cm-md-task-line cm-md-list-nested" : "cm-md-task-line",
                  attributes: indent > 0 ? { style: `--md-indent: ${indent}` } : undefined,
                }).range(line.from),
              );
              if (indent > 0 && !onLine) {
                out.push(Decoration.replace({}).range(line.from, markerFrom));
              }
              // Only reveal raw `- [ ]` if the caret moves directly into the marker itself,
              // never when typing after the space (prevents snap/jump on the first character).
              if (!cursorTouches(markerFrom, markerTo)) {
                out.push(
                  Decoration.replace({
                    widget: new CheckboxWidget(checked, bracketPos, opts.onDocMutateSave),
                  }).range(markerFrom, markerTo),
                );
              } else {
                out.push(
                  Decoration.mark({ class: "cm-md-syntax" }).range(markerFrom, markerTo),
                );
              }
              inlineStartOffset = taskMatch[0].length;
              if (checked && line.from + inlineStartOffset < line.to) {
                out.push(
                  Decoration.mark({ class: "cm-md-task-done" }).range(
                    line.from + inlineStartOffset,
                    line.to,
                  ),
                );
              }
            } else {
              // Bullet list item (- / * / +) with nesting
              const bulletMatch = text.match(/^(\s*)([-*+])(\s)/);
              if (bulletMatch) {
                const indent = listIndentLevel(bulletMatch[1]);
                const bFrom = line.from + bulletMatch[1].length;
                const bTo = bFrom + 1;
                if (indent > 0) {
                  out.push(
                    Decoration.line({
                      class: "cm-md-list-nested",
                      attributes: { style: `--md-indent: ${indent}` },
                    }).range(line.from),
                  );
                  if (!onLine) {
                    out.push(Decoration.replace({}).range(line.from, bFrom));
                  }
                }
                // Only reveal raw `-` if the caret moves directly onto `-`, not after `- `.
                if (!cursorTouches(bFrom, bTo)) {
                  out.push(
                    Decoration.replace({ widget: new BulletWidget() }).range(bFrom, bTo),
                  );
                } else {
                  out.push(Decoration.mark({ class: "cm-md-syntax" }).range(bFrom, bTo));
                }
                inlineStartOffset = bulletMatch[0].length;
              } else {
                // Ordered list item (1. ) with nesting
                const olMatch = text.match(/^(\s*)(\d+\.)(\s)/);
                if (olMatch) {
                  const indent = listIndentLevel(olMatch[1]);
                  const numFrom = line.from + olMatch[1].length;
                  const numTo = numFrom + olMatch[2].length;
                  if (indent > 0) {
                    out.push(
                      Decoration.line({
                        class: "cm-md-list-nested",
                        attributes: { style: `--md-indent: ${indent}` },
                      }).range(line.from),
                    );
                    if (!onLine) {
                      out.push(Decoration.replace({}).range(line.from, numFrom));
                    }
                  }
                  out.push(Decoration.mark({ class: "cm-md-ol-num" }).range(numFrom, numTo));
                  inlineStartOffset = olMatch[0].length;
                }
              }
            }
          }
        }
      }

      if (!inView) continue;

      // Inline formatting pass (left-to-right, non-overlapping)
      const slice = text.slice(inlineStartOffset);
      INLINE_TOKEN_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = INLINE_TOKEN_RE.exec(slice)) !== null) {
        const raw = m[0];
        const from = line.from + inlineStartOffset + m.index;
        const to = from + raw.length;
        const active = cursorTouches(from, to);

        if (raw.startsWith("%%") && raw.endsWith("%%")) {
          if (!active) {
            out.push(Decoration.replace({}).range(from, to));
          } else {
            out.push(Decoration.mark({ class: "cm-md-comment" }).range(from, to));
          }
        } else if (raw.startsWith("{c:") && raw.endsWith("{/c}")) {
          const closeIdx = raw.indexOf("}");
          const color = raw.slice(3, closeIdx);
          if (isTextColorName(color)) {
            const openLen = closeIdx + 1;
            out.push(Decoration.mark({ class: `md-color-${color}` }).range(from + openLen, to - 4));
            if (!active) {
              out.push(Decoration.replace({}).range(from, from + openLen));
              out.push(Decoration.replace({}).range(to - 4, to));
            } else {
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + openLen));
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 4, to));
            }
          }
        } else if (raw.startsWith("{bg:") && raw.endsWith("{/bg}")) {
          const closeIdx = raw.indexOf("}");
          const color = raw.slice(4, closeIdx);
          if (isTextColorName(color)) {
            const openLen = closeIdx + 1;
            out.push(Decoration.mark({ class: `md-bg-${color}` }).range(from + openLen, to - 5));
            if (!active) {
              out.push(Decoration.replace({}).range(from, from + openLen));
              out.push(Decoration.replace({}).range(to - 5, to));
            } else {
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + openLen));
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 5, to));
            }
          }
        } else if (raw.startsWith("![[")) {
          const inner = raw.slice(3, -2);
          const wikiImg = parseWikiImageEmbedInner(inner, opts.getBlobBaseUrl());
          if (wikiImg) {
            if (!active) {
              out.push(
                Decoration.replace({
                  widget: new WikiImageInlineWidget(wikiImg, opts.onOpenLightbox),
                }).range(from, to),
              );
            } else {
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 3));
              out.push(Decoration.mark({ class: "cm-md-link" }).range(from + 3, to - 2));
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 2, to));
            }
          } else {
            const pipe = inner.indexOf("|");
            const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
            const label = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim() || target;
            if (!active) {
              out.push(
                Decoration.replace({
                  widget: new WikilinkWidget(
                    target,
                    `¶ ${label}`,
                    targetExists(target),
                    from,
                    openLinkOrHeading,
                  ),
                }).range(from, to),
              );
            } else {
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 3));
              out.push(Decoration.mark({ class: "cm-md-wikilink-edit" }).range(from + 3, to - 2));
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 2, to));
            }
          }
        } else if (raw.startsWith("[[")) {
          const inner = raw.slice(2, -2);
          const pipe = inner.indexOf("|");
          const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
          const label = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim() || target;
          if (!active) {
            out.push(
              Decoration.replace({
                widget: new WikilinkWidget(
                  target,
                  label,
                  targetExists(target),
                  from,
                  openLinkOrHeading,
                ),
              }).range(from, to),
            );
          } else {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 2));
            out.push(Decoration.mark({ class: "cm-md-wikilink-edit" }).range(from + 2, to - 2));
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 2, to));
          }
        } else if (raw.startsWith("`")) {
          out.push(Decoration.mark({ class: "cm-md-inline-code" }).range(from + 1, to - 1));
          if (!active) {
            out.push(Decoration.replace({}).range(from, from + 1));
            out.push(Decoration.replace({}).range(to - 1, to));
          } else {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 1));
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 1, to));
          }
        } else if (raw.startsWith("$") && raw.endsWith("$")) {
          const expr = raw.slice(1, -1);
          if (!active) {
            out.push(
              Decoration.replace({
                widget: new MathInlineWidget(expr, from),
              }).range(from, to),
            );
          } else {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 1));
            out.push(Decoration.mark({ class: "cm-md-inline-code" }).range(from + 1, to - 1));
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 1, to));
          }
        } else if (raw.startsWith("[^") && raw.endsWith("]")) {
          const id = raw.slice(2, -1);
          const def = footnoteDefs.get(id);
          if (!active) {
            out.push(
              Decoration.replace({
                widget: new FootnoteRefWidget(id, def?.text ?? "", def?.lineIdx ?? null, from),
              }).range(from, to),
            );
          } else {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, to));
          }
        } else if (
          (raw.startsWith("***") && raw.endsWith("***")) ||
          (raw.startsWith("___") && raw.endsWith("___"))
        ) {
          out.push(
            Decoration.mark({ class: "cm-md-bold cm-md-italic" }).range(from + 3, to - 3),
          );
          if (!active) {
            out.push(Decoration.replace({}).range(from, from + 3));
            out.push(Decoration.replace({}).range(to - 3, to));
          } else {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 3));
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 3, to));
          }
        } else if (
          (raw.startsWith("**") && raw.endsWith("**")) ||
          (raw.startsWith("__") && raw.endsWith("__"))
        ) {
          out.push(Decoration.mark({ class: "cm-md-bold" }).range(from + 2, to - 2));
          if (!active) {
            out.push(Decoration.replace({}).range(from, from + 2));
            out.push(Decoration.replace({}).range(to - 2, to));
          } else {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 2));
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 2, to));
          }
        } else if (raw.startsWith("~~")) {
          out.push(Decoration.mark({ class: "cm-md-strike" }).range(from + 2, to - 2));
          if (!active) {
            out.push(Decoration.replace({}).range(from, from + 2));
            out.push(Decoration.replace({}).range(to - 2, to));
          } else {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 2));
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 2, to));
          }
        } else if (raw.startsWith("==")) {
          out.push(Decoration.mark({ class: "cm-md-highlight" }).range(from + 2, to - 2));
          if (!active) {
            out.push(Decoration.replace({}).range(from, from + 2));
            out.push(Decoration.replace({}).range(to - 2, to));
          } else {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 2));
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 2, to));
          }
        } else if (
          (raw.startsWith("*") && raw.endsWith("*")) ||
          (raw.startsWith("_") && raw.endsWith("_"))
        ) {
          out.push(Decoration.mark({ class: "cm-md-italic" }).range(from + 1, to - 1));
          if (!active) {
            out.push(Decoration.replace({}).range(from, from + 1));
            out.push(Decoration.replace({}).range(to - 1, to));
          } else {
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 1));
            out.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 1, to));
          }
        } else if (raw.startsWith("![")) {
          const mid = raw.indexOf("](");
          if (mid > 1) {
            const alt = raw.slice(2, mid);
            const rawSrc = raw.slice(mid + 2, -1);
            const resolvedSrc = resolveBlobUrl(opts.getBlobBaseUrl(), rawSrc);
            if (!active) {
              out.push(
                Decoration.replace({
                  widget: new ImageWidget(
                    alt,
                    rawSrc,
                    resolvedSrc,
                    from,
                    opts.onOpenLightbox,
                    opts.onDocMutateSave,
                  ),
                }).range(from, to),
              );
            } else {
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 2));
              if (mid > 2) {
                out.push(Decoration.mark({ class: "cm-md-link" }).range(from + 2, from + mid));
              }
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from + mid, to));
            }
          }
        } else if (raw.startsWith("[")) {
          const mid = raw.indexOf("](");
          if (mid > 0) {
            const label = raw.slice(1, mid);
            const rawHref = raw.slice(mid + 2, -1);
            const resolvedHref = resolveBlobUrl(opts.getBlobBaseUrl(), rawHref);
            if (!active) {
              out.push(
                Decoration.replace({
                  widget: new ExternalLinkWidget(label, resolvedHref, from),
                }).range(from, to),
              );
            } else {
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 1));
              out.push(Decoration.mark({ class: "cm-md-link" }).range(from + 1, from + mid));
              out.push(Decoration.mark({ class: "cm-md-syntax" }).range(from + mid, to));
            }
          }
        } else if (raw.startsWith("http://") || raw.startsWith("https://")) {
          const { href } = trimAutoLinkTrailing(raw);
          const urlTo = from + href.length;
          if (!cursorTouches(from, urlTo)) {
            const label = href.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/+$/, "");
            out.push(
              Decoration.replace({
                widget: new ExternalLinkWidget(label || href, href, from),
              }).range(from, urlTo),
            );
          } else {
            out.push(Decoration.mark({ class: "cm-md-link" }).range(from, urlTo));
          }
        } else if (raw.startsWith("@") && /^@\d{4}-\d{2}-\d{2}$/.test(raw)) {
          const iso = raw.slice(1);
          if (!active) {
            out.push(
              Decoration.replace({
                widget: new DateChipWidget(iso, opts.onDocMutateSave),
              }).range(from, to),
            );
          } else {
            out.push(Decoration.mark({ class: "cm-md-date-edit" }).range(from, to));
          }
        } else if (raw.startsWith("#")) {
          const tag = raw.slice(1);
          if (!active) {
            out.push(
              Decoration.replace({
                widget: new TagWidget(tag, from, opts.onClickTag),
              }).range(from, to),
            );
          } else {
            out.push(Decoration.mark({ class: "cm-md-tag-edit" }).range(from, to));
          }
        }
      }
      // Subtle styling for trailing `^block-id` anchors
      const blockIdMatch = text.match(BLOCK_ID_TAIL_RE);
      if (blockIdMatch) {
        const idLen = blockIdMatch[1].length + 1; // `^id`
        const idFrom = line.to - idLen;
        if (idFrom >= line.from + inlineStartOffset) {
          out.push(
            Decoration.mark({
              class: "cm-md-block-id",
              attributes: { title: `Block ID ^${blockIdMatch[1]}` },
            }).range(idFrom, line.to),
          );
        }
      }

      // Highlight unresolved inline comments anchored to quotes on this line
      const inlineComments = opts.getInlineComments?.();
      if (inlineComments && inlineComments.length > 0 && text.length > 0) {
        for (const ic of inlineComments) {
          const q = ic.quote;
          if (!q || q.length < 2) continue;
          const idx = text.indexOf(q, inlineStartOffset);
          if (idx >= 0) {
            out.push(
              Decoration.mark({
                class: "cm-md-comment-anchor",
                attributes: {
                  "data-comment-id": ic.id,
                  title: "Click to view comment thread",
                },
              }).range(line.from + idx, line.from + idx + q.length),
            );
          }
        }
      }
      if (canUseLineCache) {
        const lineDecos = decos.slice(lineStartIdx);
        let positionFree = true;
        for (let k = 0; k < lineDecos.length; k++) {
          if (hasPositionCapturingWidget(lineDecos[k])) {
            positionFree = false;
            break;
          }
        }
        if (lineCache.size >= MAX_LINE_CACHE_ENTRIES && !lineCache.has(lineCacheKey)) {
          lineCache.clear();
        }
        lineCache.set(lineCacheKey, {
          from: line.from,
          positionFree,
          decos: lineDecos,
        });
      }
    }

    return Decoration.set(decos, true);
  }

  const commentSignature = (): string => {
    const list = opts.getInlineComments?.();
    if (!list || list.length === 0) return "";
    return list.map((c) => `${c.id}:${c.quote}`).join("|");
  };

  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      points: LineCheckpoints = new Map();
      lineCache: Map<string, CachedLineDecos> = new Map();
      lastDoc: Text;
      lastTitleSet: Set<string>;
      lastBlobBaseUrl: string | undefined;
      lastComments = commentSignature();
      lastFocusMode = Boolean(opts.isFocusMode?.());
      constructor(view: EditorView) {
        this.lastDoc = view.state.doc;
        this.lastTitleSet = getNodeTitleSet(opts.getAllNodes());
        this.lastBlobBaseUrl = opts.getBlobBaseUrl();
        this.decorations = buildDecorations(view, this.points, this.lineCache);
      }
      update(update: ViewUpdate) {
        if (update.docChanged) {
          // Keep lineCache across edits: unchanged lines (keyed by context + text)
          // reuse cached decorations directly or via relative offset shift.
          let firstChanged = Infinity;
          update.changes.iterChangedRanges((fromA) => {
            firstChanged = Math.min(firstChanged, fromA);
          });
          if (firstChanged !== Infinity) {
            dropCheckpointsFrom(this.points, update.startState.doc.lineAt(firstChanged).number);
          }
        }
        const nextComments = commentSignature();
        const commentsChanged = nextComments !== this.lastComments;
        if (commentsChanged) {
          this.lastComments = nextComments;
          this.lineCache.clear();
        }
        const nextFocus = Boolean(opts.isFocusMode?.());
        const focusChanged = nextFocus !== this.lastFocusMode;
        if (focusChanged) this.lastFocusMode = nextFocus;

        const nextTitleSet = getNodeTitleSet(opts.getAllNodes());
        const nextBlobBaseUrl = opts.getBlobBaseUrl();
        const externalChanged =
          nextTitleSet !== this.lastTitleSet || nextBlobBaseUrl !== this.lastBlobBaseUrl;
        if (externalChanged) {
          this.lastTitleSet = nextTitleSet;
          this.lastBlobBaseUrl = nextBlobBaseUrl;
          this.lineCache.clear();
        }

        if (
          !update.docChanged &&
          !update.viewportChanged &&
          !commentsChanged &&
          !focusChanged &&
          !externalChanged
        ) {
          if (!update.selectionSet) return;
          // Pure selectionSet fast path: if not in focusMode and none of the old or new cursor
          // lines contain cursor-sensitive syntax, decorations cannot possibly change.
          if (!nextFocus && update.state.doc === this.lastDoc) {
            const doc = update.state.doc;
            const oldLines = selectionLineNumbers(doc, update.startState.selection.ranges);
            const newLines = selectionLineNumbers(doc, update.state.selection.ranges);
            let sensitive = false;
            for (let i = 0; i < oldLines.length; i++) {
              if (CURSOR_SENSITIVE_LINE_RE.test(doc.line(oldLines[i]).text)) {
                sensitive = true;
                break;
              }
            }
            if (!sensitive) {
              for (let i = 0; i < newLines.length; i++) {
                if (CURSOR_SENSITIVE_LINE_RE.test(doc.line(newLines[i]).text)) {
                  sensitive = true;
                  break;
                }
              }
            }
            if (!sensitive) return;
          }
          this.decorations = buildDecorations(update.view, this.points, this.lineCache);
          return;
        }

        this.lastDoc = update.state.doc;
        if (
          update.docChanged ||
          update.selectionSet ||
          update.viewportChanged ||
          commentsChanged ||
          focusChanged ||
          externalChanged
        ) {
          this.decorations = buildDecorations(update.view, this.points, this.lineCache);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );

  return [footnoteDefsField, plugin];
}
