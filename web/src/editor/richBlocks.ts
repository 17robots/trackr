import { StateField, type EditorSelection, type EditorState, type Range, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { isBlockMarkerLine } from "../docEmbeds";
import {
  CALLOUT_HEAD_RE,
  followWikilink,
  isMarkdownTableSeparator,
  parseCalloutHeader,
  parseTableAlignments,
  splitMarkdownTableRow,
} from "../markdownHelpers";
import { renderMathHtml } from "../mathRender";
import { renderMermaidSvg } from "../mermaidRender";
import { parseStandaloneMediaLine, type StandaloneMediaLine } from "../mediaEmbeds";
import { isSafeEmbedPdfUrl, safeMediaUrl } from "../urlSafety";
import { appendSafeInlineDom, type LivePreviewCallbacks } from "./inlineWidgets";
import { MarkdownTableWidget } from "./tableWidget";
import { resolveTransclusionData } from "./transclusion";

/* ============================================================================
 * Live Preview Rich Widgets (Callouts, Math, Tables, Transclusions)
 * ============================================================================ */

const MERMAID_CACHE_MAX = 64;
const mermaidSvgCache = new Map<string, string>();
function renderMermaidCached(code: string): string {
  const hit = mermaidSvgCache.get(code);
  if (hit !== undefined) return hit;
  const svg = renderMermaidSvg(code).svg || "";
  if (mermaidSvgCache.size >= MERMAID_CACHE_MAX) {
    const first = mermaidSvgCache.keys().next().value;
    if (first !== undefined) mermaidSvgCache.delete(first);
  }
  mermaidSvgCache.set(code, svg);
  return svg;
}

class MathBlockWidget extends WidgetType {
  constructor(
    readonly expr: string,
    readonly editPos: number,
  ) {
    super();
  }
  eq(other: MathBlockWidget) {
    return other.expr === this.expr;
  }
  toDOM(view: EditorView) {
    const div = document.createElement("div");
    div.className = "cm-md-math-block";
    div.title = "Click to edit LaTeX math block";
    const inner = document.createElement("div");
    inner.className = "md-math-block-inner";
    inner.innerHTML = renderMathHtml(this.expr);
    div.appendChild(inner);
    const root = blockGap(div);
    div.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const base = view.posAtDOM(root);
      const line = view.state.doc.lineAt(base);
      const anchor = line.number < view.state.doc.lines ? view.state.doc.line(line.number + 1).from : line.to;
      view.dispatch({ selection: { anchor } });
      view.focus();
    });
    return root;
  }
  ignoreEvent() {
    return true;
  }
}

