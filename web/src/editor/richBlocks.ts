import { StateEffect, StateField, type EditorSelection, type EditorState, type Range, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { isBlockMarkerLine } from "../docEmbeds";
import {
  CALLOUT_HEAD_RE,
  extractDocumentHeadingsFromLines,
  followWikilink,
  isMarkdownTableSeparator,
  parseCalloutHeader,
  parseMarkdownBlocks,
  parseTableAlignments,
  splitMarkdownTableRow,
  stripInlineColorMarkup,
} from "../markdownHelpers";
import type { TrackrNode } from "../api";
import { renderMathHtml } from "../mathRender";
import {
  fetchBookmarkUnfurl,
  getCachedBookmarkUnfurl,
  parseStandaloneExternalEmbedLine,
  parseStandaloneMediaLine,
  type BookmarkUnfurl,
  type ExternalEmbedInfo,
  type StandaloneMediaLine,
} from "../mediaEmbeds";
import { isSafeEmbedPdfUrl, safeMediaUrl } from "../urlSafety";
import { appendSafeInlineDom, type LivePreviewCallbacks } from "./inlineWidgets";
import { MarkdownTableWidget } from "./tableWidget";
import {
  applyTranscludedBodyEditPreservingEmbeds,
  HYDRATE_TRANSCLUDED_NODE_EVENT,
  parseWikiImageEmbedInner,
  resolveRichTransclusionData,
  SAVE_TRANSCLUDED_NODE_EVENT,
  type HydrateTranscludedNodeDetail,
  type ParsedWikiImageEmbed,
  type SaveTranscludedNodeDetail,
} from "./transclusion";
import { exportCanvasToSvg, isCanvasPageNode, parseCanvasDocument } from "../canvasDiagram";

/* ============================================================================
 * Live Preview Rich Widgets (Callouts, Math, Tables, Transclusions)
 * ============================================================================ */

const MERMAID_CACHE_MAX = 64;
const mermaidSvgCache = new Map<string, string>();
type MermaidRenderer = typeof import("../mermaidRender").renderMermaidSvg;
let loadedMermaidRenderer: MermaidRenderer | null = null;
let mermaidLoadPromise: Promise<MermaidRenderer> | null = null;

function loadMermaidRenderer(): Promise<MermaidRenderer> {
  if (loadedMermaidRenderer) return Promise.resolve(loadedMermaidRenderer);
  if (!mermaidLoadPromise) {
    mermaidLoadPromise = import("../mermaidRender").then((m) => {
      loadedMermaidRenderer = m.renderMermaidSvg;
      return m.renderMermaidSvg;
    });
  }
  return mermaidLoadPromise;
}

function renderMermaidCachedSync(code: string): string | null {
  const hit = mermaidSvgCache.get(code);
  if (hit !== undefined) return hit;
  if (!loadedMermaidRenderer) return null;
  const svg = loadedMermaidRenderer(code).svg || "";
  if (mermaidSvgCache.size >= MERMAID_CACHE_MAX) {
    const first = mermaidSvgCache.keys().next().value;
    if (first !== undefined) mermaidSvgCache.delete(first);
  }
  mermaidSvgCache.set(code, svg);
  return svg;
}

function renderMermaidCachedAsync(code: string): Promise<string> {
  const hit = renderMermaidCachedSync(code);
  if (hit !== null) return Promise.resolve(hit);
  return loadMermaidRenderer().then((fn) => {
    const svg = fn(code).svg || "";
    if (mermaidSvgCache.size >= MERMAID_CACHE_MAX) {
      const first = mermaidSvgCache.keys().next().value;
      if (first !== undefined) mermaidSvgCache.delete(first);
    }
    mermaidSvgCache.set(code, svg);
    return svg;
  });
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
    readonly svg: string | null,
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
    if (this.svg !== null) {
      body.innerHTML = this.svg;
    } else {
      body.textContent = "Rendering diagram…";
      void renderMermaidCachedAsync(this.code).then((svg) => {
        if (!body.isConnected) return;
        if (svg) {
          body.innerHTML = svg;
        } else {
          const pre = document.createElement("pre");
          pre.textContent = this.code;
          body.replaceChildren(pre);
        }
        view.requestMeasure();
      });
    }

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
  get estimatedHeight() {
    if (this.media.kind === "pdf") return 496;
    if (this.media.kind === "video") return 320;
    return 88;
  }
  ignoreEvent() {
    return true;
  }
}

class ExternalEmbedWidget extends WidgetType {
  constructor(
    readonly embed: ExternalEmbedInfo,
    readonly editPos: number,
  ) {
    super();
  }
  get estimatedHeight() {
    if (this.embed.kind === "bookmark") return 66;
    if (this.embed.aspect === "compact") return 198;
    if (this.embed.aspect === "tall") return 392;
    return 420;
  }
  eq(other: ExternalEmbedWidget) {
    return (
      other.embed.embedUrl === this.embed.embedUrl &&
      other.embed.kind === this.embed.kind &&
      other.embed.title === this.embed.title &&
      other.embed.provider === this.embed.provider
    );
  }
  toDOM(view: EditorView) {
    const convertToPlainLink = (root: HTMLElement) => {
      const base = view.posAtDOM(root);
      const line = view.state.doc.lineAt(base);
      const label =
        this.embed.title && this.embed.title !== this.embed.hostname
          ? this.embed.title
          : this.embed.sourceUrl;
      const replacement = `[${label}](${this.embed.sourceUrl})`;
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: replacement },
        selection: { anchor: line.from + replacement.length },
      });
      view.focus();
    };

    if (this.embed.kind === "bookmark") {
      const card = document.createElement("div");
      card.className = "md-bookmark-card";

      const main = document.createElement("a");
      main.className = "md-bookmark-main";
      main.href = this.embed.sourceUrl;
      main.target = "_blank";
      main.rel = "noreferrer";

      const title = document.createElement("div");
      title.className = "md-bookmark-title";
      title.textContent = this.embed.title;

      const desc = document.createElement("div");
      desc.className = "md-bookmark-desc";
      desc.style.display = "none";

      const meta = document.createElement("div");
      meta.className = "md-bookmark-meta";

      const favImg = document.createElement("img");
      favImg.className = "md-bookmark-favicon";
      favImg.alt = "";
      favImg.loading = "lazy";
      favImg.decoding = "async";
      favImg.style.display = "none";
      favImg.addEventListener("error", () => {
        favImg.style.display = "none";
      });

      const metaText = document.createElement("span");
      metaText.className = "md-bookmark-meta-text";
      metaText.textContent = `${this.embed.hostname} · ${this.embed.sourceUrl}`;

      meta.appendChild(favImg);
      meta.appendChild(metaText);
      main.appendChild(title);
      main.appendChild(desc);
      main.appendChild(meta);

      const thumb = document.createElement("img");
      thumb.className = "md-bookmark-thumb";
      thumb.alt = "";
      thumb.loading = "lazy";
      thumb.decoding = "async";
      thumb.style.display = "none";
      thumb.addEventListener("error", () => {
        thumb.style.display = "none";
      });

      const applyUnfurl = (info: BookmarkUnfurl | null) => {
        if (!info) return;
        if (!this.embed.hasCustomTitle && info.title) {
          title.textContent = info.title;
        }
        if (info.description) {
          desc.textContent = info.description;
          desc.style.display = "";
        }
        if (info.site_name) {
          metaText.textContent = `${info.site_name} · ${this.embed.hostname}`;
        }
        if (info.favicon && /^https?:\/\//i.test(info.favicon)) {
          favImg.src = info.favicon;
          favImg.style.display = "";
        }
        if (info.image && /^https?:\/\//i.test(info.image)) {
          thumb.src = info.image;
          thumb.style.display = "";
        }
      };

      const cached = getCachedBookmarkUnfurl(this.embed.sourceUrl);
      if (cached !== undefined) {
        applyUnfurl(cached);
      } else {
        void fetchBookmarkUnfurl(this.embed.sourceUrl).then((info) => {
          if (card.isConnected) applyUnfurl(info);
        });
      }

      const actions = document.createElement("div");
      actions.className = "md-bookmark-actions";

      const linkBtn = document.createElement("button");
      linkBtn.type = "button";
      linkBtn.className = "cm-md-copy-btn";
      linkBtn.textContent = "Link";
      linkBtn.title = "Convert back to plain hyperlink";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "cm-md-copy-btn";
      editBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="ui-icon" aria-hidden="true"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>`;
      editBtn.title = "Edit markdown";

      actions.appendChild(linkBtn);
      actions.appendChild(editBtn);
      card.appendChild(main);
      card.appendChild(thumb);
      card.appendChild(actions);

      const root = blockGap(card);
      linkBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        convertToPlainLink(root);
      });
      editBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: { anchor: view.posAtDOM(root) } });
        view.focus();
      });
      return root;
    }

    const card = document.createElement("div");
    card.className = `md-media-card md-ext-embed-card is-${this.embed.provider}`;

    const head = document.createElement("div");
    head.className = "md-media-head";

    const title = document.createElement("span");
    title.className = "md-ext-embed-label";
    const badge = document.createElement("span");
    badge.className = "md-ext-embed-provider";
    badge.textContent = this.embed.providerLabel;
    title.appendChild(badge);
    if (this.embed.title && this.embed.title !== this.embed.providerLabel) {
      title.appendChild(document.createTextNode(this.embed.title));
    }

    const actions = document.createElement("div");
    actions.className = "row";
    actions.style.gap = "6px";

    const openLink = document.createElement("a");
    openLink.className = "md-link";
    openLink.href = this.embed.sourceUrl;
    openLink.target = "_blank";
    openLink.rel = "noreferrer";
    openLink.textContent = "Open ↗";
    actions.appendChild(openLink);

    const linkBtn = document.createElement("button");
    linkBtn.type = "button";
    linkBtn.className = "cm-md-copy-btn";
    linkBtn.textContent = "Link";
    linkBtn.title = "Convert back to plain hyperlink";
    actions.appendChild(linkBtn);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cm-md-copy-btn";
    editBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="ui-icon" aria-hidden="true"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>`;
    editBtn.title = "Edit markdown";
    actions.appendChild(editBtn);

    head.appendChild(title);
    head.appendChild(actions);
    card.appendChild(head);

    const frameWrap = document.createElement("div");
    frameWrap.className = `md-ext-embed-frame aspect-${this.embed.aspect.replace("/", "-")}`;
    const iframe = document.createElement("iframe");
    iframe.src = this.embed.embedUrl;
    iframe.title = this.embed.title;
    iframe.loading = "lazy";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.setAttribute(
      "allow",
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen",
    );
    iframe.setAttribute(
      "sandbox",
      "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox",
    );
    frameWrap.appendChild(iframe);
    card.appendChild(frameWrap);

    const root = blockGap(card);
    linkBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      convertToPlainLink(root);
    });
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

export interface ParsedToggleHeading {
  level: 0 | 1 | 2 | 3;
  text: string;
}

/** Parses optional `#`, `##`, `###` heading prefix inside a `<summary>` toggle title. */
export function parseToggleHeadingSummary(rawSummary: string): ParsedToggleHeading {
  const trimmed = (rawSummary || "").trim();
  const m = trimmed.match(/^(#{1,3})\s+([\s\S]+)$/);
  if (m) {
    return {
      level: m[1].length as 1 | 2 | 3,
      text: m[2].trim(),
    };
  }
  return {
    level: 0,
    text: trimmed || "Toggle",
  };
}

/** Formats a `<details>` toggle block cleanly while preserving open state and summary. */
export function formatToggleDetailsBlock(open: boolean, summary: string, body: string): string {
  const openTag = open ? "<details open>" : "<details>";
  const cleanSummary = summary.trim() || "Toggle";
  const cleanBody = body.replace(/\r\n/g, "\n").trim();
  if (!cleanBody) {
    return `${openTag}\n<summary>${cleanSummary}</summary>\n\n</details>`;
  }
  return `${openTag}\n<summary>${cleanSummary}</summary>\n\n${cleanBody}\n</details>`;
}

class ToggleBlockWidget extends WidgetType {
  constructor(
    readonly summary: string,
    readonly body: string,
    readonly open: boolean,
    readonly from: number,
    readonly to: number,
    readonly opts: LivePreviewCallbacks,
  ) {
    super();
  }
  eq(other: ToggleBlockWidget) {
    return (
      other.summary === this.summary &&
      other.body === this.body &&
      other.open === this.open
    );
  }
  toDOM(view: EditorView) {
    const parsedSum = parseToggleHeadingSummary(this.summary);
    const details = document.createElement("details");
    details.className =
      parsedSum.level > 0
        ? `md-toggle-block cm-md-toggle-block is-h${parsedSum.level}`
        : "md-toggle-block cm-md-toggle-block";
    if (this.open) details.open = true;

    const sum = document.createElement("summary");
    sum.className =
      parsedSum.level > 0
        ? `md-toggle-summary md-toggle-summary-h${parsedSum.level}`
        : "md-toggle-summary";
    const sumLabel = document.createElement("span");
    sumLabel.className = "md-toggle-summary-text";
    appendSafeInlineDom(sumLabel, parsedSum.text, this.opts);
    sum.appendChild(sumLabel);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "md-toggle-edit-btn";
    editBtn.textContent = "Edit";
    editBtn.title = "Edit toggle markdown";
    editBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const base = view.posAtDOM(details.parentElement ?? details);
      view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, base + 10) } });
      view.focus();
    });
    sum.appendChild(editBtn);
    details.appendChild(sum);

    const content = document.createElement("div");
    content.className = "md-toggle-body";
    content.title = "Click to edit toggle content inline";

    let currentBody = this.body;
    let inlineEditing = false;

    const renderBodyContent = (mdBody: string) => {
      content.innerHTML = "";
      if (mdBody.trim()) {
        for (const blk of parseMarkdownBlocks(mdBody)) {
          const el = document.createElement("div");
          el.className = blk.kind === "heading" ? `md-toggle-h h${Math.min(3, blk.level)}` : "md-toggle-line";
          if (blk.kind === "para" || blk.kind === "heading" || blk.kind === "quote") {
            appendSafeInlineDom(el, blk.text, this.opts);
          } else if (blk.kind === "bullet" || blk.kind === "ordered" || blk.kind === "task") {
            el.textContent = blk.kind === "task" ? (blk.checked ? "☑ " : "☐ ") : blk.kind === "ordered" ? `${blk.num}. ` : "• ";
            appendSafeInlineDom(el, blk.text, this.opts);
          } else if (blk.kind === "code") {
            const pre = document.createElement("pre");
            pre.className = "md-toggle-code";
            pre.textContent = blk.code;
            el.appendChild(pre);
          } else {
            continue;
          }
          content.appendChild(el);
        }
      } else {
        const empty = document.createElement("div");
        empty.className = "muted";
        empty.textContent = "Empty toggle — click to add content";
        content.appendChild(empty);
      }
    };

    const commitInlineBody = (nextBody: string) => {
      if (!inlineEditing) return;
      inlineEditing = false;
      const rootEl = details.parentElement ?? details;
      const base = view.posAtDOM(rootEl);
      if (base < 0) {
        renderBodyContent(currentBody);
        return;
      }
      const startLine = view.state.doc.lineAt(base);
      let endLine = startLine;
      if (!/<\/details>\s*$/i.test(startLine.text.trim())) {
        let scan = startLine.number + 1;
        while (scan <= view.state.doc.lines) {
          const lnObj = view.state.doc.line(scan);
          if (/^<\/details>\s*$/i.test(lnObj.text.trim())) {
            endLine = lnObj;
            break;
          }
          scan += 1;
        }
      }
      const replacement = formatToggleDetailsBlock(details.open, this.summary, nextBody);
      currentBody = nextBody.trim();
      view.dispatch({
        changes: { from: startLine.from, to: endLine.to, insert: replacement },
      });
      this.opts.onDocMutateSave(view.state.doc.toString());
      renderBodyContent(currentBody);
    };

    const enterInlineEdit = () => {
      if (inlineEditing) return;
      inlineEditing = true;
      content.innerHTML = "";
      const ta = document.createElement("textarea");
      ta.className = "md-toggle-inline-editor";
      ta.value = currentBody;
      ta.rows = Math.max(2, Math.min(12, currentBody.split("\n").length + 1));
      ta.placeholder = "Write toggle content (⌘↵ or click outside to save, Esc to cancel)…";
      let cancelled = false;
      ta.addEventListener("mousedown", (ev) => ev.stopPropagation());
      ta.addEventListener("click", (ev) => ev.stopPropagation());
      ta.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
          ev.preventDefault();
          commitInlineBody(ta.value);
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          cancelled = true;
          inlineEditing = false;
          renderBodyContent(currentBody);
        }
      });
      ta.addEventListener("blur", () => {
        if (cancelled) return;
        commitInlineBody(ta.value);
      });
      content.appendChild(ta);
      queueMicrotask(() => {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      });
    };

    renderBodyContent(currentBody);
    content.addEventListener("mousedown", (e) => {
      if (inlineEditing) {
        e.stopPropagation();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest("a, button, .md-wikilink, .md-tag")) return;
      e.preventDefault();
      e.stopPropagation();
    });
    content.addEventListener("click", (e) => {
      if (inlineEditing) {
        e.stopPropagation();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest("a, button, .md-wikilink, .md-tag")) return;
      e.preventDefault();
      e.stopPropagation();
      enterInlineEdit();
    });

    details.appendChild(content);

    details.addEventListener("toggle", () => {
      const base = view.posAtDOM(details.parentElement ?? details);
      if (base < 0) return;
      const line = view.state.doc.lineAt(base);
      const isOpen = details.open;
      const wantTag = isOpen ? "<details open>" : "<details>";
      if (line.text.trim() !== wantTag && /^<details(?:\s+open)?>$/i.test(line.text.trim())) {
        view.dispatch({
          changes: { from: line.from, to: line.to, insert: wantTag },
        });
        this.opts.onDocMutateSave(view.state.doc.toString());
      }
    });

    return blockGap(details);
  }
  ignoreEvent() {
    return true;
  }
}