class MermaidBlockWidget extends WidgetType {
  constructor(
    readonly code: string,
    readonly svg: string,
    readonly editPos: number,
  ) {
    super();
  }
  eq(other: MermaidBlockWidget) {
    return other.code === this.code;
  }
  toDOM(view: EditorView) {
    const card = document.createElement("div");
    card.className = "md-mermaid-card cm-md-mermaid-block";
    card.title = "Click to edit Mermaid diagram";

    const head = document.createElement("div");
    head.className = "md-pre-head";
    const lbl = document.createElement("span");
    lbl.className = "md-pre-lang";
    lbl.textContent = "mermaid";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cm-md-copy-btn";
    editBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="ui-icon" aria-hidden="true"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg> Edit`;
    head.appendChild(lbl);
    head.appendChild(editBtn);

    const body = document.createElement("div");
    body.className = "md-mermaid-body";
    body.innerHTML = this.svg;

    card.appendChild(head);
    card.appendChild(body);
    const root = blockGap(card);
    const enterEdit = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const base = view.posAtDOM(root);
      const line = view.state.doc.lineAt(base);
      const anchor = line.number < view.state.doc.lines ? view.state.doc.line(line.number + 1).from : line.to;
      view.dispatch({ selection: { anchor } });
      view.focus();
    };
    editBtn.addEventListener("mousedown", enterEdit);
    body.addEventListener("mousedown", enterEdit);
    return root;
  }
  ignoreEvent() {
    return true;
  }
}

class MediaBlockWidget extends WidgetType {
  constructor(
    readonly media: StandaloneMediaLine,
    readonly editPos: number,
  ) {
    super();
  }
  eq(other: MediaBlockWidget) {
    return (
      other.media.url === this.media.url &&
      other.media.kind === this.media.kind &&
      other.media.label === this.media.label
    );
  }
  toDOM(view: EditorView) {
    const card = document.createElement("div");
    card.className =
      this.media.kind === "pdf" ? "md-media-card md-pdf-card" : "md-media-card";

    const head = document.createElement("div");
    head.className = "md-media-head";
    const title = document.createElement("span");
    title.style.display = "inline-flex";
    title.style.alignItems = "center";
    title.style.gap = "5px";
    const iconSvg =
      this.media.kind === "audio"
        ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="ui-icon" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`
        : this.media.kind === "video"
          ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="ui-icon" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>`
          : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="ui-icon" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;
    const iconSpan = document.createElement("span");
    iconSpan.innerHTML = iconSvg;
    title.appendChild(iconSpan);
    title.appendChild(document.createTextNode(this.media.label));

    const safeSrc = safeMediaUrl(this.media.url, this.media.kind);
    const actions = document.createElement("div");
    actions.className = "row";
    actions.style.gap = "8px";
    if (safeSrc) {
      const link = document.createElement("a");
      link.className = "md-link";
      link.href = safeSrc;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "Open ↗";
      actions.appendChild(link);
    }
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cm-md-copy-btn";
    editBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="ui-icon" aria-hidden="true"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>`;
    editBtn.title = "Edit markdown";
    actions.appendChild(editBtn);
    head.appendChild(title);
    head.appendChild(actions);
    card.appendChild(head);

    if (safeSrc && this.media.kind === "audio") {
      const audio = document.createElement("audio");
      audio.className = "md-audio-player";
      audio.controls = true;
      audio.preload = "metadata";
      audio.src = safeSrc;
      card.appendChild(audio);
    } else if (safeSrc && this.media.kind === "video") {
      const video = document.createElement("video");
      video.className = "md-video-player";
      video.controls = true;
      video.playsInline = true;
      video.preload = "metadata";
      video.src = safeSrc;
      card.appendChild(video);
    } else if (safeSrc && isSafeEmbedPdfUrl(safeSrc)) {
      const iframe = document.createElement("iframe");
      iframe.className = "md-pdf-embed";
      iframe.src = safeSrc;
      iframe.title = this.media.label;
      iframe.loading = "lazy";
      iframe.setAttribute("sandbox", "allow-same-origin");
      iframe.referrerPolicy = "no-referrer";
      card.appendChild(iframe);
    }
    const root = blockGap(card);
    editBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: { anchor: view.posAtDOM(root) } });
      view.focus();
    });
    return root;
  }
  ignoreEvent() {
    return true;
  }
}

class TransclusionWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly alias: string,
    readonly resolvedTitle: string,
    readonly excerptLines: string[],
    readonly exists: boolean,
    readonly editPos: number,
    readonly opts: LivePreviewCallbacks,
  ) {
    super();
  }
  eq(other: TransclusionWidget) {
    return (
      other.target === this.target &&
      other.alias === this.alias &&
      other.exists === this.exists &&
      other.excerptLines.join("\n") === this.excerptLines.join("\n")
    );
  }
  toDOM(view: EditorView) {
    const card = document.createElement("div");
    card.className = this.exists
      ? "md-transclusion-card"
      : "md-transclusion-card missing";

    const head = document.createElement("div");
    head.className = "md-transclusion-head";

    const titleBtn = document.createElement("button");
    titleBtn.type = "button";
    titleBtn.className = "md-transclusion-title";
    titleBtn.textContent = `¶ ${this.resolvedTitle}`;
    titleBtn.title = this.exists
      ? `Open "${this.target}"`
      : `Create & open "${this.target}"`;
    titleBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    titleBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      followWikilink(this.target, e.ctrlKey || e.metaKey, this.opts.onOpenWikilink, this.opts.onJumpToHeading);
    });

    const actions = document.createElement("div");
    actions.className = "md-transclusion-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "ghost-tool";
    editBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="ui-icon" aria-hidden="true"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>`;
    editBtn.title = "Edit ![[embed]] markdown";
    editBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const base = view.posAtDOM(card.parentElement ?? card);
      view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, base + 3) } });
      view.focus();
    });

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "ghost-tool";
    openBtn.textContent = "↗";
    openBtn.title = `Open "${this.target}"`;
    openBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    openBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      followWikilink(this.target, e.ctrlKey || e.metaKey, this.opts.onOpenWikilink, this.opts.onJumpToHeading);
    });

    actions.appendChild(editBtn);
    actions.appendChild(openBtn);
    head.appendChild(titleBtn);
    head.appendChild(actions);
    card.appendChild(head);

    const body = document.createElement("div");
    body.className = "md-transclusion-body";
    if (!this.exists) {
      const msg = document.createElement("div");
      msg.className = "muted";
      msg.textContent = `Note "${this.target}" not found — click title to create.`;
      body.appendChild(msg);
    } else if (this.excerptLines.length === 0) {
      const msg = document.createElement("div");
      msg.className = "muted";
      msg.textContent = "(Empty note)";
      body.appendChild(msg);
    } else {
      for (const ln of this.excerptLines) {
        const p = document.createElement("div");
        p.className = "md-transclusion-line";
        appendSafeInlineDom(p, ln, this.opts);
        body.appendChild(p);
      }
    }
    card.appendChild(body);
    return blockGap(card);
  }
  ignoreEvent() {
    return true;
  }
}

interface RichBlocks {
  decos: DecorationSet;
  /** Every block range whose rendering depends on whether the selection touches it. */
  regions: [number, number][];
}

/**
 * Wrap a block widget so its vertical gap is padding, not margin. CodeMirror does not
 * measure margins on block widgets, so a margin puts j/k on the wrong line.
 */
function blockGap(el: HTMLElement): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "cm-block-gap";
  wrap.appendChild(el);
  return wrap;
}

function selectionTouches(sel: EditorSelection, from: number, to: number): boolean {
  return sel.ranges.some((r) => r.from <= to && r.to >= from);
}

function buildRichBlockDecorations(
  state: EditorState,
  opts: LivePreviewCallbacks,
): RichBlocks {
  const decos: Range<Decoration>[] = [];
  const regions: [number, number][] = [];
  const doc = state.doc;
  const touches = (from: number, to: number) => {
    regions.push([from, to]);
    return selectionTouches(state.selection, from, to);
  };

  let inCode = false;
  let inComment = false;
  let ln = 1;
  while (ln <= doc.lines) {
    const line = doc.line(ln);
    const trimmed = line.text.trim();

    if (isBlockMarkerLine(trimmed)) {
      ln++;
      continue;
    }

    if (trimmed.startsWith("```")) {
      if (!inCode) {
        const fenceLang = trimmed.slice(3).trim().toLowerCase();
        if (fenceLang === "mermaid") {
          let endLn = ln + 1;
          const buf: string[] = [];
          while (endLn <= doc.lines && !doc.line(endLn).text.trim().startsWith("```")) {
            buf.push(doc.line(endLn).text);
            endLn++;
          }
          if (endLn <= doc.lines) {
            const code = buf.join("\n").trim();
            const blockFrom = line.from;
            const blockTo = doc.line(endLn).to;
            const svg = renderMermaidCached(code);
            if (svg && !touches(blockFrom, blockTo)) {
              const editPos = endLn > ln + 1 ? doc.line(ln + 1).from : line.to;
              decos.push(
                Decoration.replace({
                  widget: new MermaidBlockWidget(code, svg, editPos),
                  block: true,
                }).range(blockFrom, blockTo),
              );
            }
            ln = endLn + 1;
            continue;
          }
        }
      }
      inCode = !inCode;
      ln++;
      continue;
    }
    if (inCode) {
      ln++;
      continue;
    }
    if (trimmed === "%%") {
      inComment = !inComment;
      ln++;
      continue;
    }
    if (inComment) {
      ln++;
      continue;
    }

    // 1. Folded callout bodies (> [!type]- Title)
    const callout = parseCalloutHeader(line.text);
    if (callout && callout.fold === "closed") {
      let endLn = ln;
      while (
        endLn < doc.lines &&
        /^\s*>/.test(doc.line(endLn + 1).text) &&
        !CALLOUT_HEAD_RE.test(doc.line(endLn + 1).text)
      ) {
        endLn++;
      }
      if (endLn > ln) {
        const bodyStart = doc.line(ln + 1).from;
        const bodyEnd = doc.line(endLn).to;
        if (!touches(bodyStart, bodyEnd)) {
          decos.push(Decoration.replace({}).range(line.to, bodyEnd));
        }
        ln = endLn + 1;
        continue;
      }
    }

    // 2. Block math ($$...$$ single-line or multi-line)
    if (trimmed.startsWith("$$")) {
      let endLn = ln;
      let expr = "";
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        expr = trimmed.slice(2, -2).trim();
      } else {
        const buf: string[] = [];
        const firstRest = trimmed.slice(2).trim();
        if (firstRest) buf.push(firstRest);
        endLn = ln + 1;
        while (endLn <= doc.lines && !doc.line(endLn).text.trim().endsWith("$$")) {
          buf.push(doc.line(endLn).text);
          endLn++;
        }
        if (endLn <= doc.lines) {
          const endTrim = doc.line(endLn).text.trim();
          const beforeClose = endTrim.slice(0, -2).trim();
          if (beforeClose) buf.push(beforeClose);
        } else {
          endLn = doc.lines;
        }
        expr = buf.join("\n").trim();
      }
      const blockFrom = line.from;
      const blockTo = doc.line(endLn).to;
      if (expr && !touches(blockFrom, blockTo)) {
        const editPos = endLn > ln ? doc.line(ln + 1).from : line.from + 2;
        decos.push(
          Decoration.replace({
            widget: new MathBlockWidget(expr, editPos),
            block: true,
          }).range(blockFrom, blockTo),
        );
      }
      ln = endLn + 1;
      continue;
    }

    // 3. Standalone note transclusion (![[Page]] or ![[Page#Heading|Alias]])
    const transM = trimmed.match(/^!\[\[([^\]]+)\]\]$/);
    if (transM && !touches(line.from, line.to)) {
      const inner = transM[1];
      const pipe = inner.indexOf("|");
      const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
      const alias = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim() || target;
      const resolved = resolveTransclusionData(target, alias, opts.getAllNodes());
      decos.push(
        Decoration.replace({
          widget: new TransclusionWidget(
            target,
            alias,
            resolved.resolvedTitle,
            resolved.excerptLines,
            resolved.exists,
            line.from,
            opts,
          ),
          block: true,
        }).range(line.from, line.to),
      );
      ln++;
      continue;
    }

    // 3b. Standalone rich media line (audio / video / PDF)
    const mediaLine = parseStandaloneMediaLine(trimmed, opts.getBlobBaseUrl?.());
    if (mediaLine && !touches(line.from, line.to)) {
      decos.push(
        Decoration.replace({
          widget: new MediaBlockWidget(mediaLine, line.from),
          block: true,
        }).range(line.from, line.to),
      );
      ln++;
      continue;
    }

    // 4. Rendered GFM Pipe Table (when cursor is outside the table)
    if (
      line.text.includes("|") &&
      ln < doc.lines &&
      isMarkdownTableSeparator(doc.line(ln + 1).text)
    ) {
      const headers = splitMarkdownTableRow(line.text);
      const alignments = parseTableAlignments(doc.line(ln + 1).text, headers.length);
      const rows: string[][] = [];
      let endLn = ln + 1;
      while (endLn < doc.lines && doc.line(endLn + 1).text.trim().includes("|")) {
        endLn++;
        const rLine = doc.line(endLn);
        const cells = splitMarkdownTableRow(rLine.text);
        while (cells.length < headers.length) cells.push("");
        rows.push(cells.slice(0, headers.length));
      }
      const tableFrom = line.from;
      const tableTo = doc.line(endLn).to;
      if (!touches(tableFrom, tableTo)) {
        decos.push(
          Decoration.replace({
            widget: new MarkdownTableWidget(
              headers,
              alignments,
              rows,
              tableFrom,
              tableTo,
              opts,
            ),
            block: true,
          }).range(tableFrom, tableTo),
        );
      }
      ln = endLn + 1;
      continue;
    }

    ln++;
  }

  return { decos: Decoration.set(decos, true), regions };
}