class TocBlockWidget extends WidgetType {
  constructor(
    readonly headings: ReadonlyArray<{ level: number; text: string; lineIdx: number }>,
    readonly opts: LivePreviewCallbacks,
  ) {
    super();
  }
  eq(other: TocBlockWidget) {
    return (
      other.headings.length === this.headings.length &&
      other.headings.every((h, i) => h.text === this.headings[i]?.text && h.level === this.headings[i]?.level)
    );
  }
  toDOM() {
    const card = document.createElement("div");
    card.className = "md-toc-block";
    const head = document.createElement("div");
    head.className = "md-toc-title";
    head.textContent = "Table of contents";
    card.appendChild(head);
    if (this.headings.length === 0) {
      const empty = document.createElement("div");
      empty.className = "muted";
      empty.style.fontSize = "12px";
      empty.textContent = "Add headings (#, ##, ###) to populate this table of contents.";
      card.appendChild(empty);
      return blockGap(card);
    }
    const minLevel = Math.min(...this.headings.map((h) => h.level));
    const list = document.createElement("div");
    list.className = "md-toc-list";
    for (const h of this.headings) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "md-toc-item";
      btn.style.paddingLeft = `${Math.max(0, h.level - minLevel) * 14 + 6}px`;
      btn.textContent = stripInlineColorMarkup(h.text);
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.opts.onJumpToHeading(h.text);
      });
      list.appendChild(btn);
    }
    card.appendChild(list);
    return blockGap(card);
  }
  ignoreEvent() {
    return true;
  }
}

class WikiImageBlockWidget extends WidgetType {
  constructor(
    readonly image: ParsedWikiImageEmbed,
    readonly opts: LivePreviewCallbacks,
  ) {
    super();
  }
  eq(other: WikiImageBlockWidget) {
    return (
      other.image.src === this.image.src &&
      other.image.alt === this.image.alt &&
      other.image.width === this.image.width &&
      other.image.height === this.image.height
    );
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "cm-md-image-wrap cm-wiki-image-block";
    const safeSrc = safeMediaUrl(this.image.src, "image");
    if (!safeSrc) {
      const span = document.createElement("span");
      span.className = "muted";
      span.textContent = this.image.alt || "Blocked image";
      wrap.appendChild(span);
      return blockGap(wrap);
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
    const root = blockGap(wrap);
    img.addEventListener("mousedown", (e) => {
      if (e.altKey) {
        e.preventDefault();
        const base = view.posAtDOM(root);
        view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, base + 3) } });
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
      this.opts.onOpenLightbox(safeSrc, this.image.alt);
    });
    wrap.appendChild(img);
    return root;
  }
  ignoreEvent() {
    return true;
  }
}

export const refreshRichBlocksEffect = StateEffect.define<null>();

const requestedHydrationIds = new Set<number>();

class TransclusionWidget extends WidgetType {
  private readonly sourceOmitted: boolean;