const RICH_BLOCK_DELIM_RE = /[`%>$!\[\]|:]/;

function canMapRichBlocksIncrementally(blocks: RichBlocks, tr: Transaction): boolean {
  const oldDoc = tr.startState.doc;
  const newDoc = tr.state.doc;
  let needsRescan = false;

  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    if (needsRescan) return;
    // Line merges/splits can form or break multi-line rich blocks (tables, fences, callouts, math).
    if (inserted.lines > 1) {
      needsRescan = true;
      return;
    }
    const startLineA = oldDoc.lineAt(fromA);
    const endLineA = oldDoc.lineAt(toA);
    if (startLineA.number !== endLineA.number) {
      needsRescan = true;
      return;
    }
    // Check if the edited line (before or after) or its immediate neighbors contain rich-block syntax.
    const insText = inserted.toString();
    const newLineB = newDoc.lineAt(fromB);
    if (
      RICH_BLOCK_DELIM_RE.test(insText) ||
      RICH_BLOCK_DELIM_RE.test(startLineA.text) ||
      RICH_BLOCK_DELIM_RE.test(newLineB.text)
    ) {
      needsRescan = true;
      return;
    }
    if (startLineA.number > 1 && RICH_BLOCK_DELIM_RE.test(oldDoc.line(startLineA.number - 1).text)) {
      needsRescan = true;
      return;
    }
    if (
      startLineA.number < oldDoc.lines &&
      RICH_BLOCK_DELIM_RE.test(oldDoc.line(startLineA.number + 1).text)
    ) {
      needsRescan = true;
      return;
    }
    // Check if the edit touches or sits adjacent to any existing rich-block region.
    const lineFrom = startLineA.from;
    const lineTo = startLineA.to;
    for (let i = 0; i < blocks.regions.length; i++) {
      const [rFrom, rTo] = blocks.regions[i];
      if (lineFrom <= rTo + 1 && lineTo >= rFrom - 1) {
        needsRescan = true;
        return;
      }
    }
  });

  return !needsRescan;
}

export function makeRichBlockExtension(opts: LivePreviewCallbacks) {
  const field = StateField.define<RichBlocks>({
    create(state) {
      return buildRichBlockDecorations(state, opts);
    },
    update(blocks, tr) {
      if (!tr.docChanged && !tr.selection) return blocks;
      // A cursor move only matters when it enters or leaves a rendered block.
      if (!tr.docChanged) {
        const before = tr.startState.selection;
        const after = tr.state.selection;
        const flips = blocks.regions.some(
          ([from, to]) => selectionTouches(before, from, to) !== selectionTouches(after, from, to),
        );
        if (!flips) return blocks;
        return buildRichBlockDecorations(tr.state, opts);
      }

      // Fast path: typing plain prose outside rich blocks maps existing decorations & regions
      // through `tr.changes` in O(R) without rescanning the entire document.
      if (canMapRichBlocksIncrementally(blocks, tr)) {
        const mappedRegions: [number, number][] = blocks.regions.map(([from, to]) => [
          tr.changes.mapPos(from, 1),
          tr.changes.mapPos(to, -1),
        ]);
        const beforeSel = tr.startState.selection;
        const afterSel = tr.state.selection;
        let flips = false;
        for (let i = 0; i < blocks.regions.length; i++) {
          const [oldFrom, oldTo] = blocks.regions[i];
          const [newFrom, newTo] = mappedRegions[i];
          if (selectionTouches(beforeSel, oldFrom, oldTo) !== selectionTouches(afterSel, newFrom, newTo)) {
            flips = true;
            break;
          }
        }
        if (!flips) {
          return {
            decos: blocks.decos.map(tr.changes),
            regions: mappedRegions,
          };
        }
      }

      return buildRichBlockDecorations(tr.state, opts);
    },
    provide: (f) => EditorView.decorations.from(f, (blocks) => blocks.decos),
  });
  return field;
}