  constructor(
    readonly target: string,
    readonly alias: string,
    readonly resolvedTitle: string,
    readonly rawBody: string,
    readonly exists: boolean,
    readonly editable: boolean,
    readonly sourceNode: TrackrNode | undefined,
    readonly blockId: string | undefined,
    readonly editPos: number,
    readonly opts: LivePreviewCallbacks,
  ) {
    super();
    this.sourceOmitted = Boolean(sourceNode?.body_omitted);
  }
  eq(other: TransclusionWidget) {
    return (
      other.target === this.target &&
      other.alias === this.alias &&
      other.exists === this.exists &&
      other.editable === this.editable &&
      other.rawBody === this.rawBody &&
      other.sourceOmitted === this.sourceOmitted
    );
  }
  toDOM(view: EditorView) {
    const isOmitted = this.sourceOmitted;
    if (this.sourceNode && isOmitted && !requestedHydrationIds.has(this.sourceNode.id)) {
      requestedHydrationIds.add(this.sourceNode.id);
      const hydrateCb = (
        this.opts as LivePreviewCallbacks & {
          onHydrateNode?: (nodeId: number) => Promise<TrackrNode | null> | void;
        }
      ).onHydrateNode;
      if (hydrateCb) {
        void Promise.resolve(hydrateCb(this.sourceNode.id)).finally(() => {
          requestedHydrationIds.delete(this.sourceNode!.id);
        });
      } else if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent<HydrateTranscludedNodeDetail>(HYDRATE_TRANSCLUDED_NODE_EVENT, {
            detail: { nodeId: this.sourceNode.id, workspaceId: this.sourceNode.workspace_id },
          }),
        );
        window.setTimeout(() => requestedHydrationIds.delete(this.sourceNode!.id), 4000);
      }
    } else if (this.sourceNode && !isOmitted) {
      requestedHydrationIds.delete(this.sourceNode.id);
    }

    const card = document.createElement("div");
    card.className = this.exists
      ? "md-transclusion-card synced"
      : "md-transclusion-card missing";

    const head = document.createElement("div");
    head.className = "md-transclusion-head";

    const titleBtn = document.createElement("button");
    titleBtn.type = "button";
    titleBtn.className = "md-transclusion-title";
    titleBtn.textContent = `↻ ${this.resolvedTitle}`;
    titleBtn.title = this.exists
      ? `Synced transclusion · Open "${this.target}"`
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

    const body = document.createElement("div");
    body.className = "md-transclusion-body";

    const renderReadBody = (mdText: string) => {
      body.innerHTML = "";
      if (!this.exists) {
        const msg = document.createElement("div");
        msg.className = "muted";
        msg.textContent = `Note "${this.target}" not found — click title to create.`;
        body.appendChild(msg);
        return;
      }
      if (this.sourceNode?.body_omitted) {
        const msg = document.createElement("div");
        msg.className = "muted";
        msg.textContent = "Loading synced note…";
        body.appendChild(msg);
        return;
      }
      if (this.sourceNode && isCanvasPageNode(this.sourceNode)) {
        const wrap = document.createElement("div");
        wrap.className = "cd-transclusion-svg-wrap";
        wrap.title = `Open canvas "${this.resolvedTitle}"`;
        const t = document.documentElement.dataset.theme ?? "dark";
        const theme = t === "light" || t === "paper" ? "light" : "dark";
        wrap.innerHTML = exportCanvasToSvg(parseCanvasDocument(this.sourceNode.body_md), {
          theme,
          padding: 28,
        });
        wrap.addEventListener("mousedown", (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        wrap.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          followWikilink(this.target, e.ctrlKey || e.metaKey, this.opts.onOpenWikilink, this.opts.onJumpToHeading);
        });
        body.appendChild(wrap);
        return;
      }
      const parsed = parseMarkdownBlocks(mdText).slice(0, 32);
      if (parsed.length === 0) {
        const msg = document.createElement("div");
        msg.className = "muted";
        msg.textContent = "(Empty note)";
        body.appendChild(msg);
        return;
      }
      for (const blk of parsed) {
        if (blk.kind === "heading") {
          const h = document.createElement("div");
          h.className = `md-transclusion-h h${Math.min(3, blk.level)}`;
          appendSafeInlineDom(h, blk.text, this.opts);
          body.appendChild(h);
        } else if (blk.kind === "para") {
          const p = document.createElement("div");
          p.className = "md-transclusion-line";
          appendSafeInlineDom(p, blk.text, this.opts);
          body.appendChild(p);
        } else if (blk.kind === "task" || blk.kind === "bullet" || blk.kind === "ordered") {
          const li = document.createElement("div");
          li.className =
            blk.kind === "task" && blk.checked
              ? "md-transclusion-li is-done"
              : "md-transclusion-li";
          li.textContent =
            blk.kind === "task"
              ? blk.checked
                ? "☑ "
                : "☐ "
              : blk.kind === "ordered"
                ? `${blk.num}. `
                : "• ";
          appendSafeInlineDom(li, blk.text, this.opts);
          body.appendChild(li);
        } else if (blk.kind === "quote") {
          const q = document.createElement("blockquote");
          q.className = "md-transclusion-quote";
          appendSafeInlineDom(q, blk.text, this.opts);
          body.appendChild(q);
        } else if (blk.kind === "callout") {
          const co = document.createElement("div");
          co.className = "md-transclusion-callout";
          const t = document.createElement("strong");
          t.textContent = blk.title;
          co.appendChild(t);
          if (blk.lines.length > 0) {
            const sub = document.createElement("div");
            appendSafeInlineDom(sub, blk.lines.slice(0, 4).join(" "), this.opts);
            co.appendChild(sub);
          }
          body.appendChild(co);
        } else if (blk.kind === "code") {
          const pre = document.createElement("pre");
          pre.className = "md-transclusion-code";
          pre.textContent = blk.code;
          body.appendChild(pre);
        }
      }
    };

    renderReadBody(this.rawBody);

    if (this.exists && this.editable && this.sourceNode) {
      const srcNode = this.sourceNode;
      let editingSynced = false;
      const syncEditBtn = document.createElement("button");
      syncEditBtn.type = "button";
      syncEditBtn.className = "ghost-tool";
      const srcOmitted = Boolean(srcNode.body_omitted);
      syncEditBtn.disabled = srcOmitted;
      syncEditBtn.textContent = srcOmitted ? "Loading…" : "Edit synced";
      syncEditBtn.title = srcOmitted
        ? "Loading full note content before editing"
        : "Edit this synced block inline — saves live to the source note";
      syncEditBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      syncEditBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (editingSynced) return;
        const latestSrc = this.opts.getAllNodes().find((n) => n.id === srcNode.id) ?? srcNode;
        if (latestSrc.body_omitted) return;
        editingSynced = true;
        body.innerHTML = "";
        const ta = document.createElement("textarea");
        ta.className = "md-transclusion-editor";
        ta.value = this.rawBody;
        ta.rows = Math.max(3, Math.min(12, this.rawBody.split("\n").length + 1));
        const controls = document.createElement("div");
        controls.className = "md-transclusion-edit-bar";
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "btn compact primary";
        saveBtn.textContent = "Save synced";
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "btn compact";
        cancelBtn.textContent = "Cancel";
        const commitSync = () => {
          const freshSrc = this.opts.getAllNodes().find((n) => n.id === srcNode.id) ?? srcNode;
          if (freshSrc.body_omitted) {
            editingSynced = false;
            renderReadBody(this.rawBody);
            return;
          }
          const nextFullBody = applyTranscludedBodyEditPreservingEmbeds(
            freshSrc.body_md,
            ta.value,
            this.blockId,
          );
          if (this.opts.onSaveTranscludedNode) {
            this.opts.onSaveTranscludedNode(freshSrc, nextFullBody);
          } else {
            window.dispatchEvent(
              new CustomEvent<SaveTranscludedNodeDetail>(SAVE_TRANSCLUDED_NODE_EVENT, {
                detail: { node: freshSrc, nextBody: nextFullBody },
              }),
            );
          }
          editingSynced = false;
          renderReadBody(ta.value);
        };
        saveBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          commitSync();
        });
        cancelBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          editingSynced = false;
          renderReadBody(this.rawBody);
        });
        ta.addEventListener("keydown", (ev) => {
          if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
            ev.preventDefault();
            commitSync();
          } else if (ev.key === "Escape") {
            ev.preventDefault();
            editingSynced = false;
            renderReadBody(this.rawBody);
          }
        });
        controls.appendChild(cancelBtn);
        controls.appendChild(saveBtn);
        body.appendChild(ta);
        body.appendChild(controls);
        queueMicrotask(() => ta.focus());
      });
      actions.appendChild(syncEditBtn);
    }

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "ghost-tool";
    editBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="ui-icon" aria-hidden="true"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>`;
    editBtn.title = "Edit ![[embed]] reference";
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
    card.appendChild(body);
    return blockGap(card);
  }
  ignoreEvent() {
    return true;
  }
}

export interface RichBlocks {
  decos: DecorationSet;
  /** Every block range whose rendering depends on whether the selection touches it. */
  regions: [number, number][];
  hasToc: boolean;
  /**
   * Closed multi-line delimiter blocks (fenced code, `%%` comment, multi-line `$$` math,
   * `<details>...</details>`) in sorted document order so dirty-range parsing knows
   * block boundaries without rescanning from line 1.
   */
  opaqueRanges?: [number, number][];
  /** True when the document has an unclosed fence/comment/math/details delimiter. */
  hasUnclosedDelimiter?: boolean;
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

interface ParsedRangeResult {
  decos: Range<Decoration>[];
  regions: [number, number][];
  opaqueRanges: [number, number][];
  hasToc: boolean;
  hasUnclosedDelimiter: boolean;
}

function parseRichBlocksInLineRange(
  state: EditorState,
  opts: LivePreviewCallbacks,
  startLn: number,
  endLn: number,
): ParsedRangeResult {
  const decos: Range<Decoration>[] = [];
  const regions: [number, number][] = [];
  const opaqueRanges: [number, number][] = [];
  const doc = state.doc;
  const maxLn = Math.min(doc.lines, endLn);
  const touches = (from: number, to: number) => {
    regions.push([from, to]);
    return selectionTouches(state.selection, from, to);
  };

  let inCode = false;
  let inComment = false;
  let hasToc = false;
  let hasUnclosedDelimiter = false;
  let ln = Math.max(1, startLn);
  while (ln <= maxLn) {
    const line = doc.line(ln);
    const trimmed = line.text.trim();

    if (isBlockMarkerLine(trimmed)) {
      ln++;
      continue;
    }

    if (trimmed.startsWith("```")) {
      if (!inCode) {
        const fenceLang = trimmed.slice(3).trim().toLowerCase();
        let closeLn = ln + 1;
        const buf: string[] = [];
        while (closeLn <= maxLn && !doc.line(closeLn).text.trim().startsWith("```")) {
          if (fenceLang === "mermaid") buf.push(doc.line(closeLn).text);
          closeLn++;
        }
        if (closeLn <= maxLn) {
          const blockFrom = line.from;
          const blockTo = doc.line(closeLn).to;
          opaqueRanges.push([blockFrom, blockTo]);
          if (fenceLang === "mermaid") {
            const code = buf.join("\n").trim();
            const svg = renderMermaidCachedSync(code);
            if (code && svg !== "" && !touches(blockFrom, blockTo)) {
              const editPos = closeLn > ln + 1 ? doc.line(ln + 1).from : line.to;
              decos.push(
                Decoration.replace({
                  widget: new MermaidBlockWidget(code, svg, editPos),
                  block: true,
                }).range(blockFrom, blockTo),
              );
            }
          }
          ln = closeLn + 1;
          continue;
        }
        hasUnclosedDelimiter = true;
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
      if (!inComment) {
        let closeLn = ln + 1;
        while (closeLn <= maxLn && doc.line(closeLn).text.trim() !== "%%") {
          closeLn++;
        }
        if (closeLn <= maxLn) {
          opaqueRanges.push([line.from, doc.line(closeLn).to]);
          ln = closeLn + 1;
          continue;
        }
        hasUnclosedDelimiter = true;
      }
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
      let blockEndLn = ln;
      while (
        blockEndLn < maxLn &&
        /^\s*>/.test(doc.line(blockEndLn + 1).text) &&
        !CALLOUT_HEAD_RE.test(doc.line(blockEndLn + 1).text)
      ) {
        blockEndLn++;
      }
      if (blockEndLn > ln) {
        const bodyStart = doc.line(ln + 1).from;
        const bodyEnd = doc.line(blockEndLn).to;
        if (!touches(bodyStart, bodyEnd)) {
          decos.push(Decoration.replace({}).range(line.to, bodyEnd));
        }
        ln = blockEndLn + 1;
        continue;
      }
    }

    // 2. Block math ($$...$$ single-line or multi-line)
    if (trimmed.startsWith("$$")) {
      let blockEndLn = ln;
      let expr = "";
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        expr = trimmed.slice(2, -2).trim();
      } else {
        const buf: string[] = [];
        const firstRest = trimmed.slice(2).trim();
        if (firstRest) buf.push(firstRest);
        blockEndLn = ln + 1;
        while (blockEndLn <= maxLn && !doc.line(blockEndLn).text.trim().endsWith("$$")) {
          buf.push(doc.line(blockEndLn).text);
          blockEndLn++;
        }
        if (blockEndLn <= maxLn) {
          const endTrim = doc.line(blockEndLn).text.trim();
          const beforeClose = endTrim.slice(0, -2).trim();
          if (beforeClose) buf.push(beforeClose);
          opaqueRanges.push([line.from, doc.line(blockEndLn).to]);
        } else {
          hasUnclosedDelimiter = true;
          blockEndLn = maxLn;
        }
        expr = buf.join("\n").trim();
      }
      const blockFrom = line.from;
      const blockTo = doc.line(blockEndLn).to;
      if (expr && !touches(blockFrom, blockTo)) {
        const editPos = blockEndLn > ln ? doc.line(ln + 1).from : line.from + 2;
        decos.push(
          Decoration.replace({
            widget: new MathBlockWidget(expr, editPos),
            block: true,
          }).range(blockFrom, blockTo),
        );
      }
      ln = blockEndLn + 1;
      continue;
    }

    // 2b. Inline Table of Contents (`[[_TOC_]]` or `[TOC]`)
    if (/^(?:\[\[_TOC_\]\]|\[TOC\])$/i.test(trimmed)) {
      hasToc = true;
      if (!touches(line.from, line.to)) {
        const headings = extractDocumentHeadingsFromLines(doc.iterLines());
        decos.push(
          Decoration.replace({
            widget: new TocBlockWidget(headings, opts),
            block: true,
          }).range(line.from, line.to),
        );
      }
      ln++;
      continue;
    }

    // 2c. Lightweight Toggle (`<details [open]><summary>...</summary>...</details>`)
    if (/^<details(?:\s+open)?>/i.test(trimmed)) {
      const open = /\bopen\b/i.test(trimmed);
      let summary = "Toggle";
      const bodyLines: string[] = [];
      let blockEndLn = ln;
      const inlineSum = trimmed.match(/<summary>([\s\S]*?)<\/summary>/i);
      if (inlineSum) summary = inlineSum[1].trim() || "Toggle";
      const closedOnSameLine = /<\/details>\s*$/i.test(trimmed);
      if (closedOnSameLine) {
        const inner = trimmed
          .replace(/^<details[^>]*>/i, "")
          .replace(/<summary>[\s\S]*?<\/summary>/i, "")
          .replace(/<\/details>\s*$/i, "")
          .trim();
        if (inner) bodyLines.push(inner);
      } else {
        let scan = ln + 1;
        while (scan <= maxLn) {
          const st = doc.line(scan).text;
          if (/^<\/details>\s*$/i.test(st.trim())) {
            blockEndLn = scan;
            break;
          }
          const sm = st.trim().match(/^<summary>([\s\S]*?)<\/summary>$/i);
          if (sm && bodyLines.length === 0) {
            summary = sm[1].trim() || "Toggle";
          } else {
            bodyLines.push(st);
          }
          scan++;
        }
        if (blockEndLn === ln) {
          hasUnclosedDelimiter = true;
        }
      }
      if (blockEndLn > ln || closedOnSameLine) {
        const blockFrom = line.from;
        const blockTo = doc.line(blockEndLn).to;
        if (blockEndLn > ln) opaqueRanges.push([blockFrom, blockTo]);
        if (!touches(blockFrom, blockTo)) {
          decos.push(
            Decoration.replace({
              widget: new ToggleBlockWidget(
                summary,
                bodyLines.join("\n").trim(),
                open,
                blockFrom,
                blockTo,
                opts,
              ),
              block: true,
            }).range(blockFrom, blockTo),
          );
        }
        ln = blockEndLn + 1;
        continue;
      }
    }

    // 3. Standalone wiki-image embed (![[img.png|300]]) or note transclusion (![[Page]], ![[Page#Heading]], ![[Page#^blockId]])
    const transM = trimmed.match(/^!\[\[([^\]]+)\]\]$/);
    if (transM && !touches(line.from, line.to)) {
      const inner = transM[1];
      const wikiImg = parseWikiImageEmbedInner(inner, opts.getBlobBaseUrl?.());
      if (wikiImg) {
        decos.push(
          Decoration.replace({
            widget: new WikiImageBlockWidget(wikiImg, opts),
            block: true,
          }).range(line.from, line.to),
        );
        ln++;
        continue;
      }
      const pipe = inner.indexOf("|");
      const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
      const alias = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim() || target;
      const resolved = resolveRichTransclusionData(target, alias, opts.getAllNodes());
      decos.push(
        Decoration.replace({
          widget: new TransclusionWidget(
            target,
            alias,
            resolved.resolvedTitle,
            resolved.rawBody,
            resolved.exists,
            Boolean(resolved.editable),
            resolved.sourceNode,
            resolved.blockId,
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

    // 3c. Standalone external link embed (YouTube, Vimeo, Spotify, Loom, Figma, CodePen, SoundCloud, Maps, Bookmark)
    const extEmbed = parseStandaloneExternalEmbedLine(trimmed);
    if (extEmbed && !touches(line.from, line.to)) {
      decos.push(
        Decoration.replace({
          widget: new ExternalEmbedWidget(extEmbed, line.from),
          block: true,
        }).range(line.from, line.to),
      );
      ln++;
      continue;
    }

    // 4. Rendered GFM Pipe Table (when cursor is outside the table)
    if (
      line.text.includes("|") &&
      ln < maxLn &&
      isMarkdownTableSeparator(doc.line(ln + 1).text)
    ) {
      const headers = splitMarkdownTableRow(line.text);
      const alignments = parseTableAlignments(doc.line(ln + 1).text, headers.length);
      const rows: string[][] = [];
      let blockEndLn = ln + 1;
      while (blockEndLn < maxLn && doc.line(blockEndLn + 1).text.trim().includes("|")) {
        blockEndLn++;
        const rLine = doc.line(blockEndLn);
        const cells = splitMarkdownTableRow(rLine.text);
        while (cells.length < headers.length) cells.push("");
        rows.push(cells.slice(0, headers.length));
      }
      const tableFrom = line.from;
      const tableTo = doc.line(blockEndLn).to;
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
      ln = blockEndLn + 1;
      continue;
    }

    ln++;
  }

  return { decos, regions, opaqueRanges, hasToc, hasUnclosedDelimiter };
}

export function buildRichBlockDecorations(
  state: EditorState,
  opts: LivePreviewCallbacks,
): RichBlocks {
  const res = parseRichBlocksInLineRange(state, opts, 1, state.doc.lines);
  return {
    decos: Decoration.set(res.decos, true),
    regions: res.regions,
    opaqueRanges: res.opaqueRanges,
    hasToc: res.hasToc,
    hasUnclosedDelimiter: res.hasUnclosedDelimiter,
  };
}

/**
 * Matches actual rich-block delimiters (`:::`, fenced code, `%%`, `$$`, `![`, `![[`, `[[_TOC_]]`,
 * `[TOC]`, pipe tables `|`, callout/blockquote `>`, HTML `<details>`/`<summary>`) without firing on
 * ordinary prose punctuation or standard `[[wikilink]]` lines.
 */
export const RICH_BLOCK_DELIM_RE =
  /:::|```|~~~|%%|\$\$|!\[|!\[\[|\[\[_TOC_\]\]|\[TOC\]|\||^\s*>|<\/?(?:details|summary)\b/i;

export function canMapRichBlocksIncrementally(blocks: RichBlocks, tr: Transaction): boolean {
  const oldDoc = tr.startState.doc;
  const newDoc = tr.state.doc;
  let needsRescan = false;

  const lineHasDelim = (text: string): boolean => {
    if (RICH_BLOCK_DELIM_RE.test(text)) return true;
    if (blocks.hasToc && /^\s*#{1,6}\s/.test(text)) return true;
    return false;
  };

  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    if (needsRescan) return;
    // Large multi-line pastes fall back to a clean full scan to keep this check bounded.
    if (inserted.lines > 20) {
      needsRescan = true;
      return;
    }
    const startLineA = oldDoc.lineAt(fromA);
    const endLineA = oldDoc.lineAt(toA);
    if (endLineA.number - startLineA.number > 20) {
      needsRescan = true;
      return;
    }
    const startLineB = newDoc.lineAt(fromB);
    const endLineB = newDoc.lineAt(toB);

    // Check inserted text, affected old/new lines, and immediate neighbors for actual rich-block delimiters.
    const insText = inserted.toString();
    if (RICH_BLOCK_DELIM_RE.test(insText)) {
      needsRescan = true;
      return;
    }
    const checkStartA = Math.max(1, startLineA.number - 1);
    const checkEndA = Math.min(oldDoc.lines, endLineA.number + 1);
    for (let ln = checkStartA; ln <= checkEndA; ln++) {
      if (lineHasDelim(oldDoc.line(ln).text)) {
        needsRescan = true;
        return;
      }
    }
    for (let ln = startLineB.number; ln <= endLineB.number; ln++) {
      if (lineHasDelim(newDoc.line(ln).text)) {
        needsRescan = true;
        return;
      }
    }
    // Check if the edit touches or sits adjacent to any existing rich-block region.
    const rangeFrom = startLineA.from;
    const rangeTo = endLineA.to;
    for (let i = 0; i < blocks.regions.length; i++) {
      const [rFrom, rTo] = blocks.regions[i];
      if (rangeFrom <= rTo + 1 && rangeTo >= rFrom - 1) {
        needsRescan = true;
        return;
      }
    }
  });

  return !needsRescan;
}

const BLOCK_CONTINUATION_RE = /\||^\s*>|^\s*(?:```|%%|\$\$|<\/?(?:details|summary)\b)/i;
const TOC_LINE_RE = /^(?:\[\[_TOC_\]\]|\[TOC\])$/i;

interface DelimiterCounts {
  fences: number;
  comments: number;
  mathLines: number;
  detailsOpen: number;
  detailsClose: number;
  tocLines: number;
}

function countBoundaryDelimiters(doc: EditorState["doc"], startLn: number, endLn: number): DelimiterCounts {
  const counts: DelimiterCounts = {
    fences: 0,
    comments: 0,
    mathLines: 0,
    detailsOpen: 0,
    detailsClose: 0,
    tocLines: 0,
  };
  const lo = Math.max(1, startLn);
  const hi = Math.min(doc.lines, endLn);
  for (let ln = lo; ln <= hi; ln++) {
    const trimmed = doc.line(ln).text.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("```")) counts.fences++;
    else if (trimmed === "%%") counts.comments++;
    if (trimmed.startsWith("$$") || trimmed.endsWith("$$")) counts.mathLines++;
    if (/^<details(?:\s+open)?>/i.test(trimmed)) counts.detailsOpen++;
    if (/<\/details>\s*$/i.test(trimmed)) counts.detailsClose++;
    if (TOC_LINE_RE.test(trimmed)) counts.tocLines++;
  }
  return counts;
}

/**
 * Incrementally re-parses only the contiguous block range around `tr.changes`
 * (expanding outward to blank/block boundaries so multi-line tables, callouts,
 * blockquotes, and `$$` math blocks remain exact), while preserving existing
 * decorations outside `[dirtyFrom, dirtyTo]` via `tr.changes`.
 *
 * Returns `null` when a fence/comment/math/details delimiter count changed across
 * the boundary (or an unclosed delimiter / TOC heading edit requires a full scan).
 */
export function updateRichBlocksInDirtyRange(
  blocks: RichBlocks,
  tr: Transaction,
  opts: LivePreviewCallbacks,
): RichBlocks | null {
  if (blocks.hasUnclosedDelimiter || !blocks.opaqueRanges) return null;

  const oldDoc = tr.startState.doc;
  const newDoc = tr.state.doc;

  let minFromA = Infinity;
  let maxToA = -1;
  let minFromB = Infinity;
  let maxToB = -1;
  let totalInsertedLines = 0;

  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    if (fromA < minFromA) minFromA = fromA;
    if (toA > maxToA) maxToA = toA;
    if (fromB < minFromB) minFromB = fromB;
    if (toB > maxToB) maxToB = toB;
    totalInsertedLines += inserted.lines;
  });

  if (minFromB === Infinity || totalInsertedLines > 80) return null;
  const oldSpanStartLn = oldDoc.lineAt(minFromA).number;
  const oldSpanEndLn = oldDoc.lineAt(maxToA).number;
  if (oldSpanEndLn - oldSpanStartLn > 80) return null;

  if (blocks.hasToc) {
    const newSpanStartLn = newDoc.lineAt(minFromB).number;
    const newSpanEndLn = newDoc.lineAt(maxToB).number;
    for (let ln = oldSpanStartLn; ln <= oldSpanEndLn; ln++) {
      const t = oldDoc.line(ln).text;
      if (/^\s*#{1,6}\s/.test(t) || TOC_LINE_RE.test(t.trim())) return null;
    }
    for (let ln = newSpanStartLn; ln <= newSpanEndLn; ln++) {
      const t = newDoc.line(ln).text;
      if (/^\s*#{1,6}\s/.test(t) || TOC_LINE_RE.test(t.trim())) return null;
    }
  }

  // Map existing regions and opaqueRanges into newDoc coordinates
  const mappedRegions: [number, number][] = blocks.regions.map(([from, to]) => [
    tr.changes.mapPos(from, -1),
    tr.changes.mapPos(to, 1),
  ]);
  const mappedOpaque: [number, number][] = blocks.opaqueRanges.map(([from, to]) => [
    tr.changes.mapPos(from, -1),
    tr.changes.mapPos(to, 1),
  ]);

  let dirtyStartLn = newDoc.lineAt(minFromB).number;
  let dirtyEndLn = newDoc.lineAt(maxToB).number;

  // Include any existing region or opaque block that touched the edited span in oldDoc
  const oldEditFrom = oldDoc.line(oldSpanStartLn).from;
  const oldEditTo = oldDoc.line(oldSpanEndLn).to;
  for (let i = 0; i < blocks.regions.length; i++) {
    const [rFrom, rTo] = blocks.regions[i];
    if (oldEditFrom <= rTo + 1 && oldEditTo >= rFrom - 1) {
      const [mFrom, mTo] = mappedRegions[i];
      dirtyStartLn = Math.min(dirtyStartLn, newDoc.lineAt(Math.max(0, Math.min(newDoc.length, mFrom))).number);
      dirtyEndLn = Math.max(dirtyEndLn, newDoc.lineAt(Math.max(0, Math.min(newDoc.length, mTo))).number);
    }
  }
  for (let i = 0; i < blocks.opaqueRanges.length; i++) {
    const [oFrom, oTo] = blocks.opaqueRanges[i];
    if (oldEditFrom <= oTo + 1 && oldEditTo >= oFrom - 1) {
      const [mFrom, mTo] = mappedOpaque[i];
      dirtyStartLn = Math.min(dirtyStartLn, newDoc.lineAt(Math.max(0, Math.min(newDoc.length, mFrom))).number);
      dirtyEndLn = Math.max(dirtyEndLn, newDoc.lineAt(Math.max(0, Math.min(newDoc.length, mTo))).number);
    }
  }

  // Expand outward to contiguous block boundaries and any overlapping mapped ranges
  const MAX_DIRTY_LINES = 300;
  let expanded = true;
  while (expanded) {
    expanded = false;
    // Include 1 non-blank neighbor above (e.g. table header above a newly typed separator)
    if (dirtyStartLn > 1 && newDoc.line(dirtyStartLn - 1).text.trim().length > 0) {
      const prevText = newDoc.line(dirtyStartLn - 1).text;
      const curText = newDoc.line(dirtyStartLn).text;
      if (BLOCK_CONTINUATION_RE.test(prevText) || BLOCK_CONTINUATION_RE.test(curText)) {
        dirtyStartLn--;
        expanded = true;
      }
    }
    while (dirtyStartLn > 1 && BLOCK_CONTINUATION_RE.test(newDoc.line(dirtyStartLn - 1).text)) {
      dirtyStartLn--;
      expanded = true;
      if (dirtyEndLn - dirtyStartLn > MAX_DIRTY_LINES) return null;
    }

    if (dirtyEndLn < newDoc.lines && newDoc.line(dirtyEndLn + 1).text.trim().length > 0) {
      const nextText = newDoc.line(dirtyEndLn + 1).text;
      const curText = newDoc.line(dirtyEndLn).text;
      if (BLOCK_CONTINUATION_RE.test(nextText) || BLOCK_CONTINUATION_RE.test(curText)) {
        dirtyEndLn++;
        expanded = true;
      }
    }
    while (dirtyEndLn < newDoc.lines && BLOCK_CONTINUATION_RE.test(newDoc.line(dirtyEndLn + 1).text)) {
      dirtyEndLn++;
      expanded = true;
      if (dirtyEndLn - dirtyStartLn > MAX_DIRTY_LINES) return null;
    }

    const curFrom = newDoc.line(dirtyStartLn).from;
    const curTo = newDoc.line(dirtyEndLn).to;
    for (let i = 0; i < mappedRegions.length; i++) {
      const [mFrom, mTo] = mappedRegions[i];
      if (mFrom <= curTo + 1 && mTo >= curFrom - 1) {
        const sLn = newDoc.lineAt(Math.max(0, Math.min(newDoc.length, mFrom))).number;
        const eLn = newDoc.lineAt(Math.max(0, Math.min(newDoc.length, mTo))).number;
        if (sLn < dirtyStartLn) {
          dirtyStartLn = sLn;
          expanded = true;
        }
        if (eLn > dirtyEndLn) {
          dirtyEndLn = eLn;
          expanded = true;
        }
      }
    }
    for (let i = 0; i < mappedOpaque.length; i++) {
      const [mFrom, mTo] = mappedOpaque[i];
      if (mFrom <= curTo + 1 && mTo >= curFrom - 1) {
        const sLn = newDoc.lineAt(Math.max(0, Math.min(newDoc.length, mFrom))).number;
        const eLn = newDoc.lineAt(Math.max(0, Math.min(newDoc.length, mTo))).number;
        if (sLn < dirtyStartLn) {
          dirtyStartLn = sLn;
          expanded = true;
        }
        if (eLn > dirtyEndLn) {
          dirtyEndLn = eLn;
          expanded = true;
        }
      }
    }
    if (dirtyEndLn - dirtyStartLn > MAX_DIRTY_LINES) return null;
  }

  const dirtyFrom = newDoc.line(dirtyStartLn).from;
  const dirtyTo = newDoc.line(dirtyEndLn).to;

  // Verify fence / comment / math / details / TOC delimiter parity across the dirty boundary
  const inv = tr.changes.invert(oldDoc);
  const oldDirtyFrom = Math.max(0, Math.min(oldDoc.length, inv.mapPos(dirtyFrom, -1)));
  const oldDirtyTo = Math.max(oldDirtyFrom, Math.min(oldDoc.length, inv.mapPos(dirtyTo, 1)));
  const oldDirtyStartLn = oldDoc.lineAt(oldDirtyFrom).number;
  const oldDirtyEndLn = oldDoc.lineAt(oldDirtyTo).number;

  const oldCounts = countBoundaryDelimiters(oldDoc, oldDirtyStartLn, oldDirtyEndLn);
  const newCounts = countBoundaryDelimiters(newDoc, dirtyStartLn, dirtyEndLn);
  if (
    oldCounts.fences !== newCounts.fences ||
    oldCounts.comments !== newCounts.comments ||
    oldCounts.mathLines !== newCounts.mathLines ||
    oldCounts.detailsOpen !== newCounts.detailsOpen ||
    oldCounts.detailsClose !== newCounts.detailsClose ||
    oldCounts.tocLines !== newCounts.tocLines
  ) {
    return null;
  }

  // If selection flipped on any region strictly OUTSIDE [dirtyFrom, dirtyTo], fall back to full scan
  const beforeSel = tr.startState.selection;
  const afterSel = tr.state.selection;
  for (let i = 0; i < blocks.regions.length; i++) {
    const [mFrom, mTo] = mappedRegions[i];
    if (mTo < dirtyFrom || mFrom > dirtyTo) {
      const [oldFrom, oldTo] = blocks.regions[i];
      if (selectionTouches(beforeSel, oldFrom, oldTo) !== selectionTouches(afterSel, mFrom, mTo)) {
        return null;
      }
    }
  }

  // Re-parse ONLY [dirtyStartLn .. dirtyEndLn]
  const parsed = parseRichBlocksInLineRange(tr.state, opts, dirtyStartLn, dirtyEndLn);
  if (parsed.hasUnclosedDelimiter) return null;

  // Splice decorations: keep existing mapped decos outside [dirtyFrom, dirtyTo] and insert parsed decos
  const nextDecos = blocks.decos.map(tr.changes).update({
    filter: (from, to) => to < dirtyFrom || from > dirtyTo,
    add: parsed.decos,
    sort: true,
  });

  const nextRegions: [number, number][] = [];
  for (let i = 0; i < mappedRegions.length; i++) {
    const [mFrom, mTo] = mappedRegions[i];
    if (mTo < dirtyFrom || mFrom > dirtyTo) nextRegions.push([mFrom, mTo]);
  }
  for (let i = 0; i < parsed.regions.length; i++) {
    nextRegions.push(parsed.regions[i]);
  }
  nextRegions.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const nextOpaque: [number, number][] = [];
  for (let i = 0; i < mappedOpaque.length; i++) {
    const [mFrom, mTo] = mappedOpaque[i];
    if (mTo < dirtyFrom || mFrom > dirtyTo) nextOpaque.push([mFrom, mTo]);
  }
  for (let i = 0; i < parsed.opaqueRanges.length; i++) {
    nextOpaque.push(parsed.opaqueRanges[i]);
  }
  nextOpaque.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  return {
    decos: nextDecos,
    regions: nextRegions,
    opaqueRanges: nextOpaque,
    hasToc: blocks.hasToc || parsed.hasToc,
    hasUnclosedDelimiter: false,
  };
}

export function makeRichBlockExtension(opts: LivePreviewCallbacks) {
  const field = StateField.define<RichBlocks>({
    create(state) {
      return buildRichBlockDecorations(state, opts);
    },
    update(blocks, tr) {
      if (tr.effects.some((e) => e.is(refreshRichBlocksEffect))) {
        return buildRichBlockDecorations(tr.state, opts);
      }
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

      // Fast path 1: typing plain prose (including colons and Enter) outside rich blocks maps
      // existing decorations & regions through `tr.changes` in O(R) without rescanning the document.
      if (canMapRichBlocksIncrementally(blocks, tr)) {
        const mappedRegions: [number, number][] = blocks.regions.map(([from, to]) => [
          tr.changes.mapPos(from, 1),
          tr.changes.mapPos(to, -1),
        ]);
        const mappedOpaque: [number, number][] | undefined = blocks.opaqueRanges?.map(([from, to]) => [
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
            opaqueRanges: mappedOpaque,
            hasToc: blocks.hasToc,
            hasUnclosedDelimiter: blocks.hasUnclosedDelimiter,
          };
        }
      }

      // Fast path 2: incremental dirty-range re-parse around `tr.changes` (tables, callouts,
      // blockquotes, existing math blocks) without rescanning the rest of the document.
      const partial = updateRichBlocksInDirtyRange(blocks, tr, opts);
      if (partial) return partial;

      return buildRichBlockDecorations(tr.state, opts);
    },
    provide: (f) => EditorView.decorations.from(f, (blocks) => blocks.decos),
  });
  return field;
}
