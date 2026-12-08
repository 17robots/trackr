import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { Compartment, EditorState, Prec, StateField, type Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  keymap,
  placeholder as cmPlaceholder,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { getCM, Vim, vim } from "@replit/codemirror-vim";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  type Element as SolidElement,
} from "solid-js";
import { Portal } from "@solidjs/web";
import { isCanvasPageNode, parseCanvasDocument } from "./canvasDiagram";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "./dragTransfer";
import {
  getNodeTitleMap,
  getNodeTitleSet,
  isImageMime,
  isTemplateNode,
  isTrashedNode,
  resolveBlobUrl,
  type Attachment,
  type BacklinkEntry,
  type PageTemplate,
  type TrackrNode,
} from "./api";
import { EMBED_MARKER_RE, formatEmbedMarker } from "./docEmbeds";
import {
  CALLOUT_HEAD_RE,
  computeSelectionWrap,
  extractDocumentHeadings,
  extractFootnoteDefs,
  extractHeadingSection,
  findAllMatchesInText,
  FOOTNOTE_DEF_RE,
  formatSmartUrlPaste,
  highlightCodeLine,
  INLINE_TOKEN_RE,
  isMarkdownTableSeparator,
  listIndentLevel,
  mutateMarkdownTable,
  parseCalloutHeader,
  parseMarkdownBlocks,
  parseTableAlignments,
  parseWikilinkRef,
  serializeMarkdownTable,
  slugifyHeading,
  splitMarkdownTableRow,
  toggleCalloutFoldLine,
  tokenizeInline,
  trimAutoLinkTrailing,
  type CalloutFold,
  type CalloutTone,
  type FootnoteDef,
  type MarkdownTableAction,
  type MarkdownTableData,
  type TableAlign,
} from "./markdownHelpers";
import { renderMathHtml } from "./mathRender";
import { findUnlinkedMentions, linkUnlinkedMentionInBody } from "./vaultGraph";
import { writeClipboardText } from "./clipboardText";

export type ObsidianMode = "live" | "source" | "preview";

export interface ObsidianEditorProps {
  value: string;
  mode: ObsidianMode;
  onModeChange: (next: ObsidianMode) => void;
  onBlur?: () => void;
  expanded?: boolean;
  compact?: boolean;
  placeholder?: string;
  allNodes?: TrackrNode[];
  currentNode?: TrackrNode;
  backlinks?: BacklinkEntry[];
  onLinkUnlinkedMention?: (sourceNode: TrackrNode, nextBody: string) => void;
  pageTemplates?: PageTemplate[];
  blobBaseUrl?: string;
  onUploadFile?: (file: File) => Promise<Attachment | null>;
  embedBlockIds?: number[];
  renderEmbed?: (
    blockId: number,
    nav: { exitUp: () => void; exitDown: () => void },
  ) => SolidElement;
  onEmbedCollection?: (
    viewType?: "table" | "board" | "calendar",
  ) => Promise<number | null> | void;
  onEmbedContainer?: () => Promise<number | null> | void;
  onEmbedSubPage?: () => Promise<number | null> | void;
  onEmbedColumns?: () => Promise<number | null> | void;
  onEmbedSection?: () => Promise<number | null> | void;
  onEmbedButton?: () => Promise<number | null> | void;
  onEmbedCanvas?: () => Promise<number | null> | void;
  onOpenEmbedMenu?: () => void;
  onDropNodesIntoEditor?: (nodeIds: number[]) => Promise<number[]>;
  onExitUp?: () => void;
  onExitDown?: () => void;
  onOpenWikilink?: (targetTitle: string, inNewTab?: boolean) => void;
  onClickTag?: (tag: string) => void;
  scrollToHeading?: string | null;
  vimMode?: boolean;
  onVimStatusChange?: (info: { mode: string; line: number; col: number }) => void;
  onOpenNode?: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onChange: (next: string) => void;
  onSave: (next: string) => void;
}

type SlashCategory = "Text" | "Lists" | "Blocks" | "Media" | "Templates";

interface SlashCommandItem {
  id: string;
  category: SlashCategory;
  label: string;
  hint: string;
  icon: string;
  keywords: string;
  insert: () => { text: string; cursorOffset?: number };
  action?: () => void;
}

function localTodayStr(): string {
  const d = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const BASE_SLASH_COMMANDS: SlashCommandItem[] = [
  { id: "h1", category: "Text", label: "Heading 1", hint: "#", icon: "H1", keywords: "h1 heading title big", insert: () => ({ text: "# " }) },
  { id: "h2", category: "Text", label: "Heading 2", hint: "##", icon: "H2", keywords: "h2 heading section", insert: () => ({ text: "## " }) },
  { id: "h3", category: "Text", label: "Heading 3", hint: "###", icon: "H3", keywords: "h3 heading sub", insert: () => ({ text: "### " }) },
  { id: "todo", category: "Lists", label: "To-do list", hint: "- [ ]", icon: "✓", keywords: "todo task check checkbox", insert: () => ({ text: "- [ ] " }) },
  { id: "bullet", category: "Lists", label: "Bulleted list", hint: "-", icon: "•", keywords: "bullet list ul", insert: () => ({ text: "- " }) },
  { id: "numbered", category: "Lists", label: "Numbered list", hint: "1.", icon: "1.", keywords: "number ordered list ol", insert: () => ({ text: "1. " }) },
  { id: "quote", category: "Blocks", label: "Quote", hint: ">", icon: "❝", keywords: "quote blockquote", insert: () => ({ text: "> " }) },
  { id: "callout", category: "Blocks", label: "Callout", hint: "[!note]", icon: "◈", keywords: "callout note tip info", insert: () => ({ text: "> [!note]\n> " }) },
  { id: "callout-fold", category: "Blocks", label: "Collapsible callout", hint: "[!note]-", icon: "▸", keywords: "callout fold collapse toggle spoiler", insert: () => ({ text: "> [!note]- Details\n> " }) },
  { id: "code", category: "Blocks", label: "Code block", hint: "```", icon: "</>", keywords: "code snippet fence", insert: () => ({ text: "```\n\n```", cursorOffset: 4 }) },
  { id: "math", category: "Blocks", label: "Math block (LaTeX)", hint: "$$", icon: "Σ", keywords: "math latex formula equation tex", insert: () => ({ text: "$$\n\n$$", cursorOffset: 3 }) },
  { id: "divider", category: "Blocks", label: "Divider", hint: "---", icon: "—", keywords: "divider hr line separator", insert: () => ({ text: "---\n" }) },
  { id: "table", category: "Blocks", label: "Table", hint: "| col |", icon: "⊞", keywords: "table grid", insert: () => ({ text: "| Column 1 | Column 2 |\n| :--- | :--- |\n|  |  |", cursorOffset: 2 }) },
  { id: "footnote", category: "Blocks", label: "Footnote", hint: "[^1]", icon: "¹", keywords: "footnote reference note citation", insert: () => ({ text: "[^1]\n\n[^1]: ", cursorOffset: 4 }) },
  { id: "comment", category: "Blocks", label: "Hidden comment", hint: "%%", icon: "◌", keywords: "comment hidden author note", insert: () => ({ text: "%%  %%", cursorOffset: 3 }) },
  { id: "today", category: "Blocks", label: "Today's date", hint: localTodayStr(), icon: "◷", keywords: "today date now", insert: () => ({ text: localTodayStr() }) },
];

/* ============================================================================
 * CodeMirror 6 Widgets for Obsidian-style Live Preview
 * ============================================================================ */

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly bracketPos: number,
    readonly onAfterToggle: (nextDoc: string) => void,
  ) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked && other.bracketPos === this.bracketPos;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-md-checkbox-wrap";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "cm-md-checkbox";
    input.checked = this.checked;
    input.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    input.addEventListener("click", (e) => {
      e.stopPropagation();
      const pos = this.bracketPos;
      if (pos < 0 || pos + 3 > view.state.doc.length) return;
      const replacement = this.checked ? "[ ]" : "[x]";
      view.dispatch({
        changes: { from: pos, to: pos + 3, insert: replacement },
      });
      this.onAfterToggle(view.state.doc.toString());
    });
    wrap.appendChild(input);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-md-bullet-dot";
    span.textContent = "•";
    return span;
  }
  ignoreEvent() {
    return false;
  }
}

class HrWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const hr = document.createElement("span");
    hr.className = "cm-md-hr-widget";
    return hr;
  }
  ignoreEvent() {
    return false;
  }
}

class CodeFenceCapWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly codeText: string,
    readonly isEnd: boolean,
  ) {
    super();
  }
  eq(other: CodeFenceCapWidget) {
    return (
      other.lang === this.lang &&
      other.codeText === this.codeText &&
      other.isEnd === this.isEnd
    );
  }
  toDOM() {
    const wrap = document.createElement("span");
    wrap.className = this.isEnd ? "cm-md-fence-cap is-end" : "cm-md-fence-cap";
    if (this.isEnd) return wrap;
    const langEl = document.createElement("span");
    langEl.className = "cm-md-fence-lang";
    langEl.textContent = this.lang || "code";
    wrap.appendChild(langEl);
    if (this.codeText) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cm-md-copy-btn";
      btn.textContent = "Copy";
      btn.title = "Copy code block";
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        void writeClipboardText(this.codeText).then((ok) => {
          if (!ok) return;
          btn.textContent = "✓ Copied";
          btn.classList.add("copied");
          window.setTimeout(() => {
            btn.textContent = "Copy";
            btn.classList.remove("copied");
          }, 1400);
        });
      });
      wrap.appendChild(btn);
    }
    return wrap;
  }
  ignoreEvent(event: Event) {
    const t = event.target as HTMLElement | null;
    return Boolean(t?.closest(".cm-md-copy-btn"));
  }
}

class WikilinkWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly label: string,
    readonly exists: boolean,
    readonly from: number,
    readonly onOpen: (target: string, inNewTab?: boolean) => void,
  ) {
    super();
  }
  eq(other: WikilinkWidget) {
    return (
      other.target === this.target &&
      other.label === this.label &&
      other.exists === this.exists &&
      other.from === this.from
    );
  }
  toDOM(view: EditorView) {
    const btn = document.createElement("span");
    btn.className = this.exists ? "cm-md-wikilink" : "cm-md-wikilink missing";
    btn.textContent = this.label;
    btn.title = this.exists
      ? `Click to open "${this.target}" · Ctrl/⌘-click for new tab · Alt-click to edit`
      : `Click to create "${this.target}" · Ctrl/⌘-click for new tab · Alt-click to edit`;
    btn.addEventListener("mousedown", (e) => {
      if (e.altKey) {
        // Alt-click moves cursor inside to edit the raw [[wikilink]]
        e.preventDefault();
        view.dispatch({ selection: { anchor: this.from + 2 } });
        view.focus();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    });
    btn.addEventListener("click", (e) => {
      if (e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      this.onOpen(this.target, e.ctrlKey || e.metaKey);
    });
    btn.addEventListener("auxclick", (e) => {
      if (e.button === 1) {
        e.preventDefault();
        e.stopPropagation();
        this.onOpen(this.target, true);
      }
    });
    return btn;
  }
  ignoreEvent() {
    return true;
  }
}

class ExternalLinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly href: string,
    readonly from: number,
  ) {
    super();
  }
  eq(other: ExternalLinkWidget) {
    return other.label === this.label && other.href === this.href && other.from === this.from;
  }
  toDOM(view: EditorView) {
    const a = document.createElement("a");
    a.className = "cm-md-link";
    a.href = this.href;
    a.target = "_blank";
    a.rel = "noreferrer";
    a.textContent = this.label;
    a.title = `${this.href} · Alt-click to edit`;
    a.addEventListener("mousedown", (e) => {
      if (e.altKey) {
        e.preventDefault();
        view.dispatch({ selection: { anchor: this.from + 1 } });
        view.focus();
        return;
      }
      e.stopPropagation();
    });
    a.addEventListener("click", (e) => {
      if (e.altKey) {
        e.preventDefault();
        return;
      }
      e.stopPropagation();
    });
    return a;
  }
  ignoreEvent() {
    return true;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly alt: string,
    readonly src: string,
    readonly from: number,
    readonly onOpenLightbox: (src: string, alt: string) => void,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return other.alt === this.alt && other.src === this.src && other.from === this.from;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-md-image-wrap";
    const img = document.createElement("img");
    img.className = "cm-md-image";
    img.src = this.src;
    img.alt = this.alt || "Image";
    img.loading = "lazy";
    img.title = `${this.alt || "Image"} · Click to zoom · Alt-click to edit markdown`;
    img.addEventListener("mousedown", (e) => {
      if (e.altKey) {
        e.preventDefault();
        view.dispatch({ selection: { anchor: this.from + 2 } });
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
      this.onOpenLightbox(this.src, this.alt);
    });
    wrap.appendChild(img);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

/* ============================================================================
 * Live Preview Rich Widgets (Callouts, Math, Tables, Transclusions, Footnotes, Tags)
 * ============================================================================ */

interface LivePreviewCallbacks {
  getAllNodes: () => TrackrNode[];
  getBlobBaseUrl: () => string | undefined;
  onOpenWikilink: (target: string, inNewTab?: boolean) => void;
  onJumpToHeading: (heading: string) => void;
  onClickTag: (tag: string) => void;
  onOpenLightbox: (src: string, alt: string) => void;
  onDocMutateSave: (nextDoc: string) => void;
}

function appendSafeInlineDom(
  parent: HTMLElement,
  text: string,
  opts: Pick<LivePreviewCallbacks, "getAllNodes" | "getBlobBaseUrl" | "onOpenWikilink" | "onJumpToHeading" | "onClickTag">,
) {
  const allNodes = opts.getAllNodes();
  for (const tok of tokenizeInline(text)) {
    if (tok.kind === "comment") continue;
    if (tok.kind === "bolditalic") {
      const strong = document.createElement("strong");
      const em = document.createElement("em");
      em.textContent = tok.text;
      strong.appendChild(em);
      parent.appendChild(strong);
    } else if (tok.kind === "bold") {
      const el = document.createElement("strong");
      el.textContent = tok.text;
      parent.appendChild(el);
    } else if (tok.kind === "italic") {
      const el = document.createElement("em");
      el.textContent = tok.text;
      parent.appendChild(el);
    } else if (tok.kind === "strike") {
      const el = document.createElement("del");
      el.className = "md-strike";
      el.textContent = tok.text;
      parent.appendChild(el);
    } else if (tok.kind === "highlight") {
      const el = document.createElement("mark");
      el.className = "md-highlight";
      el.textContent = tok.text;
      parent.appendChild(el);
    } else if (tok.kind === "code") {
      const el = document.createElement("code");
      el.className = "md-code";
      el.textContent = tok.text;
      parent.appendChild(el);
    } else if (tok.kind === "math") {
      const el = document.createElement("span");
      el.className = "md-math-inline";
      el.innerHTML = renderMathHtml(tok.expr);
      parent.appendChild(el);
    } else if (tok.kind === "wikilink") {
      const ref = parseWikilinkRef(tok.target);
      const exists =
        !ref.page ||
        allNodes.some((n) => n.title.trim().toLowerCase() === ref.page.toLowerCase());
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = exists ? "md-wikilink" : "md-wikilink missing";
      btn.textContent = tok.label;
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!ref.page && ref.heading) {
          opts.onJumpToHeading(ref.heading);
        } else {
          opts.onOpenWikilink(tok.target, e.ctrlKey || e.metaKey);
        }
      });
      parent.appendChild(btn);
    } else if (tok.kind === "link" || tok.kind === "autolink") {
      const href =
        tok.kind === "link"
          ? resolveBlobUrl(opts.getBlobBaseUrl(), tok.href)
          : tok.href;
      const a = document.createElement("a");
      a.className = "md-link";
      a.href = href;
      a.target = "_blank";
      a.rel = "noreferrer";
      a.textContent = tok.kind === "link" ? tok.label : tok.href.replace(/^https?:\/\//i, "");
      a.addEventListener("mousedown", (e) => e.stopPropagation());
      a.addEventListener("click", (e) => e.stopPropagation());
      parent.appendChild(a);
    } else if (tok.kind === "tag") {
      const span = document.createElement("span");
      span.className = "md-tag-pill";
      span.textContent = `#${tok.tag}`;
      span.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      span.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        opts.onClickTag(tok.tag);
      });
      parent.appendChild(span);
    } else if (tok.kind === "footnote") {
      const sup = document.createElement("sup");
      sup.className = "md-footnote-ref";
      sup.textContent = `[${tok.id}]`;
      parent.appendChild(sup);
    } else if (tok.kind === "text") {
      parent.appendChild(document.createTextNode(tok.text));
    }
  }
}

class CalloutHeaderWidget extends WidgetType {
  constructor(
    readonly icon: string,
    readonly title: string,
    readonly tone: CalloutTone,
    readonly fold: CalloutFold,
    readonly hasBody: boolean,
    readonly lineFrom: number,
    readonly lineTo: number,
    readonly onAfterToggle: (nextDoc: string) => void,
  ) {
    super();
  }
  eq(other: CalloutHeaderWidget) {
    return (
      other.icon === this.icon &&
      other.title === this.title &&
      other.tone === this.tone &&
      other.fold === this.fold &&
      other.hasBody === this.hasBody &&
      other.lineFrom === this.lineFrom &&
      other.lineTo === this.lineTo
    );
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = `cm-md-callout-title cm-md-callout-title-${this.tone}`;
    if (this.hasBody) {
      const foldBtn = document.createElement("button");
      foldBtn.type = "button";
      foldBtn.className =
        this.fold === "none" ? "cm-md-callout-fold subtle" : "cm-md-callout-fold";
      foldBtn.textContent = this.fold === "closed" ? "▸" : "▾";
      foldBtn.title = this.fold === "closed" ? "Expand callout" : "Collapse callout";
      foldBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      foldBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const curLine = view.state.doc.sliceString(this.lineFrom, this.lineTo);
        const nextLine = toggleCalloutFoldLine(curLine);
        if (!nextLine) return;
        view.dispatch({
          changes: { from: this.lineFrom, to: this.lineTo, insert: nextLine },
        });
        this.onAfterToggle(view.state.doc.toString());
      });
      wrap.appendChild(foldBtn);
    }
    const iconEl = document.createElement("span");
    iconEl.className = "cm-md-callout-icon";
    iconEl.textContent = this.icon;
    const textEl = document.createElement("span");
    textEl.textContent = this.title;
    wrap.appendChild(iconEl);
    wrap.appendChild(textEl);
    return wrap;
  }
  ignoreEvent(event: Event) {
    const t = event.target as HTMLElement | null;
    return Boolean(t?.closest(".cm-md-callout-fold"));
  }
}

class MathInlineWidget extends WidgetType {
  constructor(
    readonly expr: string,
    readonly from: number,
  ) {
    super();
  }
  eq(other: MathInlineWidget) {
    return other.expr === this.expr && other.from === this.from;
  }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.className = "cm-md-math-inline";
    span.innerHTML = renderMathHtml(this.expr);
    span.title = `${this.expr} · Click to edit math`;
    span.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: { anchor: this.from + 1 } });
      view.focus();
    });
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

class MathBlockWidget extends WidgetType {
  constructor(
    readonly expr: string,
    readonly editPos: number,
  ) {
    super();
  }
  eq(other: MathBlockWidget) {
    return other.expr === this.expr && other.editPos === this.editPos;
  }
  toDOM(view: EditorView) {
    const div = document.createElement("div");
    div.className = "cm-md-math-block";
    div.title = "Click to edit LaTeX math block";
    const inner = document.createElement("div");
    inner.className = "md-math-block-inner";
    inner.innerHTML = renderMathHtml(this.expr);
    div.appendChild(inner);
    div.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: { anchor: this.editPos } });
      view.focus();
    });
    return div;
  }
  ignoreEvent() {
    return true;
  }
}

let pendingTableFocus: {
  tableFrom: number;
  row: number;
  col: number;
  selectAll?: boolean;
} | null = null;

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
    empty.className = "obsidian-tbl-placeholder";
    empty.textContent = "\u00a0";
    el.appendChild(empty);
  }
}

class MarkdownTableWidget extends WidgetType {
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
      other.tableFrom !== this.tableFrom ||
      other.tableTo !== this.tableTo ||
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
    wrap.className = "md-table-wrap cm-md-table-widget obsidian-table-wrap";

    const data: MarkdownTableData = {
      headers: [...this.headers],
      alignments: [...this.alignments],
      rows: this.rows.map((r) => [...r]),
    };
    const tableFrom = this.tableFrom;
    const tableTo = this.tableTo;
    const opts = this.opts;

    let openMenuEl: HTMLElement | null = null;
    let menuDismissHandler: ((ev: MouseEvent) => void) | null = null;
    const closeMenu = () => {
      if (openMenuEl) {
        openMenuEl.remove();
        openMenuEl = null;
      }
      if (menuDismissHandler) {
        document.removeEventListener("mousedown", menuDismissHandler, true);
        menuDismissHandler = null;
      }
    };

    const commitData = (
      next: MarkdownTableData,
      focusTarget?: { row: number; col: number; selectAll?: boolean } | null,
    ) => {
      closeMenu();
      const nextMd = serializeMarkdownTable(next.headers, next.alignments, next.rows);
      const currentSlice = view.state.sliceDoc(tableFrom, Math.min(tableTo, view.state.doc.length));
      if (nextMd === currentSlice) {
        if (focusTarget) {
          activateCell(focusTarget.row, focusTarget.col, focusTarget.selectAll);
        }
        return;
      }
      pendingTableFocus = focusTarget ? { tableFrom, ...focusTarget } : null;
      view.dispatch({
        changes: { from: tableFrom, to: Math.min(tableTo, view.state.doc.length), insert: nextMd },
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
      const docLen = view.state.doc.length;
      const targetPos =
        where === "above" ? Math.max(0, tableFrom - 1) : Math.min(docLen, tableTo + 1);
      view.dispatch({ selection: { anchor: targetPos } });
      view.focus();
    };

    // Floating hover tools (raw Markdown toggle)
    const tools = document.createElement("div");
    tools.className = "obsidian-table-tools";
    const rawBtn = document.createElement("button");
    rawBtn.type = "button";
    rawBtn.className = "obsidian-table-tool-btn";
    rawBtn.title = "Edit raw Markdown pipes";
    rawBtn.textContent = "</>";
    rawBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
      view.dispatch({ selection: { anchor: tableFrom } });
      view.focus();
    });
    tools.appendChild(rawBtn);
    wrap.appendChild(tools);

    const gridRow = document.createElement("div");
    gridRow.className = "obsidian-table-grid";

    const table = document.createElement("table");
    table.className = "md-table obsidian-table";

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
      ta.className = "obsidian-tbl-editor";
      ta.rows = 1;
      ta.value = editableText;
      ta.style.textAlign = data.alignments[col] ?? "left";
      const autoSize = () => {
        ta.style.height = "auto";
        ta.style.height = `${Math.max(20, ta.scrollHeight)}px`;
      };
      ta.addEventListener("input", autoSize);

      ta.addEventListener("keydown", (e) => {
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
            // Tab past last cell appends a new row (just like Obsidian!)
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
          finishActiveEditor(true, null);
          exitToEditor("below");
        }
      });

      ta.addEventListener("blur", () => {
        finishActiveEditor(true, null);
      });

      cellEl.appendChild(ta);
      activeEditor = { row, col, ta, cellEl, committed: false };
      autoSize();
      ta.focus();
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
      menu.className = "obsidian-tbl-menu";
      for (const it of items) {
        if (it.sep) {
          const hr = document.createElement("div");
          hr.className = "obsidian-tbl-menu-sep";
          menu.appendChild(hr);
          continue;
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = it.danger
          ? "obsidian-tbl-menu-item danger"
          : "obsidian-tbl-menu-item";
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
    cornerTh.className = "obsidian-tbl-row-gutter corner";
    htr.appendChild(cornerTh);

    data.headers.forEach((h, cIdx) => {
      const th = document.createElement("th");
      th.className = "obsidian-tbl-th";
      th.style.textAlign = data.alignments[cIdx] ?? "left";

      const colMenuBtn = document.createElement("button");
      colMenuBtn.type = "button";
      colMenuBtn.className = "obsidian-tbl-col-menu-btn";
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
      cell.className = "obsidian-tbl-cell";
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
      gutterTd.className = "obsidian-tbl-row-gutter";
      const rowMenuBtn = document.createElement("button");
      rowMenuBtn.type = "button";
      rowMenuBtn.className = "obsidian-tbl-row-menu-btn";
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
        td.className = "obsidian-tbl-td";
        td.style.textAlign = data.alignments[cIdx] ?? "left";
        const cell = document.createElement("div");
        cell.className = "obsidian-tbl-cell";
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
    addColBtn.className = "obsidian-tbl-add-col";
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
    addRowBtn.className = "obsidian-tbl-add-row";
    addRowBtn.title = "Add row";
    addRowBtn.textContent = "+";
    addRowBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeEditor) finishActiveEditor(true, null);
      applyAction({ kind: "insertRow", at: data.rows.length }, { row: data.rows.length, col: 0 });
    });
    wrap.appendChild(addRowBtn);

    if (pendingTableFocus && pendingTableFocus.tableFrom === tableFrom) {
      const target = pendingTableFocus;
      pendingTableFocus = null;
      queueMicrotask(() => activateCell(target.row, target.col, target.selectAll));
    }

    return wrap;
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
      other.editPos === this.editPos &&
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
      this.opts.onOpenWikilink(this.target, e.ctrlKey || e.metaKey);
    });

    const actions = document.createElement("div");
    actions.className = "md-transclusion-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "ghost-tool";
    editBtn.textContent = "✎";
    editBtn.title = "Edit ![[embed]] markdown";
    editBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: { anchor: this.editPos + 3 } });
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
      this.opts.onOpenWikilink(this.target, e.ctrlKey || e.metaKey);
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
    return card;
  }
  ignoreEvent() {
    return true;
  }
}

class FootnoteRefWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly defText: string,
    readonly defLineIdx: number | null,
    readonly from: number,
  ) {
    super();
  }
  eq(other: FootnoteRefWidget) {
    return (
      other.id === this.id &&
      other.defText === this.defText &&
      other.defLineIdx === this.defLineIdx &&
      other.from === this.from
    );
  }
  toDOM(view: EditorView) {
    const sup = document.createElement("sup");
    sup.className = this.defLineIdx !== null ? "cm-md-footnote-ref" : "cm-md-footnote-ref missing";
    sup.textContent = `[${this.id}]`;
    sup.title = this.defText
      ? `${this.defText} · Click to jump · Alt-click to edit`
      : `Footnote [^${this.id}] · Alt-click to edit`;
    sup.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.altKey || this.defLineIdx === null) {
        view.dispatch({ selection: { anchor: this.from + 2 } });
        view.focus();
        return;
      }
      const lineNum = Math.min(view.state.doc.lines, this.defLineIdx + 1);
      const targetLine = view.state.doc.line(lineNum);
      view.dispatch({
        selection: { anchor: targetLine.from },
        scrollIntoView: true,
      });
      view.focus();
    });
    return sup;
  }
  ignoreEvent() {
    return true;
  }
}

class TagWidget extends WidgetType {
  constructor(
    readonly tag: string,
    readonly from: number,
    readonly onClickTag: (tag: string) => void,
  ) {
    super();
  }
  eq(other: TagWidget) {
    return other.tag === this.tag && other.from === this.from;
  }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.className = "cm-md-tag";
    span.textContent = `#${this.tag}`;
    span.title = `Search #${this.tag} · Alt-click to edit`;
    span.addEventListener("mousedown", (e) => {
      if (e.altKey) {
        e.preventDefault();
        view.dispatch({ selection: { anchor: this.from + 1 } });
        view.focus();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    });
    span.addEventListener("click", (e) => {
      if (e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      this.onClickTag(this.tag);
    });
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

function resolveTransclusionData(
  target: string,
  alias: string,
  allNodes: TrackrNode[],
): { exists: boolean; resolvedTitle: string; excerptLines: string[] } {
  const ref = parseWikilinkRef(target);
  const node = ref.page
    ? allNodes.find((n) => n.title.trim().toLowerCase() === ref.page.toLowerCase())
    : undefined;
  if (!node) {
    return { exists: false, resolvedTitle: alias || target, excerptLines: [] };
  }
  const titleLabel =
    alias && alias !== target
      ? alias
      : ref.heading
        ? `${node.title} › ${ref.heading}`
        : node.title;
  if (isCanvasPageNode(node)) {
    const parsed = parseCanvasDocument(node.body_md);
    const lines: string[] = [
      `❖ Spatial diagram · ${parsed.nodes.length} ${parsed.nodes.length === 1 ? "card" : "cards"}, ${parsed.edges.length} ${parsed.edges.length === 1 ? "link" : "links"}`,
    ];
    for (const cn of parsed.nodes.slice(0, 6)) {
      const firstLine = (cn.text || cn.label || cn.file || cn.url || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean);
      if (firstLine) lines.push(`• ${firstLine}`);
    }
    return { exists: true, resolvedTitle: titleLabel, excerptLines: lines };
  }
  if (node.kind === "container") {
    const kids = allNodes.filter(
      (n) => n.parent_id === node.id && !isTrashedNode(n) && !isTemplateNode(n),
    );
    const lines: string[] = [
      `▣ Container · ${kids.length} ${kids.length === 1 ? "item" : "items"}`,
      ...kids.slice(0, 6).map((k) => `• [[${k.title}]]`),
    ];
    return { exists: true, resolvedTitle: titleLabel, excerptLines: lines };
  }
  const rawBody = ref.heading
    ? extractHeadingSection(node.body_md, ref.heading)
    : node.body_md;
  const excerptLines = rawBody
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !EMBED_MARKER_RE.test(l) && !/^!\[\[/.test(l) && !/^%%/.test(l))
    .slice(0, 8);
  return { exists: true, resolvedTitle: titleLabel, excerptLines };
}

function buildRichBlockDecorations(
  state: EditorState,
  opts: LivePreviewCallbacks,
): DecorationSet {
  const decos: Range<Decoration>[] = [];
  const doc = state.doc;
  const ranges = state.selection.ranges;
  const touches = (from: number, to: number) =>
    ranges.some((r) => r.from <= to && r.to >= from);

  let inCode = false;
  let inComment = false;
  let ln = 1;
  while (ln <= doc.lines) {
    const line = doc.line(ln);
    const trimmed = line.text.trim();

    if (EMBED_MARKER_RE.test(trimmed)) {
      ln++;
      continue;
    }

    if (trimmed.startsWith("```")) {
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

  return Decoration.set(decos, true);
}

function makeRichBlockExtension(opts: LivePreviewCallbacks) {
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildRichBlockDecorations(state, opts);
    },
    update(decos, tr) {
      if (!tr.docChanged && !tr.selection) return decos;
      return buildRichBlockDecorations(tr.state, opts);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  return field;
}

/* ============================================================================
 * Live Preview Decoration Builder (Obsidian-style hybrid rendering)
 * ============================================================================ */

class EmbedSlotWidget extends WidgetType {
  readonly blockId: number;
  readonly getHost: (blockId: number) => HTMLDivElement;

  constructor(blockId: number, getHost: (blockId: number) => HTMLDivElement) {
    super();
    this.blockId = blockId;
    this.getHost = getHost;
  }

  eq(other: EmbedSlotWidget) {
    return other.blockId === this.blockId;
  }

  toDOM() {
    return this.getHost(this.blockId);
  }

  get estimatedHeight() {
    const h = this.getHost(this.blockId).offsetHeight;
    return h > 0 ? h : 220;
  }

  updateDOM(dom: HTMLElement) {
    return dom === this.getHost(this.blockId);
  }

  ignoreEvent() {
    return true;
  }
}

function buildEmbedBlockDecorations(
  doc: EditorState["doc"],
  validSet: Set<number>,
  getHost: (blockId: number) => HTMLDivElement,
): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const seen = new Set<number>();
  for (let ln = 1; ln <= doc.lines; ln += 1) {
    const line = doc.line(ln);
    const m = line.text.trim().match(EMBED_MARKER_RE);
    if (!m) continue;
    const id = Number(m[1]);
    if (!validSet.has(id) || seen.has(id)) continue;
    seen.add(id);
    ranges.push(
      Decoration.replace({
        widget: new EmbedSlotWidget(id, getHost),
        block: true,
      }).range(line.from, line.to),
    );
  }
  return Decoration.set(ranges, true);
}

function makeEmbedBlockExtension(
  validIds: number[],
  getHost: (blockId: number) => HTMLDivElement,
) {
  const validSet = new Set(validIds);
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildEmbedBlockDecorations(state.doc, validSet, getHost);
    },
    update(decos, tr) {
      if (!tr.docChanged) return decos;
      return buildEmbedBlockDecorations(tr.state.doc, validSet, getHost);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  return [field, EditorView.atomicRanges.of((view) => view.state.field(field))];
}

function createLivePreviewPlugin(opts: LivePreviewCallbacks) {
  let lastFootnoteDoc: EditorState["doc"] | null = null;
  let lastFootnoteDefs: Map<string, FootnoteDef> = new Map();

  const getFootnoteDefs = (doc: EditorState["doc"]): Map<string, FootnoteDef> => {
    if (doc === lastFootnoteDoc) return lastFootnoteDefs;
    lastFootnoteDoc = doc;
    const raw = doc.toString();
    lastFootnoteDefs = raw.includes("[^") ? extractFootnoteDefs(raw) : new Map();
    return lastFootnoteDefs;
  };

  const targetExists = (rawTarget: string): boolean => {
    const ref = parseWikilinkRef(rawTarget);
    if (!ref.page) return true;
    return getNodeTitleSet(opts.getAllNodes()).has(ref.page.toLowerCase());
  };

  const openLinkOrHeading = (target: string, inNewTab?: boolean) => {
    const ref = parseWikilinkRef(target);
    if (!ref.page && ref.heading) {
      opts.onJumpToHeading(ref.heading);
      return;
    }
    opts.onOpenWikilink(target, inNewTab);
  };

  function buildDecorations(view: EditorView): DecorationSet {
    const decos: Range<Decoration>[] = [];
    const doc = view.state.doc;
    const ranges = view.state.selection.ranges;
    const footnoteDefs = getFootnoteDefs(doc);

    const cursorTouches = (from: number, to: number) =>
      ranges.some((r) => r.from <= to && r.to >= from);

    const cursorOnLine = (from: number, to: number) =>
      ranges.some((r) => r.from <= to && r.to >= from);

    let inCodeBlock = false;
    let codeLang = "";
    let inCommentBlock = false;
    let activeCalloutTone: CalloutTone | null = null;
    let inMdTable = false;
    for (let ln = 1; ln <= doc.lines; ln++) {
      const line = doc.line(ln);
      const text = line.text;
      const trimmed = text.trim();
      if (EMBED_MARKER_RE.test(trimmed)) {
        activeCalloutTone = null;
        inMdTable = false;
        continue;
      }
      const onLine = cursorOnLine(line.from, line.to);

      // Fenced code blocks (with language badge + Copy button + syntax highlighting)
      const fenceMatch = text.match(/^\s*```(.*)$/);
      if (fenceMatch) {
        activeCalloutTone = null;
        inMdTable = false;
        if (!inCodeBlock) {
          inCodeBlock = true;
          codeLang = fenceMatch[1].trim();
          const codeLines: string[] = [];
          for (let k = ln + 1; k <= doc.lines; k++) {
            const t = doc.line(k).text;
            if (/^\s*```/.test(t)) break;
            codeLines.push(t);
          }
          const codeText = codeLines.join("\n");
          decos.push(Decoration.line({ class: "cm-md-code-line cm-md-code-start" }).range(line.from));
          if (!onLine && line.from < line.to) {
            decos.push(
              Decoration.replace({
                widget: new CodeFenceCapWidget(codeLang, codeText, false),
              }).range(line.from, line.to),
            );
          } else if (line.from < line.to) {
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.to));
          }
        } else {
          inCodeBlock = false;
          codeLang = "";
          decos.push(Decoration.line({ class: "cm-md-code-line cm-md-code-end" }).range(line.from));
          if (!onLine && line.from < line.to) {
            decos.push(
              Decoration.replace({
                widget: new CodeFenceCapWidget("", "", true),
              }).range(line.from, line.to),
            );
          } else if (line.from < line.to) {
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.to));
          }
        }
        continue;
      }

      if (inCodeBlock) {
        decos.push(Decoration.line({ class: "cm-md-code-line" }).range(line.from));
        for (const tok of highlightCodeLine(text, codeLang)) {
          if (tok.kind !== "plain" && tok.to > tok.from) {
            decos.push(
              Decoration.mark({ class: `cm-tok-${tok.kind}` }).range(
                line.from + tok.from,
                line.from + tok.to,
              ),
            );
          }
        }
        continue;
      }

      // Multi-line Obsidian comment blocks (%% ... %%)
      if (trimmed === "%%") {
        inCommentBlock = !inCommentBlock;
        decos.push(Decoration.line({ class: "cm-md-comment-line" }).range(line.from));
        if (line.from < line.to) {
          decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.to));
        }
        continue;
      }
      if (inCommentBlock) {
        decos.push(Decoration.line({ class: "cm-md-comment-line" }).range(line.from));
        continue;
      }

      // Horizontal rule (--- / *** / ___)
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(text)) {
        activeCalloutTone = null;
        inMdTable = false;
        decos.push(Decoration.line({ class: "cm-md-hr-line" }).range(line.from));
        if (!onLine && line.from < line.to) {
          decos.push(Decoration.replace({ widget: new HrWidget() }).range(line.from, line.to));
        } else if (line.from < line.to) {
          decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.to));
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
        decos.push(Decoration.line({ class: "cm-md-table-line cm-md-table-head" }).range(line.from));
      } else if (inMdTable) {
        if (isMarkdownTableSeparator(text)) {
          const nextIsRow = ln < doc.lines && doc.line(ln + 1).text.trim().includes("|");
          decos.push(
            Decoration.line({
              class: nextIsRow
                ? "cm-md-table-line cm-md-table-sep"
                : "cm-md-table-line cm-md-table-sep cm-md-table-end",
            }).range(line.from),
          );
          if (line.from < line.to) {
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(line.from, line.to));
          }
          continue;
        } else if (trimmed.includes("|")) {
          const nextIsRow = ln < doc.lines && doc.line(ln + 1).text.trim().includes("|");
          decos.push(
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
        const hMatch = text.match(/^(#{1,6})(\s+)/);
        if (hMatch) {
          activeCalloutTone = null;
          const level = hMatch[1].length;
          const prefixLen = hMatch[0].length;
          decos.push(Decoration.line({ class: `cm-md-h cm-md-h${level}` }).range(line.from));
          if (!onLine) {
            decos.push(Decoration.replace({}).range(line.from, line.from + prefixLen));
          } else {
            decos.push(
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
            decos.push(Decoration.line({ class: "cm-md-footnote-def" }).range(line.from));
            decos.push(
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
            decos.push(
              Decoration.line({
                class: `cm-md-callout cm-md-callout-head cm-md-callout-${calloutParsed.tone}${
                  !hasBody || isFolded ? " cm-md-callout-end" : ""
                }`,
              }).range(line.from),
            );
            if (!onLine && line.from < line.to) {
              decos.push(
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
                decos.push(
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
              decos.push(
                Decoration.line({
                  class: `cm-md-callout cm-md-callout-body cm-md-callout-${activeCalloutTone}${
                    nextContinues ? "" : " cm-md-callout-end"
                  }`,
                }).range(line.from),
              );
            } else {
              decos.push(Decoration.line({ class: "cm-md-quote-line" }).range(line.from));
            }
            if (!onLine) {
              decos.push(Decoration.replace({}).range(qFrom, qTo));
            } else {
              decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(qFrom, qTo));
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
              decos.push(
                Decoration.line({
                  class: indent > 0 ? "cm-md-task-line cm-md-list-nested" : "cm-md-task-line",
                  attributes: indent > 0 ? { style: `--md-indent: ${indent}` } : undefined,
                }).range(line.from),
              );
              if (indent > 0 && !onLine) {
                decos.push(Decoration.replace({}).range(line.from, markerFrom));
              }
              if (!cursorTouches(markerFrom, markerTo + 1)) {
                decos.push(
                  Decoration.replace({
                    widget: new CheckboxWidget(checked, bracketPos, opts.onDocMutateSave),
                  }).range(markerFrom, markerTo),
                );
              } else {
                decos.push(
                  Decoration.mark({ class: "cm-md-syntax" }).range(markerFrom, markerTo),
                );
              }
              inlineStartOffset = taskMatch[0].length;
              if (checked && line.from + inlineStartOffset < line.to) {
                decos.push(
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
                  decos.push(
                    Decoration.line({
                      class: "cm-md-list-nested",
                      attributes: { style: `--md-indent: ${indent}` },
                    }).range(line.from),
                  );
                  if (!onLine) {
                    decos.push(Decoration.replace({}).range(line.from, bFrom));
                  }
                }
                if (!cursorTouches(bFrom, bTo + 1)) {
                  decos.push(
                    Decoration.replace({ widget: new BulletWidget() }).range(bFrom, bTo),
                  );
                } else {
                  decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(bFrom, bTo));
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
                    decos.push(
                      Decoration.line({
                        class: "cm-md-list-nested",
                        attributes: { style: `--md-indent: ${indent}` },
                      }).range(line.from),
                    );
                    if (!onLine) {
                      decos.push(Decoration.replace({}).range(line.from, numFrom));
                    }
                  }
                  decos.push(Decoration.mark({ class: "cm-md-ol-num" }).range(numFrom, numTo));
                  inlineStartOffset = olMatch[0].length;
                }
              }
            }
          }
        }
      }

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
            decos.push(Decoration.replace({}).range(from, to));
          } else {
            decos.push(Decoration.mark({ class: "cm-md-comment" }).range(from, to));
          }
        } else if (raw.startsWith("![[")) {
          const inner = raw.slice(3, -2);
          const pipe = inner.indexOf("|");
          const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
          const label = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim() || target;
          if (!active) {
            decos.push(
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
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 3));
            decos.push(Decoration.mark({ class: "cm-md-wikilink-edit" }).range(from + 3, to - 2));
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 2, to));
          }
        } else if (raw.startsWith("[[")) {
          const inner = raw.slice(2, -2);
          const pipe = inner.indexOf("|");
          const target = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
          const label = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim() || target;
          if (!active) {
            decos.push(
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
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 2));
            decos.push(Decoration.mark({ class: "cm-md-wikilink-edit" }).range(from + 2, to - 2));
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 2, to));
          }
        } else if (raw.startsWith("`")) {
          decos.push(Decoration.mark({ class: "cm-md-inline-code" }).range(from + 1, to - 1));
          if (!active) {
            decos.push(Decoration.replace({}).range(from, from + 1));
            decos.push(Decoration.replace({}).range(to - 1, to));
          } else {
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 1));
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 1, to));
          }
        } else if (raw.startsWith("$") && raw.endsWith("$")) {
          const expr = raw.slice(1, -1);
          if (!active) {
            decos.push(
              Decoration.replace({
                widget: new MathInlineWidget(expr, from),
              }).range(from, to),
            );
          } else {
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 1));
            decos.push(Decoration.mark({ class: "cm-md-inline-code" }).range(from + 1, to - 1));
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 1, to));
          }
        } else if (raw.startsWith("[^") && raw.endsWith("]")) {
          const id = raw.slice(2, -1);
          const def = footnoteDefs.get(id);
          if (!active) {
            decos.push(
              Decoration.replace({
                widget: new FootnoteRefWidget(id, def?.text ?? "", def?.lineIdx ?? null, from),
              }).range(from, to),
            );
          } else {
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, to));
          }
        } else if (
          (raw.startsWith("***") && raw.endsWith("***")) ||
          (raw.startsWith("___") && raw.endsWith("___"))
        ) {
          decos.push(
            Decoration.mark({ class: "cm-md-bold cm-md-italic" }).range(from + 3, to - 3),
          );
          if (!active) {
            decos.push(Decoration.replace({}).range(from, from + 3));
            decos.push(Decoration.replace({}).range(to - 3, to));
          } else {
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 3));
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 3, to));
          }
        } else if (
          (raw.startsWith("**") && raw.endsWith("**")) ||
          (raw.startsWith("__") && raw.endsWith("__"))
        ) {
          decos.push(Decoration.mark({ class: "cm-md-bold" }).range(from + 2, to - 2));
          if (!active) {
            decos.push(Decoration.replace({}).range(from, from + 2));
            decos.push(Decoration.replace({}).range(to - 2, to));
          } else {
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 2));
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 2, to));
          }
        } else if (raw.startsWith("~~")) {
          decos.push(Decoration.mark({ class: "cm-md-strike" }).range(from + 2, to - 2));
          if (!active) {
            decos.push(Decoration.replace({}).range(from, from + 2));
            decos.push(Decoration.replace({}).range(to - 2, to));
          } else {
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 2));
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 2, to));
          }
        } else if (raw.startsWith("==")) {
          decos.push(Decoration.mark({ class: "cm-md-highlight" }).range(from + 2, to - 2));
          if (!active) {
            decos.push(Decoration.replace({}).range(from, from + 2));
            decos.push(Decoration.replace({}).range(to - 2, to));
          } else {
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 2));
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 2, to));
          }
        } else if (
          (raw.startsWith("*") && raw.endsWith("*")) ||
          (raw.startsWith("_") && raw.endsWith("_"))
        ) {
          decos.push(Decoration.mark({ class: "cm-md-italic" }).range(from + 1, to - 1));
          if (!active) {
            decos.push(Decoration.replace({}).range(from, from + 1));
            decos.push(Decoration.replace({}).range(to - 1, to));
          } else {
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 1));
            decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(to - 1, to));
          }
        } else if (raw.startsWith("![")) {
          const mid = raw.indexOf("](");
          if (mid > 1) {
            const alt = raw.slice(2, mid);
            const rawSrc = raw.slice(mid + 2, -1);
            const resolvedSrc = resolveBlobUrl(opts.getBlobBaseUrl(), rawSrc);
            if (!active) {
              decos.push(
                Decoration.replace({
                  widget: new ImageWidget(alt, resolvedSrc, from, opts.onOpenLightbox),
                }).range(from, to),
              );
            } else {
              decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 2));
              if (mid > 2) {
                decos.push(Decoration.mark({ class: "cm-md-link" }).range(from + 2, from + mid));
              }
              decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from + mid, to));
            }
          }
        } else if (raw.startsWith("[")) {
          const mid = raw.indexOf("](");
          if (mid > 0) {
            const label = raw.slice(1, mid);
            const rawHref = raw.slice(mid + 2, -1);
            const resolvedHref = resolveBlobUrl(opts.getBlobBaseUrl(), rawHref);
            if (!active) {
              decos.push(
                Decoration.replace({
                  widget: new ExternalLinkWidget(label, resolvedHref, from),
                }).range(from, to),
              );
            } else {
              decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from, from + 1));
              decos.push(Decoration.mark({ class: "cm-md-link" }).range(from + 1, from + mid));
              decos.push(Decoration.mark({ class: "cm-md-syntax" }).range(from + mid, to));
            }
          }
        } else if (raw.startsWith("http://") || raw.startsWith("https://")) {
          const { href } = trimAutoLinkTrailing(raw);
          const urlTo = from + href.length;
          if (!cursorTouches(from, urlTo)) {
            const label = href.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/+$/, "");
            decos.push(
              Decoration.replace({
                widget: new ExternalLinkWidget(label || href, href, from),
              }).range(from, urlTo),
            );
          } else {
            decos.push(Decoration.mark({ class: "cm-md-link" }).range(from, urlTo));
          }
        } else if (raw.startsWith("#")) {
          const tag = raw.slice(1);
          if (!active) {
            decos.push(
              Decoration.replace({
                widget: new TagWidget(tag, from, opts.onClickTag),
              }).range(from, to),
            );
          } else {
            decos.push(Decoration.mark({ class: "cm-md-tag-edit" }).range(from, to));
          }
        }
      }
    }

    return Decoration.set(decos, true);
  }

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildDecorations(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = buildDecorations(update.view);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
}

/* ============================================================================
 * Smart Obsidian Key Commands (Bold/Italic wrap, Smart List Enter, Tab Indent)
 * ============================================================================ */

function toggleWrapSelection(view: EditorView, marker: string): boolean {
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

function handleSmartEnter(view: EditorView): boolean {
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

function indentListLine(view: EditorView, outdent: boolean): boolean {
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

function wrapAsLink(view: EditorView): boolean {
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

function toggleLinePrefix(view: EditorView, prefix: string): boolean {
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
    });
    return true;
  }
  view.dispatch({
    changes: { from: line.from, to: line.from, insert: prefix },
  });
  return true;
}

function toggleTaskLine(view: EditorView): boolean {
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

function handleSmartBackspace(view: EditorView): boolean {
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

function moveLinesVertically(view: EditorView, dir: -1 | 1): boolean {
  const { doc, selection } = view.state;
  const sel = selection.main;
  const startLine = doc.lineAt(sel.from);
  const endLine = doc.lineAt(sel.to > sel.from && sel.to === doc.lineAt(sel.to).from ? sel.to - 1 : sel.to);
  if (dir === -1) {
    if (startLine.number <= 1) return false;
    const prevLine = doc.line(startLine.number - 1);
    const blockText = doc.sliceString(startLine.from, endLine.to);
    const delta = -(prevLine.length + 1);
    view.dispatch({
      changes: { from: prevLine.from, to: endLine.to, insert: `${blockText}\n${prevLine.text}` },
      selection: { anchor: sel.anchor + delta, head: sel.head + delta },
      scrollIntoView: true,
    });
    return true;
  }
  if (endLine.number >= doc.lines) return false;
  const nextLine = doc.line(endLine.number + 1);
  const blockText = doc.sliceString(startLine.from, endLine.to);
  const delta = nextLine.length + 1;
  view.dispatch({
    changes: { from: startLine.from, to: nextLine.to, insert: `${nextLine.text}\n${blockText}` },
    selection: { anchor: sel.anchor + delta, head: sel.head + delta },
    scrollIntoView: true,
  });
  return true;
}

function duplicateLinesDown(view: EditorView): boolean {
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

/* ============================================================================
 * Pure Reading Mode Renderer (used when user switches to Reading mode)
 * ============================================================================ */

function InlineRich(props: {
  text: string;
  allNodes?: TrackrNode[];
  blobBaseUrl?: string;
  footnoteDefs?: Map<string, FootnoteDef>;
  onOpenWikilink?: (target: string, inNewTab?: boolean) => void;
  onJumpToHeading?: (heading: string) => void;
  onClickTag?: (tag: string) => void;
  onOpenLightbox?: (src: string, alt: string) => void;
}) {
  function targetExists(rawTarget: string): boolean {
    const ref = parseWikilinkRef(rawTarget);
    if (!ref.page) return true;
    const low = ref.page.toLowerCase();
    return (props.allNodes ?? []).some((n) => n.title.trim().toLowerCase() === low);
  }

  return (
    <For each={tokenizeInline(props.text)}>
      {(tok) => {
        if (tok.kind === "comment") return null;
        if (tok.kind === "bolditalic") {
          return (
            <strong>
              <em>{tok.text}</em>
            </strong>
          );
        }
        if (tok.kind === "bold") return <strong>{tok.text}</strong>;
        if (tok.kind === "italic") return <em>{tok.text}</em>;
        if (tok.kind === "strike") return <del class="md-strike">{tok.text}</del>;
        if (tok.kind === "highlight") return <mark class="md-highlight">{tok.text}</mark>;
        if (tok.kind === "code") return <code class="md-code">{tok.text}</code>;
        if (tok.kind === "math") {
          return <span class="md-math-inline" innerHTML={renderMathHtml(tok.expr)} />;
        }
        if (tok.kind === "footnote") {
          const def = props.footnoteDefs?.get(tok.id);
          return (
            <sup
              class={def ? "md-footnote-ref" : "md-footnote-ref missing"}
              title={def ? def.text : `Footnote [^${tok.id}]`}
              onClick={(e) => {
                e.stopPropagation();
                const el = document.getElementById(`md-fn-${tok.id}`);
                el?.scrollIntoView({ behavior: "smooth", block: "center" });
              }}
            >
              [{tok.id}]
            </sup>
          );
        }
        if (tok.kind === "tag") {
          return (
            <button
              type="button"
              class="md-tag-pill"
              title={`Search #${tok.tag}`}
              onClick={(e) => {
                e.stopPropagation();
                props.onClickTag?.(tok.tag);
              }}
            >
              #{tok.tag}
            </button>
          );
        }
        if (tok.kind === "image") {
          const src = resolveBlobUrl(props.blobBaseUrl, tok.src);
          return (
            <img
              class="md-preview-img"
              src={src}
              alt={tok.alt || "Image"}
              loading="lazy"
              title="Click to zoom"
              onClick={(e) => {
                e.stopPropagation();
                props.onOpenLightbox?.(src, tok.alt);
              }}
            />
          );
        }
        if (tok.kind === "wikilink" || tok.kind === "transclusion") {
          const target = tok.target;
          const label = tok.kind === "transclusion" ? `¶ ${tok.alias}` : tok.label;
          const exists = () => targetExists(target);
          return (
            <button
              type="button"
              class={exists() ? "md-wikilink" : "md-wikilink missing"}
              title={
                exists()
                  ? `Open "${target}" (Ctrl/⌘-click for new tab)`
                  : `Create & open "${target}" (Ctrl/⌘-click for new tab)`
              }
              onClick={(e) => {
                e.stopPropagation();
                const ref = parseWikilinkRef(target);
                if (!ref.page && ref.heading) {
                  props.onJumpToHeading?.(ref.heading);
                } else {
                  props.onOpenWikilink?.(target, e.ctrlKey || e.metaKey);
                }
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  e.stopPropagation();
                  props.onOpenWikilink?.(target, true);
                }
              }}
            >
              {label}
            </button>
          );
        }
        if (tok.kind === "link" || tok.kind === "autolink") {
          const href =
            tok.kind === "link" ? resolveBlobUrl(props.blobBaseUrl, tok.href) : tok.href;
          const label =
            tok.kind === "link"
              ? tok.label
              : tok.href.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/+$/, "");
          return (
            <a
              class="md-link"
              href={href}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
            >
              {label}
            </a>
          );
        }
        return <>{tok.text}</>;
      }}
    </For>
  );
}

function CodeBlockPreview(props: { lang: string; code: string }) {
  const [copied, setCopied] = createSignal(false);
  const lines = () => props.code.split("\n");
  return (
    <pre class="md-pre">
      <div class="md-pre-head">
        <span class="md-pre-lang">{props.lang || "code"}</span>
        <button
          type="button"
          class={copied() ? "cm-md-copy-btn copied" : "cm-md-copy-btn"}
          title="Copy code block"
          onClick={(e) => {
            e.stopPropagation();
            void writeClipboardText(props.code).then((ok) => {
              if (!ok) return;
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1400);
            });
          }}
        >
          {copied() ? "✓ Copied" : "Copy"}
        </button>
      </div>
      <code>
        <For each={lines()}>
          {(ln, idx) => (
            <>
              <For each={highlightCodeLine(ln, props.lang)}>
                {(tok) =>
                  tok.kind === "plain" ? (
                    <>{tok.text}</>
                  ) : (
                    <span class={`cm-tok-${tok.kind}`}>{tok.text}</span>
                  )
                }
              </For>
              <Show when={idx() < lines().length - 1}>{"\n"}</Show>
            </>
          )}
        </For>
      </code>
    </pre>
  );
}

/* ============================================================================
 * CodeMirror 6 Vim Support (bundled inside lazy ObsidianEditor for synchronous frame-0 activation)
 * ============================================================================ */

let vimExRegistered = false;
let activeVimWriteHandler: (() => void) | null = null;

function ensureVimExCommands() {
  if (vimExRegistered) return;
  vimExRegistered = true;
  Vim.defineEx("write", "w", () => {
    activeVimWriteHandler?.();
  });
}

/* ============================================================================
 * Main ObsidianEditor Component (Live Preview + Source + Reading + Backlinks)
 * ============================================================================ */

export function ObsidianEditor(props: ObsidianEditorProps) {
  let hostEl: HTMLDivElement | undefined;
  let cmView: EditorView | undefined;
  let saveTimer: number | undefined;
  let dirty = false;
  let lastEmittedValue = props.value;

  const liveCompartment = new Compartment();
  const embedCompartment = new Compartment();
  const findCompartment = new Compartment();
  const vimCompartment = new Compartment();
  const [vimStatus, setVimStatus] = createSignal<string>("NORMAL");

  // In-page Find & Replace bar state (Ctrl+F / Ctrl+H)
  const [findOpen, setFindOpen] = createSignal(false);
  const [replaceOpen, setReplaceOpen] = createSignal(false);
  const [findQuery, setFindQuery] = createSignal("");
  const [replaceQuery, setReplaceQuery] = createSignal("");
  const [findCaseSensitive, setFindCaseSensitive] = createSignal(false);
  const [findIdx, setFindIdx] = createSignal(0);
  const [docTick, setDocTick] = createSignal(0);
  let findInputEl: HTMLInputElement | undefined;
  let replaceInputEl: HTMLInputElement | undefined;

  const findMatches = createMemo(() => {
    void docTick();
    if (!findOpen() || !findQuery()) return [];
    const text = cmView ? cmView.state.doc.toString() : props.value;
    return findAllMatchesInText(text, findQuery(), findCaseSensitive());
  });

  function syncFindHighlights() {
    if (!cmView) return;
    const matches = findMatches();
    if (!findOpen() || matches.length === 0) {
      cmView.dispatch({ effects: findCompartment.reconfigure([]) });
      return;
    }
    const active = ((findIdx() % matches.length) + matches.length) % matches.length;
    const docLen = cmView.state.doc.length;
    const ranges: Range<Decoration>[] = [];
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      if (m.from < m.to && m.to <= docLen) {
        ranges.push(
          Decoration.mark({
            class: i === active ? "cm-find-match cm-find-match-active" : "cm-find-match",
          }).range(m.from, m.to),
        );
      }
    }
    cmView.dispatch({
      effects: findCompartment.reconfigure(EditorView.decorations.of(Decoration.set(ranges, true))),
    });
  }

  createEffect(
    () => [findOpen(), findQuery(), findCaseSensitive(), findIdx(), docTick()] as const,
    () => {
      syncFindHighlights();
    },
  );

  function openFindBar(withReplace: boolean) {
    if (cmView) {
      const sel = cmView.state.selection.main;
      if (!sel.empty) {
        const selected = cmView.state.doc.sliceString(sel.from, sel.to);
        if (selected && !selected.includes("\n") && selected.length <= 120) {
          setFindQuery(selected);
        }
      }
    }
    setFindOpen(true);
    if (withReplace) setReplaceOpen(true);
    setDocTick((n) => n + 1);
    queueMicrotask(() => {
      const el = withReplace && findQuery() ? replaceInputEl ?? findInputEl : findInputEl;
      el?.focus();
      el?.select();
    });
  }

  function closeFindBar(returnFocus = true) {
    const matches = findMatches();
    const active = matches.length > 0 ? matches[((findIdx() % matches.length) + matches.length) % matches.length] : null;
    setFindOpen(false);
    setReplaceOpen(false);
    if (cmView) {
      cmView.dispatch({ effects: findCompartment.reconfigure([]) });
      if (returnFocus) {
        if (active && active.to <= cmView.state.doc.length) {
          cmView.dispatch({
            selection: { anchor: active.from, head: active.to },
            scrollIntoView: true,
          });
        }
        cmView.focus();
      }
    }
  }

  function stepFindMatch(delta: -1 | 1) {
    const matches = findMatches();
    if (matches.length === 0) return;
    const next = ((findIdx() + delta) % matches.length + matches.length) % matches.length;
    setFindIdx(next);
    const hit = matches[next];
    if (cmView && hit && hit.to <= cmView.state.doc.length) {
      cmView.dispatch({
        selection: { anchor: hit.from, head: hit.to },
        effects: EditorView.scrollIntoView(hit.from, { y: "center" }),
      });
    }
  }

  function replaceCurrentMatch() {
    const matches = findMatches();
    if (!cmView || matches.length === 0) return;
    const cur = ((findIdx() % matches.length) + matches.length) % matches.length;
    const hit = matches[cur];
    if (!hit || hit.to > cmView.state.doc.length) return;
    const rep = replaceQuery();
    cmView.dispatch({
      changes: { from: hit.from, to: hit.to, insert: rep },
      selection: { anchor: hit.from + rep.length },
      scrollIntoView: true,
    });
    setDocTick((n) => n + 1);
    queueMicrotask(() => {
      const nextList = findMatches();
      if (nextList.length > 0) {
        const clamped = cur % nextList.length;
        setFindIdx(clamped);
        const target = nextList[clamped];
        if (cmView && target && target.to <= cmView.state.doc.length) {
          cmView.dispatch({
            effects: EditorView.scrollIntoView(target.from, { y: "center" }),
          });
        }
      }
    });
  }

  function replaceAllMatches() {
    const matches = findMatches();
    if (!cmView || matches.length === 0) return;
    const rep = replaceQuery();
    cmView.dispatch({
      changes: matches.map((m) => ({ from: m.from, to: m.to, insert: rep })),
    });
    setFindIdx(0);
    setDocTick((n) => n + 1);
  }

  function readLiveVimMode(view: EditorView | undefined): string {
    if (!view) return vimStatus();
    const cm = getCM(view);
    const v = cm?.state?.vim as
      | {
          insertMode?: boolean;
          visualMode?: boolean;
          visualLine?: boolean;
          visualBlock?: boolean;
          mode?: string;
        }
      | undefined;
    if (!v) return vimStatus();
    if (v.mode === "replace") return "REPLACE";
    if (v.insertMode) return "INSERT";
    if (v.visualMode) return v.visualLine ? "V-LINE" : v.visualBlock ? "V-BLOCK" : "VISUAL";
    return "NORMAL";
  }

  function emitVimStatus(mode?: string) {
    const resolved = mode ?? readLiveVimMode(cmView);
    if (resolved !== vimStatus()) setVimStatus(resolved);
    if (!props.onVimStatusChange) return;
    let line = 1;
    let col = 1;
    if (cmView) {
      const head = cmView.state.selection.main.head;
      const ln = cmView.state.doc.lineAt(head);
      line = ln.number;
      col = head - ln.from + 1;
    }
    props.onVimStatusChange({ mode: resolved, line, col });
  }

  function attachVimModeListener(view: EditorView) {
    const cm = getCM(view);
    if (!cm) return;
    cm.on("vim-mode-change", (ev: { mode?: string; subMode?: string }) => {
      const m = (ev.mode ?? "normal").toLowerCase();
      const sub = (ev.subMode ?? "").toLowerCase();
      let nextMode = "NORMAL";
      if (m === "insert") nextMode = "INSERT";
      else if (m === "replace") nextMode = "REPLACE";
      else if (m === "visual") {
        nextMode = sub === "linewise" ? "V-LINE" : sub === "blockwise" ? "V-BLOCK" : "VISUAL";
      }
      setVimStatus(nextMode);
      emitVimStatus(nextMode);
    });
  }

  function syncVimExtension() {
    const view = cmView;
    if (!view) return;
    if (!props.vimMode) {
      view.dispatch({ effects: vimCompartment.reconfigure([]) });
      setVimStatus("NORMAL");
      return;
    }
    ensureVimExCommands();
    view.dispatch({
      effects: vimCompartment.reconfigure(Prec.high(vim({ status: false }))),
    });
    setVimStatus("NORMAL");
    emitVimStatus("NORMAL");
    attachVimModeListener(view);
  }

  // Persistent DOM mount containers for inline embedded Collections & Containers inside CodeMirror
  const embedDomCache = new Map<number, HTMLDivElement>();
  const [embedMounts, setEmbedMounts] = createSignal<{ blockId: number; el: HTMLDivElement }[]>([]);
  // Guard against CodeMirror scroll/viewport DOM sync inadvertently dropping focus from an active embed
  let activeEmbedFocusTarget: HTMLElement | null = null;
  let intentionalEmbedExit = false;

  function getOrCreateEmbedHost(blockId: number): HTMLDivElement {
    let el = embedDomCache.get(blockId);
    if (!el) {
      el = document.createElement("div");
      el.className = "cm-embed-slot";
      el.setAttribute("contenteditable", "false");
      el.tabIndex = 0;
      el.dataset.embedBlockId = String(blockId);

      // Isolate embedded collections/containers from CodeMirror's contenteditable ancestor
      // WITHOUT calling stopPropagation() on delegated SolidJS events (keydown, pointerdown,
      // mousedown, input, etc.) — CodeMirror & Vim are guarded via Prec.highest(domEventHandlers)
      // so SolidJS 2 event delegation at `document` receives every event inside the Portal!
      el.addEventListener("mousedown", (e) => {
        const t = e.target instanceof HTMLElement ? e.target : null;
        // Note: NEVER check t.closest("[contenteditable='true']") here — el sits INSIDE
        // .cm-content[contenteditable="true"] (with contenteditable="false" on el), so
        // closest("[contenteditable='true']") always matches .cm-content! t.isContentEditable
        // natively respects the contenteditable="false" boundary on el.
        const isNativeOrDraggable = Boolean(
          t &&
            (t.tagName === "INPUT" ||
              t.tagName === "TEXTAREA" ||
              t.tagName === "SELECT" ||
              t.isContentEditable ||
              t.closest("input, textarea, select, [draggable='true']")),
        );
        if (!isNativeOrDraggable) {
          // Prevent the parent contenteditable="true" (.cm-content) from stealing focus back
          e.preventDefault();
          const btn = t?.closest("button, a, [tabindex]");
          if (btn instanceof HTMLElement && el!.contains(btn)) {
            btn.focus({ preventScroll: true });
          } else {
            const baseWrap = el!.querySelector(".base-wrap");
            if (baseWrap instanceof HTMLElement) {
              baseWrap.focus({ preventScroll: true });
            }
          }
        }
      });
      // For draggable rows/cards inside embedded collections (where mousedown cannot preventDefault
      // without breaking HTML5 drag-and-drop), restore focus from .cm-content on normal click!
      el.addEventListener("click", (e) => {
        const t = e.target instanceof HTMLElement ? e.target : null;
        if (
          t &&
          (t.tagName === "INPUT" ||
            t.tagName === "TEXTAREA" ||
            t.tagName === "SELECT" ||
            t.isContentEditable ||
            t.closest("input, textarea, select"))
        ) {
          return;
        }
        const active = document.activeElement;
        if (!active || !el!.contains(active)) {
          const baseWrap = t?.closest(".base-wrap") ?? el!.querySelector(".base-wrap");
          const btn = t?.closest("button, a, [tabindex]");
          const focusTarget =
            btn instanceof HTMLElement && el!.contains(btn)
              ? btn
              : baseWrap instanceof HTMLElement
                ? baseWrap
                : el!;
          focusTarget.focus({ preventScroll: true });
          activeEmbedFocusTarget = focusTarget;
          intentionalEmbedExit = false;
        }
      });
      let pendingSlotZ = 0;
      let pendingSlotG = 0;
      el.addEventListener("keydown", (e) => {
        const mod = e.metaKey || e.ctrlKey;
        // Level 1: The outer collection/container card itself is selected
        if (e.target === el) {
          if (mod || e.altKey) return;
          if (e.key === "z") {
            pendingSlotZ = Date.now();
            pendingSlotG = 0;
            return;
          }
          if (e.key === " " || (e.key === "a" && Date.now() - pendingSlotZ < 600)) {
            pendingSlotZ = 0;
            pendingSlotG = 0;
            const foldBtn = el!.querySelector(".doc-col-fold-btn, .doc-embedded-collapsed-main");
            if (foldBtn instanceof HTMLElement) {
              e.preventDefault();
              e.stopPropagation();
              foldBtn.click();
              requestAnimationFrame(() => el!.focus({ preventScroll: true }));
              return;
            }
          }
          pendingSlotZ = 0;
          // Vim `gg` -> top of document; `G` -> bottom of document (last embed or last line)
          if (e.key === "g" && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            if (Date.now() - pendingSlotG < 600) {
              pendingSlotG = 0;
              if (cmView) {
                intentionalEmbedExit = true;
                activeEmbedFocusTarget = null;
                cmView.dispatch({ selection: { anchor: 0 }, scrollIntoView: true });
                cmView.focus();
              }
            } else {
              pendingSlotG = Date.now();
            }
            return;
          }
          pendingSlotG = 0;
          if (e.key === "G" && e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            if (cmView) {
              const doc = cmView.state.doc;
              const validIds = props.embedBlockIds ?? [];
              let lastLn = doc.lines;
              while (lastLn > 1 && !doc.line(lastLn).text.trim()) lastLn -= 1;
              const lastLine = doc.line(lastLn);
              const m = lastLine.text.trim().match(EMBED_MARKER_RE);
              if (m && validIds.includes(Number(m[1]))) {
                selectEmbedSlot(Number(m[1]));
              } else {
                intentionalEmbedExit = true;
                activeEmbedFocusTarget = null;
                cmView.dispatch({ selection: { anchor: lastLine.from }, scrollIntoView: true });
                cmView.focus();
              }
            }
            return;
          }
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            activateEmbedSlot(blockId, "start");
            return;
          }
          if (e.key === "ArrowDown" || e.key === "j") {
            e.preventDefault();
            e.stopPropagation();
            focusAroundEmbed(blockId, "below");
            return;
          }
          if (e.key === "ArrowUp" || e.key === "k") {
            e.preventDefault();
            e.stopPropagation();
            focusAroundEmbed(blockId, "above");
            return;
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            focusAroundEmbed(blockId, "above");
            return;
          }
        }
      });
      el.addEventListener("focusin", (e) => {
        if (e.target instanceof HTMLElement) {
          activeEmbedFocusTarget = e.target;
          intentionalEmbedExit = false;
        }
      });
      el.addEventListener("focusout", (e) => {
        if (intentionalEmbedExit) return;
        const nextTarget = e.relatedTarget as HTMLElement | null;
        if (nextTarget && el!.contains(nextTarget)) return;
        if (nextTarget && nextTarget !== document.body && nextTarget !== document.documentElement) {
          activeEmbedFocusTarget = null;
          return;
        }
        // If focus dropped to document.body (e.g. during a CodeMirror viewport redraw on scroll)
        // while the slot is still mounted, restore focus cleanly without scrolling!
        const restoreEl = activeEmbedFocusTarget;
        requestAnimationFrame(() => {
          if (intentionalEmbedExit || !restoreEl || !el!.isConnected) return;
          const cur = document.activeElement;
          if (!cur || cur === document.body || cur === document.documentElement) {
            if (restoreEl.isConnected) {
              restoreEl.focus({ preventScroll: true });
            } else {
              const bw = el!.querySelector(".base-wrap");
              if (bw instanceof HTMLElement) bw.focus({ preventScroll: true });
            }
          }
        });
      });
      el.addEventListener("trackr:collection-exit-escape", (e) => {
        e.stopPropagation();
        selectEmbedSlot(blockId);
      });

      embedDomCache.set(blockId, el);
    }
    return el;
  }

  function syncEmbedViewportLock(embedCount: number) {
    if (!cmView) return;
    const vs = (cmView as unknown as { viewState?: { printing?: boolean } }).viewState;
    if (!vs) return;
    // CodeMirror 6's ±1000px viewport virtualization detaches tall embedded collection widgets
    // into giant blank `.cm-gap` voids when scrolling inside `.node-page-scroll`, breaking both
    // visibility and keyboard focus at the bottom of multi-collection pages. Keep all embeds
    // mounted for normal-sized documents that contain inline embed blocks.
    const wantFullViewport =
      props.mode === "live" &&
      embedCount > 0 &&
      cmView.state.doc.lines <= 800;
    if (vs.printing !== wantFullViewport) {
      vs.printing = wantFullViewport;
      cmView.requestMeasure();
    }
  }

  function syncEmbedMounts() {
    if (!cmView || props.mode !== "live") {
      if (embedMounts().length > 0) setEmbedMounts([]);
      syncEmbedViewportLock(0);
      return;
    }
    const validSet = new Set(props.embedBlockIds ?? []);
    const ids: number[] = [];
    const seen = new Set<number>();
    const doc = cmView.state.doc;
    for (let ln = 1; ln <= doc.lines; ln += 1) {
      const m = doc.line(ln).text.trim().match(EMBED_MARKER_RE);
      if (!m) continue;
      const id = Number(m[1]);
      if (validSet.has(id) && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    const prev = embedMounts();
    if (prev.length === ids.length && prev.every((item, i) => item.blockId === ids[i])) {
      syncEmbedViewportLock(ids.length);
      return;
    }
    setEmbedMounts(ids.map((id) => ({ blockId: id, el: getOrCreateEmbedHost(id) })));
    syncEmbedViewportLock(ids.length);
  }

  function findEmbedLinePos(blockId: number): number | null {
    if (!cmView) return null;
    const doc = cmView.state.doc;
    const marker = formatEmbedMarker(blockId);
    for (let ln = 1; ln <= doc.lines; ln += 1) {
      const line = doc.line(ln);
      if (line.text.trim() === marker) return line.from;
    }
    return null;
  }

  /** Level 1: Select/highlight the embedded collection/container card itself (Enter to dive in, j/k to skip past). */
  function selectEmbedSlot(blockId: number) {
    intentionalEmbedExit = false;
    if (cmView) cmView.contentDOM.blur();
    const slotEl = getOrCreateEmbedHost(blockId);
    const focusMountedSlot = () => {
      if (!slotEl.isConnected) return false;
      activeEmbedFocusTarget = slotEl;
      slotEl.scrollIntoView({ block: "nearest" });
      slotEl.focus({ preventScroll: true });
      return true;
    };
    if (focusMountedSlot()) return;

    // If the embed is currently outside CodeMirror's rendered viewport (e.g. tall multi-collection doc),
    // ask CodeMirror to scroll that marker line into the viewport so the widget mounts, then focus it!
    const pos = findEmbedLinePos(blockId);
    if (cmView && pos !== null) {
      cmView.dispatch({
        effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 48 }),
      });
      cmView.requestMeasure({
        read: () => null,
        write: () => {
          if (!focusMountedSlot()) {
            requestAnimationFrame(() => {
              focusMountedSlot();
            });
          }
        },
      });
    }
  }

  /** Level 2: Enter inside the embedded collection (or open compact container / expand collapsed bar). */
  function activateEmbedSlot(blockId: number, edge: "start" | "end") {
    intentionalEmbedExit = false;
    if (cmView) cmView.contentDOM.blur();
    const slotEl = getOrCreateEmbedHost(blockId);
    const focusInner = () => {
      if (!slotEl.isConnected) return false;
      slotEl.scrollIntoView({ block: "nearest" });
      const baseWrap = slotEl.querySelector(".base-wrap");
      if (baseWrap instanceof HTMLElement) {
        activeEmbedFocusTarget = baseWrap;
        baseWrap.focus({ preventScroll: true });
        baseWrap.dispatchEvent(
          new CustomEvent("trackr:collection-focus-edge", { detail: { edge } }),
        );
        return true;
      }
      const compactBtn = slotEl.querySelector(
        ".doc-embedded-collapsed-main, .doc-embedded-container-main",
      );
      if (compactBtn instanceof HTMLElement) {
        compactBtn.click();
        return true;
      }
      return false;
    };
    if (focusInner()) return;

    const pos = findEmbedLinePos(blockId);
    if (cmView && pos !== null) {
      cmView.dispatch({
        effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 48 }),
      });
      cmView.requestMeasure({
        read: () => null,
        write: () => {
          if (!focusInner()) {
            requestAnimationFrame(() => {
              focusInner();
            });
          }
        },
      });
    }
  }

  function enterEmbedSlot(blockId: number, _edge: "start" | "end") {
    selectEmbedSlot(blockId);
  }

  function focusAroundEmbed(blockId: number, side: "above" | "below") {
    intentionalEmbedExit = true;
    activeEmbedFocusTarget = null;
    if (!cmView) return;
    const doc = cmView.state.doc;
    const marker = formatEmbedMarker(blockId);
    let targetLineNum = -1;
    for (let ln = 1; ln <= doc.lines; ln += 1) {
      if (doc.line(ln).text.trim() === marker) {
        targetLineNum = ln;
        break;
      }
    }
    if (targetLineNum < 0) {
      cmView.focus();
      return;
    }
    if (side === "above") {
      if (targetLineNum > 1) {
        const prevLine = doc.line(targetLineNum - 1);
        const prevEmbed = prevLine.text.trim().match(EMBED_MARKER_RE);
        if (prevEmbed && (props.embedBlockIds ?? []).includes(Number(prevEmbed[1]))) {
          enterEmbedSlot(Number(prevEmbed[1]), "end");
          return;
        }
        cmView.dispatch({ selection: { anchor: prevLine.to }, scrollIntoView: true });
        cmView.focus();
      } else {
        props.onExitUp?.();
      }
    } else {
      if (targetLineNum < doc.lines) {
        const nextLine = doc.line(targetLineNum + 1);
        const nextEmbed = nextLine.text.trim().match(EMBED_MARKER_RE);
        if (nextEmbed && (props.embedBlockIds ?? []).includes(Number(nextEmbed[1]))) {
          enterEmbedSlot(Number(nextEmbed[1]), "start");
          return;
        }
        cmView.dispatch({ selection: { anchor: nextLine.from }, scrollIntoView: true });
        cmView.focus();
      } else {
        // Embed is on the very last line — append a fresh line below it so you can type right away
        const end = doc.length;
        cmView.dispatch({
          changes: { from: end, to: end, insert: "\n" },
          selection: { anchor: end + 1 },
          scrollIntoView: true,
        });
        cmView.focus();
      }
    }
  }

  function focusAtBottomOfEditor() {
    if (!cmView) return;
    const doc = cmView.state.doc;
    const lastLine = doc.line(doc.lines);
    if (EMBED_MARKER_RE.test(lastLine.text.trim())) {
      const end = doc.length;
      cmView.dispatch({
        changes: { from: end, to: end, insert: "\n" },
        selection: { anchor: end + 1 },
        scrollIntoView: true,
      });
    } else {
      cmView.dispatch({
        selection: { anchor: doc.length },
        scrollIntoView: true,
      });
    }
    cmView.focus();
  }

  function insertEmbedMarkerAt(blockId: number, range?: { from: number; to: number }) {
    if (!cmView) return;
    const doc = cmView.state.doc;
    const marker = formatEmbedMarker(blockId);
    const from = range ? range.from : cmView.state.selection.main.from;
    const to = range ? range.to : cmView.state.selection.main.to;
    const beforeChar = from > 0 ? doc.sliceString(from - 1, from) : "";
    const afterChar = to < doc.length ? doc.sliceString(to, to + 1) : "";
    const prefix = from === 0 ? "" : beforeChar === "\n" ? "\n" : "\n\n";
    const suffix = afterChar === "\n" ? "\n" : "\n\n";
    const inserted = `${prefix}${marker}${suffix}`;
    const nextPos = from + inserted.length;
    cmView.dispatch({
      changes: { from, to, insert: inserted },
      selection: { anchor: nextPos },
      scrollIntoView: true,
    });
    syncEmbedMounts();
    queueMicrotask(() => {
      const slotEl = embedDomCache.get(blockId);
      slotEl?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  // Floating `[[wikilink]]` autocomplete state (anchored to cursor coordinates!)
  const [wikiSuggest, setWikiSuggest] = createSignal<{
    startIdx: number;
    cursorIdx: number;
    query: string;
    left: number;
    top: number;
    bottom?: number;
  } | null>(null);
  const [wikiIdx, setWikiIdx] = createSignal(0);

  // Floating `/` Notion-style slash command menu (anchored to cursor coordinates!)
  const [slashSuggest, setSlashSuggest] = createSignal<{
    startIdx: number;
    cursorIdx: number;
    query: string;
    left: number;
    top: number;
    bottom?: number;
  } | null>(null);
  const [slashIdx, setSlashIdx] = createSignal(0);
  let slashMenuEl: HTMLDivElement | undefined;

  // Floating selection formatting toolbar (appears cleanly above selected text)
  const [selectionBar, setSelectionBar] = createSignal<{
    left: number;
    top: number;
  } | null>(null);

  function scrollSlashActiveIntoView() {
    queueMicrotask(() => {
      const active = slashMenuEl?.querySelector(".slash-item.active");
      if (active instanceof HTMLElement) {
        active.scrollIntoView({ block: "nearest" });
      }
    });
  }

  const [backlinksOpen, setBacklinksOpen] = createSignal(true);
  const [unlinkedOpen, setUnlinkedOpen] = createSignal(false);
  const unlinkedMentions = createMemo(() => {
    if (!unlinkedOpen() || !props.expanded || !props.currentNode || !props.allNodes) return [];
    return findUnlinkedMentions(props.currentNode, props.allNodes, 20);
  });
  const [lightbox, setLightbox] = createSignal<{ src: string; alt: string } | null>(null);
  const [dropActive, setDropActive] = createSignal(false);
  const [uploadingCount, setUploadingCount] = createSignal(0);
  const [fileInputAccept, setFileInputAccept] = createSignal<string>("*/*");
  let fileInputEl: HTMLInputElement | undefined;
  let pendingUploadRange: { from: number; to: number } | null = null;

  function formatAttachmentMarkdown(att: Attachment): string {
    const safeLabel = att.filename.replace(/[\[\]]/g, "");
    return isImageMime(att.mime_type, att.filename)
      ? `![${safeLabel}](${att.url})`
      : `[${safeLabel}](${att.url})`;
  }

  async function uploadAndInsertFiles(
    files: File[],
    view: EditorView | undefined,
    replaceRange?: { from: number; to: number },
  ) {
    if (!props.onUploadFile || !view || files.length === 0) return;
    const baseFrom = replaceRange ? replaceRange.from : view.state.selection.main.from;
    const baseTo = replaceRange ? replaceRange.to : view.state.selection.main.to;
    const placeholder =
      files.length === 1
        ? `*(uploading ${files[0].name || "file"}…)*`
        : `*(uploading ${files.length} files…)*`;

    view.dispatch({
      changes: { from: baseFrom, to: baseTo, insert: placeholder },
      selection: { anchor: baseFrom + placeholder.length },
    });

    setUploadingCount((c) => c + files.length);
    const insertedSnippets: string[] = [];
    try {
      for (const f of files) {
        try {
          const att = await props.onUploadFile(f);
          if (att) {
            insertedSnippets.push(formatAttachmentMarkdown(att));
          }
        } catch {
          // error is surfaced by parent toast
        }
      }
    } finally {
      setUploadingCount((c) => Math.max(0, c - files.length));
    }

    if (!cmView) return;
    const docText = cmView.state.doc.toString();
    const phIdx = docText.indexOf(placeholder);
    const replacement = insertedSnippets.join("\n");
    if (phIdx >= 0) {
      cmView.dispatch({
        changes: { from: phIdx, to: phIdx + placeholder.length, insert: replacement },
        selection: { anchor: phIdx + replacement.length },
      });
    } else if (replacement) {
      const pos = cmView.state.selection.main.head;
      cmView.dispatch({
        changes: { from: pos, to: pos, insert: replacement },
        selection: { anchor: pos + replacement.length },
      });
    }
    const nextDoc = cmView.state.doc.toString();
    lastEmittedValue = nextDoc;
    props.onChange(nextDoc);
    dirty = false;
    props.onSave(nextDoc);
    cmView.focus();
  }

  function triggerFileUploadPicker(accept: string, range?: { from: number; to: number }) {
    if (!props.onUploadFile || !fileInputEl) return;
    pendingUploadRange = range ?? null;
    setFileInputAccept(accept);
    fileInputEl.value = "";
    fileInputEl.click();
  }

  // Wikilink hover card preview (works in Live Preview & Read mode!)
  const [hoverCard, setHoverCard] = createSignal<{
    node: TrackrNode;
    left: number;
    top: number;
  } | null>(null);
  let hoverShowTimer: number | undefined;
  let hoverHideTimer: number | undefined;

  function clearHoverTimers() {
    if (hoverShowTimer !== undefined) {
      window.clearTimeout(hoverShowTimer);
      hoverShowTimer = undefined;
    }
    if (hoverHideTimer !== undefined) {
      window.clearTimeout(hoverHideTimer);
      hoverHideTimer = undefined;
    }
  }

  function handleWrapMouseOver(e: MouseEvent) {
    const el = (e.target as HTMLElement | null)?.closest?.(
      ".cm-wikilink, .md-wikilink",
    ) as HTMLElement | null;
    if (!el || !props.allNodes) return;
    const rawTarget = (
      el.dataset.target ||
      el.textContent ||
      ""
    )
      .replace(/^\[\[|\]\]$/g, "")
      .split("|")[0]
      .trim()
      .toLowerCase();
    if (!rawTarget) return;
    const found = getNodeTitleMap(props.allNodes).get(rawTarget);
    if (!found) return;
    clearHoverTimers();
    const rect = el.getBoundingClientRect();
    hoverShowTimer = window.setTimeout(() => {
      setHoverCard({
        node: found,
        left: Math.min(Math.max(12, rect.left), window.innerWidth - 320),
        top: Math.min(rect.bottom + 8, window.innerHeight - 210),
      });
    }, 220);
  }

  function handleWrapMouseOut(e: MouseEvent) {
    const el = (e.target as HTMLElement | null)?.closest?.(".cm-wikilink, .md-wikilink");
    if (!el) return;
    if (hoverShowTimer !== undefined) {
      window.clearTimeout(hoverShowTimer);
      hoverShowTimer = undefined;
    }
    hoverHideTimer = window.setTimeout(() => {
      setHoverCard(null);
    }, 180);
  }

  onCleanup(clearHoverTimers);

  const wikiMatches = (): TrackrNode[] => {
    const s = wikiSuggest();
    if (!s || !props.allNodes) return [];
    const q = s.query.trim().toLowerCase();
    return props.allNodes
      .filter((n) => !isTemplateNode(n) && (!q || n.title.toLowerCase().includes(q)))
      .slice(0, 8);
  };

  const slashMatches = (): SlashCommandItem[] => {
    const s = slashSuggest();
    if (!s) return [];
    const q = s.query.trim().toLowerCase();
    const mediaItems: SlashCommandItem[] = props.onUploadFile
      ? [
          {
            id: "upload_image",
            category: "Media",
            label: "Image",
            hint: "Upload image",
            icon: "▣",
            keywords: "image photo picture screenshot png jpg upload media",
            insert: () => ({ text: "" }),
            action: () => {
              const cur = slashSuggest();
              setSlashSuggest(null);
              if (cur) {
                triggerFileUploadPicker("image/*", { from: cur.startIdx, to: cur.cursorIdx });
              }
            },
          },
          {
            id: "upload_file",
            category: "Media",
            label: "File",
            hint: "Attach file",
            icon: "⎙",
            keywords: "file attach attachment upload pdf document binary",
            insert: () => ({ text: "" }),
            action: () => {
              const cur = slashSuggest();
              setSlashSuggest(null);
              if (cur) {
                triggerFileUploadPicker("*/*", { from: cur.startIdx, to: cur.cursorIdx });
              }
            },
          },
        ]
      : [];
    const embedItems: SlashCommandItem[] = [
      ...(props.onEmbedCollection
        ? [
            {
              id: "embed_collection",
              category: "Blocks" as const,
              label: "Collection",
              hint: "Inline base",
              icon: "⊞",
              keywords: "collection base database table board calendar embed",
              insert: () => ({ text: "" }),
              action: () => {
                const cur = slashSuggest();
                setSlashSuggest(null);
                const range = cur ? { from: cur.startIdx, to: cur.cursorIdx } : undefined;
                if (range && cmView) {
                  cmView.dispatch({
                    changes: { from: range.from, to: range.to, insert: "" },
                    selection: { anchor: range.from },
                  });
                }
                const res = props.onEmbedCollection?.("table");
                if (res && typeof (res as Promise<number | null>).then === "function") {
                  void (res as Promise<number | null>).then((blockId) => {
                    if (blockId && cmView) {
                      const pos = range ? Math.min(range.from, cmView.state.doc.length) : cmView.state.selection.main.head;
                      insertEmbedMarkerAt(blockId, { from: pos, to: pos });
                    }
                  });
                }
              },
            },
          ]
        : []),
      ...(props.onEmbedContainer
        ? [
            {
              id: "embed_container",
              category: "Blocks" as const,
              label: "Container",
              hint: "Sub-container",
              icon: "▣",
              keywords: "container folder subpage space embed nested",
              insert: () => ({ text: "" }),
              action: () => {
                const cur = slashSuggest();
                setSlashSuggest(null);
                const range = cur ? { from: cur.startIdx, to: cur.cursorIdx } : undefined;
                if (range && cmView) {
                  cmView.dispatch({
                    changes: { from: range.from, to: range.to, insert: "" },
                    selection: { anchor: range.from },
                  });
                }
                const res = props.onEmbedContainer?.();
                if (res && typeof (res as Promise<number | null>).then === "function") {
                  void (res as Promise<number | null>).then((blockId) => {
                    if (blockId && cmView) {
                      const pos = range ? Math.min(range.from, cmView.state.doc.length) : cmView.state.selection.main.head;
                      insertEmbedMarkerAt(blockId, { from: pos, to: pos });
                    }
                  });
                }
              },
            },
          ]
        : []),
      ...(props.onEmbedSubPage
        ? [
            {
              id: "embed_subpage",
              category: "Blocks" as const,
              label: "Sub-page",
              hint: "New linked doc",
              icon: "¶",
              keywords: "page subpage doc link nested note separate",
              insert: () => ({ text: "" }),
              action: () => {
                const cur = slashSuggest();
                setSlashSuggest(null);
                const range = cur ? { from: cur.startIdx, to: cur.cursorIdx } : undefined;
                if (range && cmView) {
                  cmView.dispatch({
                    changes: { from: range.from, to: range.to, insert: "" },
                    selection: { anchor: range.from },
                  });
                }
                const res = props.onEmbedSubPage?.();
                if (res && typeof (res as Promise<number | null>).then === "function") {
                  void (res as Promise<number | null>).then((blockId) => {
                    if (blockId && cmView) {
                      const pos = range
                        ? Math.min(range.from, cmView.state.doc.length)
                        : cmView.state.selection.main.head;
                      insertEmbedMarkerAt(blockId, { from: pos, to: pos });
                    }
                  });
                }
              },
            },
          ]
        : []),
      ...(props.onEmbedColumns
        ? [
            {
              id: "embed_columns",
              category: "Blocks" as const,
              label: "Columns",
              hint: "Side-by-side",
              icon: "◫",
              keywords: "columns layout side by side grid two three split",
              insert: () => ({ text: "" }),
              action: () => {
                const cur = slashSuggest();
                setSlashSuggest(null);
                const range = cur ? { from: cur.startIdx, to: cur.cursorIdx } : undefined;
                if (range && cmView) {
                  cmView.dispatch({
                    changes: { from: range.from, to: range.to, insert: "" },
                    selection: { anchor: range.from },
                  });
                }
                const res = props.onEmbedColumns?.();
                if (res && typeof (res as Promise<number | null>).then === "function") {
                  void (res as Promise<number | null>).then((blockId) => {
                    if (blockId && cmView) {
                      const pos = range
                        ? Math.min(range.from, cmView.state.doc.length)
                        : cmView.state.selection.main.head;
                      insertEmbedMarkerAt(blockId, { from: pos, to: pos });
                    }
                  });
                }
              },
            },
          ]
        : []),
      ...(props.onEmbedSection
        ? [
            {
              id: "embed_section",
              category: "Blocks" as const,
              label: "Section",
              hint: "Collapsible",
              icon: "▾",
              keywords: "section toggle collapsible fold group",
              insert: () => ({ text: "" }),
              action: () => {
                const cur = slashSuggest();
                setSlashSuggest(null);
                const range = cur ? { from: cur.startIdx, to: cur.cursorIdx } : undefined;
                if (range && cmView) {
                  cmView.dispatch({
                    changes: { from: range.from, to: range.to, insert: "" },
                    selection: { anchor: range.from },
                  });
                }
                const res = props.onEmbedSection?.();
                if (res && typeof (res as Promise<number | null>).then === "function") {
                  void (res as Promise<number | null>).then((blockId) => {
                    if (blockId && cmView) {
                      const pos = range
                        ? Math.min(range.from, cmView.state.doc.length)
                        : cmView.state.selection.main.head;
                      insertEmbedMarkerAt(blockId, { from: pos, to: pos });
                    }
                  });
                }
              },
            },
          ]
        : []),
      ...(props.onEmbedButton
        ? [
            {
              id: "embed_button",
              category: "Blocks" as const,
              label: "Button",
              hint: "Action / Automation",
              icon: "▷",
              keywords: "button action trigger automation output run",
              insert: () => ({ text: "" }),
              action: () => {
                const cur = slashSuggest();
                setSlashSuggest(null);
                const range = cur ? { from: cur.startIdx, to: cur.cursorIdx } : undefined;
                if (range && cmView) {
                  cmView.dispatch({
                    changes: { from: range.from, to: range.to, insert: "" },
                    selection: { anchor: range.from },
                  });
                }
                const res = props.onEmbedButton?.();
                if (res && typeof (res as Promise<number | null>).then === "function") {
                  void (res as Promise<number | null>).then((blockId) => {
                    if (blockId && cmView) {
                      const pos = range
                        ? Math.min(range.from, cmView.state.doc.length)
                        : cmView.state.selection.main.head;
                      insertEmbedMarkerAt(blockId, { from: pos, to: pos });
                    }
                  });
                }
              },
            },
          ]
        : []),
      ...(props.onEmbedCanvas
        ? [
            {
              id: "embed_canvas",
              category: "Blocks" as const,
              label: "Canvas Diagram",
              hint: "Spatial board",
              icon: "◇",
              keywords: "canvas diagram whiteboard spatial flowchart mindmap graph",
              insert: () => ({ text: "" }),
              action: () => {
                const cur = slashSuggest();
                setSlashSuggest(null);
                const range = cur ? { from: cur.startIdx, to: cur.cursorIdx } : undefined;
                if (range && cmView) {
                  cmView.dispatch({
                    changes: { from: range.from, to: range.to, insert: "" },
                    selection: { anchor: range.from },
                  });
                }
                const res = props.onEmbedCanvas?.();
                if (res && typeof (res as Promise<number | null>).then === "function") {
                  void (res as Promise<number | null>).then((blockId) => {
                    if (blockId && cmView) {
                      const pos = range
                        ? Math.min(range.from, cmView.state.doc.length)
                        : cmView.state.selection.main.head;
                      insertEmbedMarkerAt(blockId, { from: pos, to: pos });
                    }
                  });
                }
              },
            },
          ]
        : []),
      ...(props.onOpenEmbedMenu
        ? [
            {
              id: "embed_existing",
              category: "Blocks" as const,
              label: "Embed Item / Container / Diagram",
              hint: "Pick existing",
              icon: "❖",
              keywords: "embed item page diagram container existing link transclude",
              insert: () => ({ text: "" }),
              action: () => {
                const cur = slashSuggest();
                setSlashSuggest(null);
                if (cur && cmView) {
                  cmView.dispatch({
                    changes: { from: cur.startIdx, to: cur.cursorIdx, insert: "" },
                    selection: { anchor: cur.startIdx },
                  });
                }
                props.onOpenEmbedMenu?.();
              },
            },
          ]
        : []),
    ];
    const tplItems: SlashCommandItem[] = (props.pageTemplates ?? []).map((t) => ({
      id: `tpl_${t.id}`,
      category: "Templates",
      label: t.name,
      hint: "Template",
      icon: t.icon || "⊞",
      keywords: `template ${t.name.toLowerCase()}`,
      insert: () => ({ text: t.body_md }),
    }));
    const all = [...BASE_SLASH_COMMANDS, ...embedItems, ...mediaItems, ...tplItems];
    if (!q) return all;
    return all.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.keywords.includes(q) ||
        c.category.toLowerCase().includes(q),
    );
  };

  function detectAutocompleteInView(view: EditorView) {
    const { main } = view.state.selection;
    if (!main.empty) {
      setWikiSuggest(null);
      setSlashSuggest(null);
      // Position floating selection formatting bar cleanly above the selected text
      const selText = view.state.sliceDoc(main.from, main.to).trim();
      if (selText.length > 0 && view.hasFocus) {
        const startCoords = view.coordsAtPos(main.from);
        const endCoords = view.coordsAtPos(main.to);
        if (startCoords && endCoords) {
          const midX = (startCoords.left + endCoords.right) / 2;
          const topY = Math.min(startCoords.top, endCoords.top) - 44;
          setSelectionBar({
            left: Math.min(Math.max(140, midX), window.innerWidth - 140),
            top: topY < 12 ? Math.max(startCoords.bottom, endCoords.bottom) + 8 : topY,
          });
          return;
        }
      }
      setSelectionBar(null);
      return;
    }
    setSelectionBar(null);
    const pos = main.head;
    const line = view.state.doc.lineAt(pos);
    const before = line.text.slice(0, pos - line.from);

    // 1. Check [[wikilink]] first
    const open = before.lastIndexOf("[[");
    if (open >= 0) {
      const between = before.slice(open + 2);
      if (!between.includes("]]")) {
        const coords = view.coordsAtPos(pos);
        const spaceBelow = coords ? window.innerHeight - coords.bottom : 360;
        const flipUp = coords !== null && spaceBelow < 240 && coords.top > 240;
        setSlashSuggest(null);
        setWikiSuggest({
          startIdx: line.from + open,
          cursorIdx: pos,
          query: between,
          left: coords ? Math.min(Math.max(12, coords.left), window.innerWidth - 292) : 40,
          top: coords ? coords.bottom + 6 : 120,
          bottom: flipUp && coords ? window.innerHeight - coords.top + 6 : undefined,
        });
        setWikiIdx(0);
        return;
      }
    }
    setWikiSuggest(null);

    // 2. Check `/` slash command (at start of line or after whitespace, single token query)
    const slashMatch = before.match(/(^|\s)\/([a-zA-Z0-9_-]*)$/);
    if (slashMatch) {
      const slashPosInLine = before.length - slashMatch[2].length - 1;
      const anchorPos = line.from + slashPosInLine;
      const coords = view.coordsAtPos(anchorPos) ?? view.coordsAtPos(pos);
      const spaceBelow = coords ? window.innerHeight - coords.bottom : 360;
      const flipUp = coords !== null && spaceBelow < 320 && coords.top > 300;
      setSlashSuggest({
        startIdx: anchorPos,
        cursorIdx: pos,
        query: slashMatch[2],
        left: coords ? Math.min(Math.max(12, coords.left), window.innerWidth - 292) : 40,
        top: coords ? coords.bottom + 6 : 120,
        bottom: flipUp && coords ? window.innerHeight - coords.top + 6 : undefined,
      });
      setSlashIdx(0);
      return;
    }
    setSlashSuggest(null);
  }

  function insertSlashCommand(cmd: SlashCommandItem) {
    const s = slashSuggest();
    if (!s || !cmView) return;
    if (cmd.action) {
      cmd.action();
      return;
    }
    if (cmd.id === "table" && props.mode === "live") {
      const tableMd = "| Column 1 | Column 2 |\n| :--- | :--- |\n|  |  |";
      const lineStart = cmView.state.doc.lineAt(s.startIdx).from;
      const needsLeadingNl = s.startIdx > lineStart;
      const prefix = needsLeadingNl ? "\n" : "";
      const tableFrom = s.startIdx + prefix.length;
      const insertText = `${prefix}${tableMd}\n`;
      const caretAfter = s.startIdx + insertText.length;
      pendingTableFocus = { tableFrom, row: -1, col: 0, selectAll: true };
      cmView.dispatch({
        changes: { from: s.startIdx, to: s.cursorIdx, insert: insertText },
        selection: { anchor: caretAfter },
      });
      setSlashSuggest(null);
      return;
    }
    const res = cmd.insert();
    const nextCaret =
      res.cursorOffset !== undefined ? s.startIdx + res.cursorOffset : s.startIdx + res.text.length;
    cmView.dispatch({
      changes: { from: s.startIdx, to: s.cursorIdx, insert: res.text },
      selection: { anchor: nextCaret },
    });
    setSlashSuggest(null);
    cmView.focus();
  }

  function insertWikilinkTitle(title: string) {
    const s = wikiSuggest();
    if (!s || !cmView) return;
    const after = cmView.state.sliceDoc(s.cursorIdx, Math.min(s.cursorIdx + 2, cmView.state.doc.length));
    const closing = after === "]]" ? "" : "]]";
    const inserted = `[[${title}${closing}`;
    const nextCaret = s.startIdx + inserted.length + (closing ? 0 : 2);
    cmView.dispatch({
      changes: { from: s.startIdx, to: s.cursorIdx, insert: inserted },
      selection: { anchor: nextCaret },
    });
    setWikiSuggest(null);
    cmView.focus();
  }

  function insertWikilink(node: TrackrNode) {
    insertWikilinkTitle(node.title);
  }

  function scheduleSave(docText: string) {
    dirty = true;
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = undefined;
      if (dirty) {
        dirty = false;
        props.onSave(cmView ? cmView.state.doc.toString() : docText);
      }
    }, 600);
  }

  function flushSave() {
    if (saveTimer !== undefined) {
      window.clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    if (dirty && cmView) {
      dirty = false;
      props.onSave(cmView.state.doc.toString());
    }
  }

  let wrapEl: HTMLDivElement | undefined;
  const [outlineOpen, setOutlineOpen] = createSignal(false);
  const docHeadings = createMemo(() => extractDocumentHeadings(props.value));

  function jumpToHeading(headingQuery: string, exactLineIdx?: number) {
    const wantSlug = slugifyHeading(headingQuery);
    const wantLow = headingQuery.trim().toLowerCase();
    const match =
      exactLineIdx !== undefined
        ? { lineIdx: exactLineIdx, slug: wantSlug }
        : docHeadings().find(
            (h) => h.slug === wantSlug || h.text.trim().toLowerCase() === wantLow,
          );
    if (!match) return;

    if (props.mode === "preview") {
      const target = wrapEl?.querySelector(
        `[data-heading-slug="${CSS.escape(match.slug)}"]`,
      );
      if (target instanceof HTMLElement) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      return;
    }

    if (cmView) {
      const lineNum = Math.max(1, Math.min(cmView.state.doc.lines, match.lineIdx + 1));
      const line = cmView.state.doc.line(lineNum);
      cmView.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 48 }),
      });
      cmView.focus();
    }
  }

  const liveCallbacks: LivePreviewCallbacks = {
    getAllNodes: () => props.allNodes ?? [],
    getBlobBaseUrl: () => props.blobBaseUrl,
    onOpenWikilink: (target, inNewTab) => props.onOpenWikilink?.(target, inNewTab),
    onJumpToHeading: (heading) => jumpToHeading(heading),
    onClickTag: (tag) => props.onClickTag?.(tag),
    onOpenLightbox: (src, alt) => setLightbox({ src, alt }),
    onDocMutateSave: (nextDoc) => {
      lastEmittedValue = nextDoc;
      props.onChange(nextDoc);
      dirty = false;
      props.onSave(nextDoc);
    },
  };

  const liveExtension = [
    createLivePreviewPlugin(liveCallbacks),
    makeRichBlockExtension(liveCallbacks),
  ];

  function mountCodeMirror() {
    if (!hostEl || cmView) return;

    const customKeys = Prec.highest(
      keymap.of([
        {
          key: "Alt-ArrowDown",
          run: (view) => {
            const sel = view.state.selection.main;
            const doc = view.state.doc;
            const curLine = doc.lineAt(sel.head);
            if (curLine.number < doc.lines) {
              const nextLine = doc.line(curLine.number + 1);
              const em = nextLine.text.trim().match(EMBED_MARKER_RE);
              if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
                focusAroundEmbed(Number(em[1]), "below");
                return true;
              }
            }
            return moveLinesVertically(view, 1);
          },
        },
        {
          key: "Mod-End",
          run: () => {
            focusAtBottomOfEditor();
            return true;
          },
        },
        {
          key: "j",
          run: (view) => {
            if (!props.vimMode || vimStatus() !== "NORMAL" || props.mode !== "live") return false;
            const sel = view.state.selection.main;
            if (!sel.empty) return false;
            const doc = view.state.doc;
            const curLine = doc.lineAt(sel.head);
            const curEm = curLine.text.trim().match(EMBED_MARKER_RE);
            if (curEm && (props.embedBlockIds ?? []).includes(Number(curEm[1]))) {
              enterEmbedSlot(Number(curEm[1]), "start");
              return true;
            }
            if (curLine.number < doc.lines) {
              const nextLine = doc.line(curLine.number + 1);
              const em = nextLine.text.trim().match(EMBED_MARKER_RE);
              if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
                enterEmbedSlot(Number(em[1]), "start");
                return true;
              }
            }
            return false;
          },
        },
        {
          key: "k",
          run: (view) => {
            if (!props.vimMode || vimStatus() !== "NORMAL" || props.mode !== "live") return false;
            const sel = view.state.selection.main;
            if (!sel.empty) return false;
            const doc = view.state.doc;
            const curLine = doc.lineAt(sel.head);
            const curEm = curLine.text.trim().match(EMBED_MARKER_RE);
            if (curEm && (props.embedBlockIds ?? []).includes(Number(curEm[1]))) {
              enterEmbedSlot(Number(curEm[1]), "end");
              return true;
            }
            if (curLine.number > 1) {
              const prevLine = doc.line(curLine.number - 1);
              const em = prevLine.text.trim().match(EMBED_MARKER_RE);
              if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
                enterEmbedSlot(Number(em[1]), "end");
                return true;
              }
            }
            return false;
          },
        },
        {
          key: "ArrowDown",
          run: (view) => {
            const m = wikiMatches();
            if (wikiSuggest() && m.length > 0) {
              setWikiIdx((wikiIdx() + 1) % m.length);
              return true;
            }
            const sm = slashMatches();
            if (slashSuggest() && sm.length > 0) {
              setSlashIdx((slashIdx() + 1) % sm.length);
              scrollSlashActiveIntoView();
              return true;
            }
            const sel = view.state.selection.main;
            if (sel.empty) {
              const doc = view.state.doc;
              const curLine = doc.lineAt(sel.head);
              if (props.mode === "live" && curLine.number < doc.lines) {
                const nextLine = doc.line(curLine.number + 1);
                const m = nextLine.text.trim().match(EMBED_MARKER_RE);
                if (m && (props.embedBlockIds ?? []).includes(Number(m[1]))) {
                  enterEmbedSlot(Number(m[1]), "start");
                  return true;
                }
              }
              if (props.onExitDown && curLine.number === doc.lines) {
                view.contentDOM.blur();
                props.onExitDown();
                return true;
              }
            }
            return false;
          },
        },
        {
          key: "ArrowUp",
          run: (view) => {
            const m = wikiMatches();
            if (wikiSuggest() && m.length > 0) {
              setWikiIdx((wikiIdx() - 1 + m.length) % m.length);
              return true;
            }
            const sm = slashMatches();
            if (slashSuggest() && sm.length > 0) {
              setSlashIdx((slashIdx() - 1 + sm.length) % sm.length);
              scrollSlashActiveIntoView();
              return true;
            }
            const sel = view.state.selection.main;
            if (sel.empty) {
              const doc = view.state.doc;
              const curLine = doc.lineAt(sel.head);
              if (props.mode === "live" && curLine.number > 1) {
                const prevLine = doc.line(curLine.number - 1);
                const em = prevLine.text.trim().match(EMBED_MARKER_RE);
                if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
                  enterEmbedSlot(Number(em[1]), "end");
                  return true;
                }
              }
              if (props.onExitUp && curLine.number === 1) {
                view.contentDOM.blur();
                props.onExitUp();
                return true;
              }
            }
            return false;
          },
        },
        {
          key: "Enter",
          run: (view) => {
            const m = wikiMatches();
            if (wikiSuggest() && m.length > 0) {
              insertWikilink(m[wikiIdx()] ?? m[0]);
              return true;
            }
            const sm = slashMatches();
            if (slashSuggest() && sm.length > 0) {
              insertSlashCommand(sm[slashIdx()] ?? sm[0]);
              return true;
            }
            if (props.vimMode && vimStatus() !== "INSERT") return false;
            return handleSmartEnter(view);
          },
        },
        {
          key: "Backspace",
          run: (view) => {
            if (props.vimMode && vimStatus() !== "INSERT") return false;
            const sel = view.state.selection.main;
            if (sel.empty && props.mode === "live") {
              const doc = view.state.doc;
              const line = doc.lineAt(sel.head);
              if (sel.head === line.from && line.number > 1) {
                const prevLine = doc.line(line.number - 1);
                const em = prevLine.text.trim().match(EMBED_MARKER_RE);
                if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
                  enterEmbedSlot(Number(em[1]), "end");
                  return true;
                }
              }
            }
            return handleSmartBackspace(view);
          },
        },
        {
          key: "Delete",
          run: (view) => {
            const sel = view.state.selection.main;
            if (sel.empty && props.mode === "live") {
              const doc = view.state.doc;
              const line = doc.lineAt(sel.head);
              if (sel.head === line.to && line.number < doc.lines) {
                const nextLine = doc.line(line.number + 1);
                const em = nextLine.text.trim().match(EMBED_MARKER_RE);
                if (em && (props.embedBlockIds ?? []).includes(Number(em[1]))) {
                  enterEmbedSlot(Number(em[1]), "start");
                  return true;
                }
              }
            }
            return false;
          },
        },
        {
          key: "Tab",
          run: (view) => {
            const m = wikiMatches();
            if (wikiSuggest() && m.length > 0) {
              insertWikilink(m[wikiIdx()] ?? m[0]);
              return true;
            }
            const sm = slashMatches();
            if (slashSuggest() && sm.length > 0) {
              insertSlashCommand(sm[slashIdx()] ?? sm[0]);
              return true;
            }
            if (props.vimMode && vimStatus() !== "INSERT") return false;
            return indentListLine(view, false);
          },
        },
        {
          key: "Shift-Tab",
          run: (view) => {
            if (props.vimMode && vimStatus() !== "INSERT") return false;
            return indentListLine(view, true);
          },
        },
        {
          key: "Escape",
          run: (view) => {
            if (wikiSuggest()) {
              setWikiSuggest(null);
              return true;
            }
            if (slashSuggest()) {
              setSlashSuggest(null);
              return true;
            }
            if (selectionBar()) {
              setSelectionBar(null);
              return true;
            }
            // In Vim mode, let @replit/codemirror-vim handle Escape in Insert/Visual mode;
            // pressing Escape while already in Normal mode cleanly exits the editor so Page shortcuts work.
            if (props.vimMode) {
              if (vimStatus() !== "NORMAL" || !view.state.selection.main.empty) return false;
            }
            view.contentDOM.blur();
            props.onBlur?.();
            return true;
          },
        },
        {
          key: "Mod-b",
          run: (view) => toggleWrapSelection(view, "**"),
        },
        {
          key: "Mod-i",
          run: (view) => toggleWrapSelection(view, "*"),
        },
        {
          key: "Mod-`",
          run: (view) => toggleWrapSelection(view, "`"),
        },
        {
          key: "Mod-Shift-x",
          run: (view) => toggleWrapSelection(view, "~~"),
        },
        {
          key: "Mod-Shift-h",
          run: (view) => toggleWrapSelection(view, "=="),
        },
        {
          key: "Mod-k",
          run: (view) => wrapAsLink(view),
        },
        {
          key: "Mod-f",
          run: () => {
            openFindBar(false);
            return true;
          },
        },
        {
          key: "Mod-h",
          run: () => {
            openFindBar(true);
            return true;
          },
        },
        {
          key: "Alt-ArrowUp",
          run: (view) => moveLinesVertically(view, -1),
        },
        {
          key: "Alt-ArrowDown",
          run: (view) => moveLinesVertically(view, 1),
        },
        {
          key: "Mod-Shift-d",
          run: (view) => duplicateLinesDown(view),
        },
        {
          key: "Alt-Shift-ArrowDown",
          run: (view) => duplicateLinesDown(view),
        },
        {
          key: "Mod-Enter",
          run: (view) => toggleTaskLine(view),
        },
        {
          key: "Mod-s",
          run: (view) => {
            dirty = false;
            if (saveTimer !== undefined) {
              window.clearTimeout(saveTimer);
              saveTimer = undefined;
            }
            props.onSave(view.state.doc.toString());
            return true;
          },
        },
        {
          key: "Mod-e",
          run: (view) => {
            dirty = false;
            props.onSave(view.state.doc.toString());
            props.onModeChange(props.mode === "preview" ? "live" : "preview");
            return true;
          },
        },
      ]),
    );

    const state = EditorState.create({
      doc: props.value,
      extensions: [
        history(),
        markdown(),
        drawSelection(),
        EditorView.lineWrapping,
        cmPlaceholder(
          props.placeholder !== undefined
            ? props.placeholder
            : "Start writing... Type / for commands, [[ to link a page, # for headings, - [ ] for tasks",
        ),
        liveCompartment.of(props.mode === "live" ? liveExtension : []),
        embedCompartment.of(
          props.mode === "live" && (props.embedBlockIds?.length ?? 0) > 0
            ? makeEmbedBlockExtension(props.embedBlockIds ?? [], getOrCreateEmbedHost)
            : [],
        ),
        findCompartment.of([]),
        vimCompartment.of(props.vimMode ? Prec.high(vim({ status: false })) : []),
        customKeys,
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const next = update.state.doc.toString();
            lastEmittedValue = next;
            props.onChange(next);
            scheduleSave(next);
            syncEmbedMounts();
            if (findOpen()) setDocTick((n) => n + 1);
          }
          if (update.docChanged || update.selectionSet) {
            detectAutocompleteInView(update.view);
            if (props.vimMode) emitVimStatus();
          }
        }),
        EditorView.domEventHandlers({
          focus: () => {
            activeVimWriteHandler = () => {
              if (!cmView) return;
              dirty = false;
              if (saveTimer !== undefined) {
                window.clearTimeout(saveTimer);
                saveTimer = undefined;
              }
              props.onSave(cmView.state.doc.toString());
            };
          },
          blur: () => {
            setTimeout(() => {
              setWikiSuggest(null);
              setSlashSuggest(null);
              setSelectionBar(null);
            }, 150);
            flushSave();
            props.onBlur?.();
          },
          keydown: (e, view) => {
            if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
            const target = e.target as HTMLElement | null;
            if (target?.closest(".cm-embed-slot")) return false;
            if (props.vimMode && vimStatus() === "NORMAL") return false;
            const sel = view.state.selection.main;
            if (sel.empty) return false;
            const selectedText = view.state.doc.sliceString(sel.from, sel.to);
            const wrapped = computeSelectionWrap(selectedText, sel.from, sel.to, e.key);
            if (!wrapped) return false;
            e.preventDefault();
            view.dispatch({
              changes: { from: sel.from, to: sel.to, insert: wrapped.insert },
              selection: { anchor: wrapped.nextFrom, head: wrapped.nextTo },
            });
            return true;
          },
          paste: (e, view) => {
            const dt = e.clipboardData;
            if (!dt) return false;
            // 1) Smart URL paste: pasting an http(s) URL over selected text creates [text](url)
            const sel = view.state.selection.main;
            const files: File[] = [];
            if (dt.files && dt.files.length > 0) {
              for (const f of Array.from(dt.files)) {
                files.push(f);
              }
            } else if (dt.items) {
              for (const item of Array.from(dt.items)) {
                if (item.kind === "file") {
                  const f = item.getAsFile();
                  if (f) files.push(f);
                }
              }
            }
            if (files.length === 0 && !sel.empty) {
              const pastedText = dt.getData("text/plain");
              const selectedText = view.state.doc.sliceString(sel.from, sel.to);
              const mdLink = formatSmartUrlPaste(selectedText, pastedText);
              if (mdLink) {
                e.preventDefault();
                view.dispatch({
                  changes: { from: sel.from, to: sel.to, insert: mdLink },
                  selection: { anchor: sel.from + mdLink.length },
                });
                return true;
              }
            }
            if (!props.onUploadFile || files.length === 0) return false;
            e.preventDefault();
            void uploadAndInsertFiles(files, view);
            return true;
          },
          dragover: (e) => {
            const t = e.target as HTMLElement | null;
            if (
              activeNodeDrag() &&
              props.onDropNodesIntoEditor &&
              !t?.closest(".cm-embed-slot")
            ) {
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
              setDropActive(true);
              return true;
            }
            if (!props.onUploadFile) return false;
            if (e.dataTransfer?.types?.includes("Files")) {
              e.preventDefault();
              setDropActive(true);
              return true;
            }
            return false;
          },
          dragleave: (e) => {
            const rel = e.relatedTarget as Node | null;
            if (!wrapEl?.contains(rel)) setDropActive(false);
            return false;
          },
          drop: (e, view) => {
            setDropActive(false);
            const t = e.target as HTMLElement | null;
            if (activeNodeDrag() && !t?.closest(".cm-embed-slot")) {
              const ids = readDraggedNodeIds(e);
              if (ids.length > 0 && props.onDropNodesIntoEditor) {
                e.preventDefault();
                e.stopPropagation();
                clearNodeDrag();
                const pos =
                  view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.doc.length;
                void props.onDropNodesIntoEditor(ids).then((createdBlockIds) => {
                  if (!cmView || createdBlockIds.length === 0) return;
                  let insertPos = Math.min(pos, cmView.state.doc.length);
                  for (const blkId of createdBlockIds) {
                    insertEmbedMarkerAt(blkId, { from: insertPos, to: insertPos });
                    insertPos = cmView.state.selection.main.head;
                  }
                });
                return true;
              }
            }
            if (!props.onUploadFile) return false;
            const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
            if (files.length === 0) return false;
            e.preventDefault();
            e.stopPropagation();
            const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
            const range = pos !== null ? { from: pos, to: pos } : undefined;
            void uploadAndInsertFiles(files, view, range);
            return true;
          },
        }),
      ],
    });

    if (props.vimMode) ensureVimExCommands();
    cmView = new EditorView({ state, parent: hostEl });
    syncEmbedMounts();
    if (props.vimMode) {
      setVimStatus("NORMAL");
      emitVimStatus("NORMAL");
      attachVimModeListener(cmView);
    }
  }

  function destroyCodeMirror() {
    flushSave();
    setEmbedMounts([]);
    if (cmView) {
      cmView.destroy();
      cmView = undefined;
    }
  }

  onSettled(() => {
    if (props.mode !== "preview") {
      mountCodeMirror();
    }
    const onFocusEdge = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ edge?: "start" | "end"; vimInsert?: "i" | "a" | "o" }>
      ).detail;
      const edge = detail?.edge ?? "start";
      const vimInsert = detail?.vimInsert;
      if (!cmView) return;
      if (vimInsert === "o") {
        const doc = cmView.state.doc;
        if (doc.length > 0) {
          const end = doc.length;
          cmView.dispatch({
            changes: { from: end, to: end, insert: "\n" },
            selection: { anchor: end + 1 },
            scrollIntoView: true,
          });
          cmView.focus();
        } else {
          cmView.dispatch({ selection: { anchor: 0 }, scrollIntoView: true });
          cmView.focus();
        }
      } else if (edge === "end") {
        focusAtBottomOfEditor();
      } else {
        cmView.dispatch({ selection: { anchor: 0 }, scrollIntoView: true });
        cmView.focus();
      }
      if (vimInsert && props.vimMode) {
        const cm = getCM(cmView);
        if (cm && cm.state.vim && !cm.state.vim.insertMode) {
          try {
            const key = vimInsert === "a" && cmView.state.doc.length > 0 ? "A" : "i";
            Vim.handleKey(cm as Parameters<typeof Vim.handleKey>[0], key, "user");
            emitVimStatus();
          } catch {
            // ignore if Vim state is not ready
          }
        }
      }
    };
    const onInsertEmbed = (ev: Event) => {
      const detail = (ev as CustomEvent<{ blockId?: number }>).detail;
      if (detail?.blockId && cmView) {
        const isFocused = cmView.hasFocus;
        const pos = isFocused ? cmView.state.selection.main.head : cmView.state.doc.length;
        insertEmbedMarkerAt(detail.blockId, { from: pos, to: pos });
      }
    };
    let pendingVimG = 0;
    const findWikilinkAtPos = (doc: EditorState["doc"], pos: number): string | null => {
      const line = doc.lineAt(pos);
      const offset = pos - line.from;
      const re = /\[\[([^\]|\n]+)(?:\|[^\]\n]+)?\]\]/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(line.text)) !== null) {
        if (offset >= m.index && offset <= m.index + m[0].length) {
          return m[1].trim();
        }
      }
      return null;
    };
    const onCaptureKeyDown = (e: KeyboardEvent) => {
      if (!cmView || props.mode === "preview" || !cmView.hasFocus) return;
      if (e.altKey) return;
      if (wikiSuggest() || slashSuggest()) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest(".cm-embed-slot, .cm-vim-panel")) return;

      const mod = e.metaKey || e.ctrlKey;
      const isVimNormal = Boolean(props.vimMode && vimStatus() === "NORMAL");

      // In clean Vim Normal mode (empty selection, no pending operator/count), Escape blurs the editor
      // so Page / Container / Peek Card Escape shortcuts work seamlessly (Insert/Visual still handled by Vim).
      if (
        isVimNormal &&
        !mod &&
        !e.shiftKey &&
        e.key === "Escape" &&
        cmView.state.selection.main.empty
      ) {
        const vimState = getCM(cmView)?.state?.vim as
          | { inputState?: { operator?: unknown; motion?: unknown; prefixRepeat?: unknown[] } }
          | undefined;
        const inp = vimState?.inputState;
        const hasPendingCmd = Boolean(
          inp?.operator || inp?.motion || (Array.isArray(inp?.prefixRepeat) && inp.prefixRepeat.length > 0),
        );
        if (!hasPendingCmd) {
          if (selectionBar()) {
            setSelectionBar(null);
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          cmView.contentDOM.blur();
          props.onBlur?.();
          return;
        }
      }

      // Vim Normal mode: `gd`, `gf`, or `Enter` (or `Ctrl/⌘+Enter`) on a [[wikilink]] opens it!
      if (isVimNormal && props.onOpenWikilink) {
        if (!mod && e.key === "g") {
          pendingVimG = Date.now();
          return;
        }
        const isGotoCombo =
          !mod && (e.key === "d" || e.key === "f") && Date.now() - pendingVimG < 600;
        const isEnterLink = e.key === "Enter";
        if (isGotoCombo || isEnterLink) {
          pendingVimG = 0;
          const target = findWikilinkAtPos(cmView.state.doc, cmView.state.selection.main.head);
          if (target) {
            e.preventDefault();
            e.stopPropagation();
            const ref = parseWikilinkRef(target);
            if (!ref.page && ref.heading) {
              jumpToHeading(ref.heading);
            } else {
              props.onOpenWikilink(target, mod);
            }
            return;
          }
        } else {
          pendingVimG = 0;
        }
      }

      if (mod) return;
      const wantDown = e.key === "ArrowDown" || (isVimNormal && e.key === "j");
      const wantUp = e.key === "ArrowUp" || (isVimNormal && e.key === "k");
      if (!wantDown && !wantUp) return;

      const sel = cmView.state.selection.main;
      if (!sel.empty) return;
      const doc = cmView.state.doc;
      const curLine = doc.lineAt(sel.head);

      // Exit up from the top visual line of line 1 into page Properties & Title (works with both `k` and `↑`)
      if (wantUp && curLine.number === 1 && props.onExitUp) {
        const upPos = cmView.moveVertically(sel, false);
        if (upPos.head === sel.head || upPos.head === curLine.from) {
          e.preventDefault();
          e.stopPropagation();
          cmView.contentDOM.blur();
          props.onExitUp();
          return;
        }
      }

      if (props.mode !== "live") return;
      const validIds = props.embedBlockIds ?? [];
      if (validIds.length === 0) {
        if (wantDown && curLine.number === doc.lines && props.onExitDown) {
          const downPos = cmView.moveVertically(sel, true);
          if (downPos.head === sel.head || downPos.head === curLine.to) {
            e.preventDefault();
            e.stopPropagation();
            cmView.contentDOM.blur();
            props.onExitDown();
            return;
          }
        }
        return;
      }

      const matchEmbedId = (ln: number): number | null => {
        if (ln < 1 || ln > doc.lines) return null;
        const m = doc.line(ln).text.trim().match(EMBED_MARKER_RE);
        if (!m) return null;
        const id = Number(m[1]);
        return validIds.includes(id) ? id : null;
      };

      const curId = matchEmbedId(curLine.number);
      if (curId !== null) {
        e.preventDefault();
        e.stopPropagation();
        enterEmbedSlot(curId, wantDown ? "start" : "end");
        return;
      }

      if (wantDown) {
        const nextId = matchEmbedId(curLine.number + 1);
        if (nextId !== null) {
          e.preventDefault();
          e.stopPropagation();
          enterEmbedSlot(nextId, "start");
          return;
        }
        if (curLine.number === doc.lines && props.onExitDown) {
          const downPos = cmView.moveVertically(sel, true);
          if (downPos.head === sel.head || downPos.head === curLine.to) {
            e.preventDefault();
            e.stopPropagation();
            cmView.contentDOM.blur();
            props.onExitDown();
            return;
          }
        }
      } else if (wantUp) {
        const prevId = matchEmbedId(curLine.number - 1);
        if (prevId !== null) {
          e.preventDefault();
          e.stopPropagation();
          enterEmbedSlot(prevId, "end");
          return;
        }
      }
    };
    const onDocPointerDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t?.closest(".cm-embed-slot")) {
        intentionalEmbedExit = true;
        activeEmbedFocusTarget = null;
      }
    };
    const host = hostEl;
    const wrap = wrapEl;
    window.addEventListener("pointerdown", onDocPointerDown, { capture: true });
    wrap?.addEventListener("keydown", onCaptureKeyDown, { capture: true });
    host?.addEventListener("trackr:editor-focus-edge", onFocusEdge);
    host?.addEventListener("trackr:editor-insert-embed", onInsertEmbed);
    return () => {
      window.removeEventListener("pointerdown", onDocPointerDown, { capture: true });
      wrap?.removeEventListener("keydown", onCaptureKeyDown, { capture: true });
      host?.removeEventListener("trackr:editor-focus-edge", onFocusEdge);
      host?.removeEventListener("trackr:editor-insert-embed", onInsertEmbed);
      destroyCodeMirror();
    };
  });

  onCleanup(() => {
    if (saveTimer !== undefined) window.clearTimeout(saveTimer);
  });

  // React to mode transitions (live <-> source <-> preview) and embedded block list changes
  let lastEditorMode: ObsidianMode = props.mode;
  let lastEmbedIdsKey = (props.embedBlockIds ?? []).join(",");
  createEffect(
    () => ({ mode: props.mode, ids: props.embedBlockIds ?? [] }),
    ({ mode, ids }) => {
      const idsKey = ids.join(",");
      if (mode === lastEditorMode && idsKey === lastEmbedIdsKey) return;
      lastEditorMode = mode;
      lastEmbedIdsKey = idsKey;
      if (mode === "preview") {
        setWikiSuggest(null);
        destroyCodeMirror();
      } else {
        const embedExt =
          mode === "live" && ids.length > 0
            ? makeEmbedBlockExtension(ids, getOrCreateEmbedHost)
            : [];
        if (!cmView) {
          queueMicrotask(() => {
            mountCodeMirror();
            cmView?.dispatch({
              effects: [
                liveCompartment.reconfigure(mode === "live" ? liveExtension : []),
                embedCompartment.reconfigure(embedExt),
              ],
            });
            syncEmbedMounts();
            cmView?.focus();
          });
        } else {
          cmView.dispatch({
            effects: [
              liveCompartment.reconfigure(mode === "live" ? liveExtension : []),
              embedCompartment.reconfigure(embedExt),
            ],
          });
          syncEmbedMounts();
        }
      }
    },
    { defer: true },
  );

  // Sync external value changes (e.g., switching to a different page)
  createEffect(
    () => props.value,
    (nextVal) => {
      if (!cmView) {
        lastEmittedValue = nextVal;
        return;
      }
      const cur = cmView.state.doc.toString();
      if (nextVal !== cur && nextVal !== lastEmittedValue) {
        // Never clobber an active editor's open newline / trailing whitespace with a trimmed save echo
        if (cmView.hasFocus && nextVal.trim() === cur.trim()) {
          lastEmittedValue = nextVal;
          return;
        }
        lastEmittedValue = nextVal;
        dirty = false;
        cmView.dispatch({
          changes: { from: 0, to: cur.length, insert: nextVal },
        });
      }
    },
    { defer: true },
  );

  // Reset Vim back to NORMAL mode ONLY when the user actually switches to a different node ID
  let lastVimNodeId: number | null = props.currentNode?.id ?? null;
  createEffect(
    () => props.currentNode?.id ?? null,
    (nextId) => {
      if (nextId === lastVimNodeId) return;
      lastVimNodeId = nextId;
      if (!cmView || !props.vimMode) return;
      const cm = getCM(cmView);
      if (cm && cm.state.vim) {
        try {
          Vim.exitInsertMode(cm as Parameters<typeof Vim.exitInsertMode>[0]);
        } catch {
          // ignore if already in normal mode
        }
      }
      setVimStatus("NORMAL");
      emitVimStatus("NORMAL");
    },
    { defer: true },
  );

  // React to Vim mode toggle dynamically (only when the boolean actually flips)
  let lastVimEnabled = Boolean(props.vimMode);
  createEffect(
    () => Boolean(props.vimMode),
    (nextEnabled) => {
      if (nextEnabled === lastVimEnabled) return;
      lastVimEnabled = nextEnabled;
      syncVimExtension();
    },
    { defer: true },
  );

  // Scroll to heading when navigated via [[Page#Heading]]
  createEffect(
    () => props.scrollToHeading,
    (target) => {
      if (!target) return;
      window.setTimeout(() => jumpToHeading(target), 60);
    },
  );

  function toggleTaskCheckboxInPreview(lineIdx: number) {
    const lines = props.value.split(/\r?\n/);
    if (lineIdx < 0 || lineIdx >= lines.length) return;
    lines[lineIdx] = lines[lineIdx].replace(/\[([ xX])\]/, (_, c: string) =>
      c.toLowerCase() === "x" ? "[ ]" : "[x]",
    );
    const next = lines.join("\n");
    lastEmittedValue = next;
    props.onChange(next);
    props.onSave(next);
  }

  function toggleCalloutFoldInPreview(lineIdx: number) {
    const lines = props.value.split(/\r?\n/);
    if (lineIdx < 0 || lineIdx >= lines.length) return;
    const nextLine = toggleCalloutFoldLine(lines[lineIdx]);
    if (!nextLine) return;
    lines[lineIdx] = nextLine;
    const next = lines.join("\n");
    lastEmittedValue = next;
    props.onChange(next);
    props.onSave(next);
  }

  function renderPreview() {
    const blocks = () => parseMarkdownBlocks(props.value);
    const fnDefs = () => extractFootnoteDefs(props.value);
    return (
      <div
        class={props.expanded ? "md-preview expanded" : "md-preview"}
        onDblClick={() => props.onModeChange("live")}
        title="Double-click or press ⌘E to edit in Live Preview"
      >
        <Show
          when={blocks().length > 0}
          fallback={
            <div
              class="muted"
              style="padding: 6px 0; cursor: text"
              onClick={() => props.onModeChange("live")}
            >
              Empty document — click to start writing in Live Preview...
            </div>
          }
        >
          <For each={blocks()}>
            {(blk) => {
              if (blk.kind === "heading") {
                return (
                  <div class={`md-h md-h${blk.level}`} data-heading-slug={blk.slug}>
                    <InlineRich
                      text={blk.text}
                      allNodes={props.allNodes}
                      blobBaseUrl={props.blobBaseUrl}
                      footnoteDefs={fnDefs()}
                      onOpenWikilink={props.onOpenWikilink}
                      onJumpToHeading={(h) => jumpToHeading(h)}
                      onClickTag={props.onClickTag}
                      onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
                    />
                  </div>
                );
              }
              if (blk.kind === "task") {
                return (
                  <label
                    class={blk.indent > 0 ? "md-task md-list-nested" : "md-task"}
                    style={blk.indent > 0 ? { "--md-indent": String(blk.indent) } : undefined}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={blk.checked}
                      onChange={() => toggleTaskCheckboxInPreview(blk.lineIdx)}
                    />
                    <span class={blk.checked ? "md-task-done" : ""}>
                      <InlineRich
                        text={blk.text}
                        allNodes={props.allNodes}
                        blobBaseUrl={props.blobBaseUrl}
                        footnoteDefs={fnDefs()}
                        onOpenWikilink={props.onOpenWikilink}
                        onJumpToHeading={(h) => jumpToHeading(h)}
                        onClickTag={props.onClickTag}
                        onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
                      />
                    </span>
                  </label>
                );
              }
              if (blk.kind === "bullet") {
                return (
                  <div
                    class={blk.indent > 0 ? "md-bullet md-list-nested" : "md-bullet"}
                    style={blk.indent > 0 ? { "--md-indent": String(blk.indent) } : undefined}
                  >
                    <span class="md-dot">•</span>
                    <span>
                      <InlineRich
                        text={blk.text}
                        allNodes={props.allNodes}
                        blobBaseUrl={props.blobBaseUrl}
                        footnoteDefs={fnDefs()}
                        onOpenWikilink={props.onOpenWikilink}
                        onJumpToHeading={(h) => jumpToHeading(h)}
                        onClickTag={props.onClickTag}
                        onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
                      />
                    </span>
                  </div>
                );
              }
              if (blk.kind === "ordered") {
                return (
                  <div
                    class={blk.indent > 0 ? "md-ordered md-list-nested" : "md-ordered"}
                    style={blk.indent > 0 ? { "--md-indent": String(blk.indent) } : undefined}
                  >
                    <span class="md-ol-num">{blk.num}.</span>
                    <span>
                      <InlineRich
                        text={blk.text}
                        allNodes={props.allNodes}
                        blobBaseUrl={props.blobBaseUrl}
                        footnoteDefs={fnDefs()}
                        onOpenWikilink={props.onOpenWikilink}
                        onJumpToHeading={(h) => jumpToHeading(h)}
                        onClickTag={props.onClickTag}
                        onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
                      />
                    </span>
                  </div>
                );
              }
              if (blk.kind === "callout") {
                const isFolded = () => blk.fold === "closed";
                return (
                  <div class={`md-callout callout-${blk.tone}`}>
                    <div
                      class={blk.lines.length > 0 ? "md-callout-title clickable" : "md-callout-title"}
                      onClick={(e) => {
                        if (blk.lines.length === 0) return;
                        e.stopPropagation();
                        toggleCalloutFoldInPreview(blk.lineIdx);
                      }}
                      title={
                        blk.lines.length > 0
                          ? isFolded()
                            ? "Click to expand callout"
                            : "Click to collapse callout"
                          : undefined
                      }
                    >
                      <Show when={blk.lines.length > 0}>
                        <span class="md-callout-fold-chevron">
                          {isFolded() ? "▸" : "▾"}
                        </span>
                      </Show>
                      <span class="md-callout-icon">{blk.icon}</span>
                      <span>{blk.title}</span>
                    </div>
                    <Show when={blk.lines.length > 0 && !isFolded()}>
                      <div class="md-callout-body">
                        <For each={blk.lines}>
                          {(ln) => (
                            <div class="md-callout-line">
                              <InlineRich
                                text={ln}
                                allNodes={props.allNodes}
                                blobBaseUrl={props.blobBaseUrl}
                                footnoteDefs={fnDefs()}
                                onOpenWikilink={props.onOpenWikilink}
                                onJumpToHeading={(h) => jumpToHeading(h)}
                                onClickTag={props.onClickTag}
                                onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
                              />
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                );
              }
              if (blk.kind === "math") {
                return (
                  <div class="md-math-block">
                    <div class="md-math-block-inner" innerHTML={renderMathHtml(blk.expr)} />
                  </div>
                );
              }
              if (blk.kind === "transclusion") {
                const resolved = resolveTransclusionData(
                  blk.target,
                  blk.alias,
                  props.allNodes ?? [],
                );
                return (
                  <div
                    class={
                      resolved.exists ? "md-transclusion-card" : "md-transclusion-card missing"
                    }
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div class="md-transclusion-head">
                      <button
                        type="button"
                        class="md-transclusion-title"
                        onClick={(e) =>
                          props.onOpenWikilink?.(blk.target, e.ctrlKey || e.metaKey)
                        }
                      >
                        ¶ {resolved.resolvedTitle}
                      </button>
                      <button
                        type="button"
                        class="ghost-tool"
                        title={`Open "${blk.target}"`}
                        onClick={(e) =>
                          props.onOpenWikilink?.(blk.target, e.ctrlKey || e.metaKey)
                        }
                      >
                        ↗
                      </button>
                    </div>
                    <div class="md-transclusion-body">
                      <Show
                        when={resolved.exists}
                        fallback={
                          <div class="muted">
                            Note "{blk.target}" not found — click title to create.
                          </div>
                        }
                      >
                        <Show
                          when={resolved.excerptLines.length > 0}
                          fallback={<div class="muted">(Empty note)</div>}
                        >
                          <For each={resolved.excerptLines}>
                            {(ln) => (
                              <div class="md-transclusion-line">
                                <InlineRich
                                  text={ln}
                                  allNodes={props.allNodes}
                                  blobBaseUrl={props.blobBaseUrl}
                                  onOpenWikilink={props.onOpenWikilink}
                                  onJumpToHeading={(h) => jumpToHeading(h)}
                                  onClickTag={props.onClickTag}
                                  onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
                                />
                              </div>
                            )}
                          </For>
                        </Show>
                      </Show>
                    </div>
                  </div>
                );
              }
              if (blk.kind === "table") {
                return (
                  <div class="md-table-wrap">
                    <table class="md-table">
                      <thead>
                        <tr>
                          <For each={blk.headers}>
                            {(h, colIdx) => (
                              <th style={{ "text-align": blk.alignments[colIdx()] ?? "left" }}>
                                <InlineRich
                                  text={h}
                                  allNodes={props.allNodes}
                                  blobBaseUrl={props.blobBaseUrl}
                                  footnoteDefs={fnDefs()}
                                  onOpenWikilink={props.onOpenWikilink}
                                  onJumpToHeading={(hd) => jumpToHeading(hd)}
                                  onClickTag={props.onClickTag}
                                  onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
                                />
                              </th>
                            )}
                          </For>
                        </tr>
                      </thead>
                      <Show when={blk.rows.length > 0}>
                        <tbody>
                          <For each={blk.rows}>
                            {(row) => (
                              <tr>
                                <For each={row}>
                                  {(cell, colIdx) => (
                                    <td
                                      style={{ "text-align": blk.alignments[colIdx()] ?? "left" }}
                                    >
                                      <InlineRich
                                        text={cell}
                                        allNodes={props.allNodes}
                                        blobBaseUrl={props.blobBaseUrl}
                                        footnoteDefs={fnDefs()}
                                        onOpenWikilink={props.onOpenWikilink}
                                        onJumpToHeading={(hd) => jumpToHeading(hd)}
                                        onClickTag={props.onClickTag}
                                        onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
                                      />
                                    </td>
                                  )}
                                </For>
                              </tr>
                            )}
                          </For>
                        </tbody>
                      </Show>
                    </table>
                  </div>
                );
              }
              if (blk.kind === "quote") {
                return (
                  <blockquote class="md-quote">
                    <InlineRich
                      text={blk.text}
                      allNodes={props.allNodes}
                      blobBaseUrl={props.blobBaseUrl}
                      footnoteDefs={fnDefs()}
                      onOpenWikilink={props.onOpenWikilink}
                      onJumpToHeading={(h) => jumpToHeading(h)}
                      onClickTag={props.onClickTag}
                      onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
                    />
                  </blockquote>
                );
              }
              if (blk.kind === "code") {
                return <CodeBlockPreview lang={blk.lang} code={blk.code} />;
              }
              if (blk.kind === "footnotes") {
                return (
                  <section class="md-footnotes" onClick={(e) => e.stopPropagation()}>
                    <div class="md-footnotes-head">Footnotes</div>
                    <For each={blk.defs}>
                      {(def) => (
                        <div class="md-footnote-item" id={`md-fn-${def.id}`}>
                          <span class="md-footnote-id">[{def.id}]</span>
                          <span>
                            <InlineRich
                              text={def.text}
                              allNodes={props.allNodes}
                              blobBaseUrl={props.blobBaseUrl}
                              onOpenWikilink={props.onOpenWikilink}
                              onJumpToHeading={(h) => jumpToHeading(h)}
                              onClickTag={props.onClickTag}
                              onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
                            />
                          </span>
                        </div>
                      )}
                    </For>
                  </section>
                );
              }
              if (blk.kind === "embed") {
                return (
                  <Show when={props.renderEmbed}>
                    <div class="cm-embed-slot preview-embed-slot">
                      {props.renderEmbed!(blk.blockId, {
                        exitUp: () => {},
                        exitDown: () => {},
                      })}
                    </div>
                  </Show>
                );
              }
              if (blk.kind === "hr") {
                return <hr class="md-hr" />;
              }
              return (
                <p class="md-p">
                  <InlineRich
                    text={blk.text}
                    allNodes={props.allNodes}
                    blobBaseUrl={props.blobBaseUrl}
                    footnoteDefs={fnDefs()}
                    onOpenWikilink={props.onOpenWikilink}
                    onJumpToHeading={(h) => jumpToHeading(h)}
                    onClickTag={props.onClickTag}
                    onOpenLightbox={(src, alt) => setLightbox({ src, alt })}
                  />
                </p>
              );
            }}
          </For>
        </Show>
      </div>
    );
  }

  return (
    <div
      ref={(el) => {
        wrapEl = el;
      }}
      class={dropActive() ? "obsidian-wrap editor-drop-active" : "obsidian-wrap"}
      onMouseOver={handleWrapMouseOver}
      onMouseOut={handleWrapMouseOut}
    >
      {/* Collapsible Document Outline / Table of Contents (auto-appears when doc has 2+ headings) */}
      <Show when={!props.compact && docHeadings().length >= 2}>
        <div class="md-outline-bar">
          <button
            type="button"
            class={outlineOpen() ? "md-outline-toggle active" : "md-outline-toggle"}
            onClick={() => setOutlineOpen(!outlineOpen())}
          >
            <span>{outlineOpen() ? "▾" : "▸"}</span>
            <span>Outline</span>
            <span class="muted">({docHeadings().length})</span>
          </button>
          <Show when={outlineOpen()}>
            <div class="md-outline-list">
              <For each={docHeadings()}>
                {(h) => (
                  <button
                    type="button"
                    class={`md-outline-item md-outline-h${h.level}`}
                    onClick={() => jumpToHeading(h.text, h.lineIdx)}
                  >
                    {h.text}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
      <input
        ref={(el) => {
          fileInputEl = el;
        }}
        type="file"
        multiple
        accept={fileInputAccept()}
        style="display: none"
        onChange={(e) => {
          const files = e.currentTarget.files ? Array.from(e.currentTarget.files) : [];
          const range = pendingUploadRange ?? undefined;
          pendingUploadRange = null;
          if (files.length > 0 && cmView) {
            void uploadAndInsertFiles(files, cmView, range);
          }
        }}
      />
      <Show when={uploadingCount() > 0}>
        <div class="editor-upload-pill">
          Uploading {uploadingCount()} {uploadingCount() === 1 ? "file" : "files"}…
        </div>
      </Show>

      {/* In-Page Find & Replace Bar (Ctrl+F / Ctrl+H) */}
      <Show when={findOpen()}>
        <div
          class="editor-find-bar"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              closeFindBar(true);
            }
          }}
        >
          <div class="editor-find-row">
            <button
              type="button"
              class="editor-find-toggle"
              title={replaceOpen() ? "Hide Replace" : "Show Replace (Ctrl+H)"}
              onClick={() => setReplaceOpen(!replaceOpen())}
            >
              {replaceOpen() ? "▾" : "▸"}
            </button>
            <input
              ref={(el) => {
                findInputEl = el;
              }}
              class="editor-find-input"
              type="text"
              placeholder="Find in page…"
              value={findQuery()}
              onInput={(e) => {
                setFindQuery(e.currentTarget.value);
                setFindIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  stepFindMatch(e.shiftKey ? -1 : 1);
                }
              }}
            />
            <span class="editor-find-count">
              {findQuery()
                ? findMatches().length > 0
                  ? `${((findIdx() % findMatches().length) + findMatches().length) % findMatches().length + 1} / ${findMatches().length}`
                  : "0 / 0"
                : ""}
            </span>
            <button
              type="button"
              class={findCaseSensitive() ? "editor-find-btn active" : "editor-find-btn"}
              title="Match case"
              onClick={() => {
                setFindCaseSensitive(!findCaseSensitive());
                setFindIdx(0);
              }}
            >
              Aa
            </button>
            <button
              type="button"
              class="editor-find-btn"
              title="Previous match (Shift+Enter)"
              disabled={findMatches().length === 0}
              onClick={() => stepFindMatch(-1)}
            >
              ↑
            </button>
            <button
              type="button"
              class="editor-find-btn"
              title="Next match (Enter)"
              disabled={findMatches().length === 0}
              onClick={() => stepFindMatch(1)}
            >
              ↓
            </button>
            <button
              type="button"
              class="editor-find-btn"
              title="Close Find (Esc)"
              onClick={() => closeFindBar(true)}
            >
              ×
            </button>
          </div>
          <Show when={replaceOpen()}>
            <div class="editor-find-row">
              <span style="width: 20px; flex-shrink: 0" />
              <input
                ref={(el) => {
                  replaceInputEl = el;
                }}
                class="editor-find-input"
                type="text"
                placeholder="Replace with…"
                value={replaceQuery()}
                onInput={(e) => setReplaceQuery(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (e.metaKey || e.ctrlKey || e.altKey) replaceAllMatches();
                    else replaceCurrentMatch();
                  }
                }}
              />
              <button
                type="button"
                class="editor-find-btn text-btn"
                title="Replace current match (Enter)"
                disabled={findMatches().length === 0}
                onClick={replaceCurrentMatch}
              >
                Replace
              </button>
              <button
                type="button"
                class="editor-find-btn text-btn"
                title="Replace all matches"
                disabled={findMatches().length === 0}
                onClick={replaceAllMatches}
              >
                All
              </button>
            </div>
          </Show>
        </div>
      </Show>

      <Show when={props.mode === "preview"}>{renderPreview()}</Show>

      <Show when={props.mode !== "preview"}>
        <div
          class={[
            "obsidian-cm-host",
            props.mode === "live" ? "mode-live" : "mode-source",
            props.expanded ? "expanded" : "",
            props.compact ? "compact" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          ref={(el) => {
            hostEl = el;
          }}
          onClick={(e) => {
            // Clicking empty space below the last line or embed focuses at the end of the doc
            if (window.getSelection()?.toString()) return;
            if (!cmView || !cmView.state.selection.main.empty) return;
            const t = e.target as HTMLElement | null;
            if (t?.closest(".cm-embed-slot")) return;
            const lastChild = cmView.contentDOM.lastElementChild;
            const clickedBelowContent =
              !lastChild || e.clientY >= lastChild.getBoundingClientRect().bottom - 2;
            if (
              e.target === hostEl ||
              e.target === cmView.scrollDOM ||
              e.target === cmView.dom ||
              (e.target === cmView.contentDOM && clickedBelowContent)
            ) {
              focusAtBottomOfEditor();
            }
          }}
        />
        <Show when={!props.compact}>
          <div
            class="obsidian-tail-pad"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              focusAtBottomOfEditor();
            }}
            onDragOver={(e) => {
              if (activeNodeDrag() && props.onDropNodesIntoEditor) {
                e.preventDefault();
                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                setDropActive(true);
              }
            }}
            onDragLeave={() => setDropActive(false)}
            onDrop={(e) => {
              setDropActive(false);
              const ids = readDraggedNodeIds(e);
              if (ids.length > 0 && props.onDropNodesIntoEditor) {
                e.preventDefault();
                e.stopPropagation();
                clearNodeDrag();
                void props.onDropNodesIntoEditor(ids).then((createdBlockIds) => {
                  if (!cmView || createdBlockIds.length === 0) return;
                  for (const blkId of createdBlockIds) {
                    const endPos = cmView.state.doc.length;
                    insertEmbedMarkerAt(blkId, { from: endPos, to: endPos });
                  }
                });
              }
            }}
          >
            <Show
              when={
                (props.embedBlockIds?.length ?? 0) > 0 &&
                (() => {
                  const trimmed = props.value.trimEnd();
                  const lastLine = trimmed.split("\n").pop()?.trim() ?? "";
                  return EMBED_MARKER_RE.test(lastLine);
                })()
              }
            >
              <span class="obsidian-tail-hint">Click here to continue writing below…</span>
            </Show>
          </div>
        </Show>
        <Show when={props.vimMode && !props.onVimStatusChange}>
          <div
            class={`vim-bottom-bar inline-vim-bar mode-${vimStatus().toLowerCase()}`}
            title="Vim mode active · :w to save · Esc for Normal mode"
          >
            <div class="vim-bottom-left">
              <span class="vim-bottom-badge">{vimStatus()}</span>
            </div>
          </div>
        </Show>
        <Show when={props.mode === "live" && props.renderEmbed}>
          <For each={embedMounts()}>
            {(m) => (
              <Portal mount={m.el}>
                {props.renderEmbed!(m.blockId, {
                  exitUp: () => focusAroundEmbed(m.blockId, "above"),
                  exitDown: () => focusAroundEmbed(m.blockId, "below"),
                })}
              </Portal>
            )}
          </For>
        </Show>
      </Show>

      {/* Floating Selection Formatting Toolbar */}
      <Show when={selectionBar()}>
        {(bar) => (
          <div
            class="editor-selection-bar"
            style={{
              position: "fixed",
              left: `${bar().left}px`,
              top: `${bar().top}px`,
              "z-index": "96",
            }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button
              type="button"
              class="sel-bar-btn"
              title="Bold (⌘B)"
              onClick={() => cmView && toggleWrapSelection(cmView, "**")}
            >
              <strong>B</strong>
            </button>
            <button
              type="button"
              class="sel-bar-btn"
              title="Italic (⌘I)"
              onClick={() => cmView && toggleWrapSelection(cmView, "*")}
            >
              <em>I</em>
            </button>
            <button
              type="button"
              class="sel-bar-btn"
              title="Strikethrough (⌘⇧X)"
              onClick={() => cmView && toggleWrapSelection(cmView, "~~")}
            >
              <span style="text-decoration: line-through">S</span>
            </button>
            <button
              type="button"
              class="sel-bar-btn"
              title="Inline code (⌘`)"
              onClick={() => cmView && toggleWrapSelection(cmView, "`")}
            >
              {"</>"}
            </button>
            <button
              type="button"
              class="sel-bar-btn"
              title="Highlight (⌘⇧H)"
              onClick={() => cmView && toggleWrapSelection(cmView, "==")}
            >
              ≡
            </button>
            <span class="sel-bar-sep" />
            <button
              type="button"
              class="sel-bar-btn"
              title="Heading 1"
              onClick={() => cmView && toggleLinePrefix(cmView, "# ")}
            >
              H1
            </button>
            <button
              type="button"
              class="sel-bar-btn"
              title="Heading 2"
              onClick={() => cmView && toggleLinePrefix(cmView, "## ")}
            >
              H2
            </button>
            <button
              type="button"
              class="sel-bar-btn"
              title="Quote"
              onClick={() => cmView && toggleLinePrefix(cmView, "> ")}
            >
              ❝
            </button>
            <span class="sel-bar-sep" />
            <button
              type="button"
              class="sel-bar-btn"
              title="Link (⌘K)"
              onClick={() => cmView && wrapAsLink(cmView)}
            >
              ↗
            </button>
          </div>
        )}
      </Show>

      {/* Caret-Anchored Floating [[Wikilink]] Autocomplete Menu (+ Create on-the-fly!) */}
      <Show
        when={
          wikiSuggest() &&
          (wikiMatches().length > 0 || wikiSuggest()!.query.trim().length > 0)
        }
      >
        {(() => {
          const qText = () => wikiSuggest()!.query.trim();
          const hasExact = () =>
            wikiMatches().some((n) => n.title.toLowerCase() === qText().toLowerCase());
          return (
            <div
              class="wikilink-suggest floating"
              style={{
                position: "fixed",
                left: `${Math.max(12, wikiSuggest()!.left)}px`,
                ...(wikiSuggest()!.bottom !== undefined
                  ? { top: "auto", bottom: `${Math.max(12, wikiSuggest()!.bottom!)}px` }
                  : { top: `${Math.max(12, wikiSuggest()!.top)}px`, bottom: "auto" }),
                "z-index": "95",
              }}
            >
              <div class="popover-label">Link to page · ↵</div>
              <For each={wikiMatches()}>
                {(n, idx) => (
                  <button
                    type="button"
                    class={wikiIdx() === idx() ? "popover-item active" : "popover-item"}
                    onMouseEnter={() => setWikiIdx(idx())}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertWikilink(n);
                    }}
                  >
                    <span class="base-view-icon">
                      {n.kind === "container" ? "▣" : n.kind === "doc" ? "¶" : "•"}
                    </span>
                    <span class="popover-item-label">{n.title}</span>
                    <span class="popover-item-meta">{n.models[0] ?? n.kind}</span>
                  </button>
                )}
              </For>
              <Show when={qText().length > 0 && !hasExact()}>
                <button
                  type="button"
                  class="popover-item add-view-btn"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertWikilinkTitle(qText());
                  }}
                >
                  <span>+</span>
                  <span class="popover-item-label">Link &amp; create "{qText()}"</span>
                </button>
              </Show>
            </div>
          );
        })()}
      </Show>

      {/* Wikilink Hover Card Preview */}
      <Show when={hoverCard()}>
        {(hc) => {
          const targetNode = () => hc().node;
          const visibleProps = () =>
            Object.entries(targetNode().props)
              .filter(
                ([k, v]) =>
                  !k.startsWith("_") &&
                  k !== "icon" &&
                  k !== "full_width" &&
                  k !== "layout_locked" &&
                  String(v).trim() !== "",
              )
              .slice(0, 4);
          const excerpt = () =>
            targetNode()
              .body_md.replace(/^#+\s*/gm, "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 200);
          return (
            <div
              class="wikilink-hover-card"
              style={{
                position: "fixed",
                left: `${hc().left}px`,
                top: `${hc().top}px`,
                "z-index": "98",
              }}
              onMouseEnter={() => {
                if (hoverHideTimer !== undefined) {
                  window.clearTimeout(hoverHideTimer);
                  hoverHideTimer = undefined;
                }
              }}
              onMouseLeave={() => setHoverCard(null)}
              onClick={() => {
                const n = targetNode();
                setHoverCard(null);
                props.onOpenNode?.(n);
              }}
            >
              <div class="wikilink-hover-head">
                <span class="wikilink-hover-title">{targetNode().title}</span>
                <span class="pill">{targetNode().models[0] ?? targetNode().kind}</span>
              </div>
              <Show when={visibleProps().length > 0}>
                <div class="wikilink-hover-props">
                  <For each={visibleProps()}>
                    {([k, v]) => (
                      <span class="wikilink-hover-prop">
                        <span class="muted">{k}:</span> {String(v)}
                      </span>
                    )}
                  </For>
                </div>
              </Show>
              <Show when={excerpt()}>
                <div class="wikilink-hover-excerpt">{excerpt()}</div>
              </Show>
            </div>
          );
        }}
      </Show>

      {/* Caret-Anchored Floating / Slash Command Menu */}
      <Show when={slashSuggest() && slashMatches().length > 0}>
        {(() => {
          const matches = () => slashMatches();
          const showGroups = () => !(slashSuggest()?.query.trim());
          return (
            <div
              ref={(el) => {
                slashMenuEl = el;
              }}
              class="slash-menu floating"
              style={{
                position: "fixed",
                left: `${Math.max(12, slashSuggest()!.left)}px`,
                ...(slashSuggest()!.bottom !== undefined
                  ? { top: "auto", bottom: `${Math.max(12, slashSuggest()!.bottom!)}px` }
                  : { top: `${Math.max(12, slashSuggest()!.top)}px`, bottom: "auto" }),
                "z-index": "95",
              }}
            >
              <div class="slash-menu-head">
                <span>
                  {slashSuggest()!.query
                    ? `/${slashSuggest()!.query}`
                    : "Insert"}
                </span>
                <span class="slash-menu-kbd">↑↓ · ↵ · Esc</span>
              </div>
              <div class="slash-menu-list">
                <For each={matches()}>
                  {(cmd, idx) => {
                    const prevCat = () => (idx() > 0 ? matches()[idx() - 1]?.category : null);
                    const needsHeader = () => showGroups() && prevCat() !== cmd.category;
                    return (
                      <>
                        <Show when={needsHeader()}>
                          <div class="slash-menu-cat">{cmd.category}</div>
                        </Show>
                        <button
                          type="button"
                          class={slashIdx() === idx() ? "slash-item active" : "slash-item"}
                          onMouseEnter={() => setSlashIdx(idx())}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            insertSlashCommand(cmd);
                          }}
                        >
                          <span class="slash-item-icon">{cmd.icon}</span>
                          <span class="slash-item-label">{cmd.label}</span>
                          <span class="slash-item-hint">{cmd.hint}</span>
                        </button>
                      </>
                    );
                  }}
                </For>
              </div>
            </div>
          );
        })()}
      </Show>

      {/* Backlinks Footer (visible in expanded docs when references exist) */}
      <Show when={props.expanded && (props.backlinks?.length ?? 0) > 0}>
        <div class="backlinks-panel">
          <button
            type="button"
            class="backlinks-toggle"
            onClick={() => setBacklinksOpen(!backlinksOpen())}
          >
            <span>{backlinksOpen() ? "▾" : "▸"}</span>
            <span>Backlinks ({props.backlinks!.length})</span>
          </button>
          <Show when={backlinksOpen()}>
            <div class="backlinks-list">
              <For each={props.backlinks!}>
                {(bl) => (
                  <button
                    type="button"
                    class="backlink-chip"
                    title="Click to open · Ctrl/⌘-click for new tab"
                    onClick={(e) => {
                      if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(bl.node);
                      } else {
                        props.onOpenNode?.(bl.node);
                      }
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1 && props.onOpenNodeNewTab) {
                        e.preventDefault();
                        props.onOpenNodeNewTab(bl.node);
                      }
                    }}
                  >
                    <span class="base-view-icon">{bl.via === "relation" ? "⇄" : "↵"}</span>
                    <span>{bl.node.title}</span>
                    <span class="muted" style="font-size: 11px">
                      {bl.detail}
                    </span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>

      {/* Unlinked Mentions Footer (computed lazily when expanded — 0ms cost on open/save) */}
      <Show
        when={
          props.expanded &&
          Boolean(props.currentNode && props.currentNode.title.trim().length >= 3) &&
          (props.allNodes?.length ?? 0) > 1
        }
      >
        <div class="backlinks-panel unlinked-panel">
          <button
            type="button"
            class="backlinks-toggle"
            onClick={() => setUnlinkedOpen(!unlinkedOpen())}
          >
            <span>{unlinkedOpen() ? "▾" : "▸"}</span>
            <span>
              Unlinked Mentions{unlinkedOpen() ? ` (${unlinkedMentions().length})` : ""}
            </span>
          </button>
          <Show when={unlinkedOpen()}>
            <Show
              when={unlinkedMentions().length > 0}
              fallback={
                <div class="muted" style="font-size: 12px; padding: 6px 2px">
                  No unlinked mentions found.
                </div>
              }
            >
            <div class="unlinked-list">
              <For each={unlinkedMentions()}>
                {(um) => (
                  <div class="unlinked-row">
                    <div class="unlinked-row-main">
                      <button
                        type="button"
                        class="unlinked-title-btn"
                        onClick={(e) => {
                          if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                            props.onOpenNodeNewTab(um.node);
                          } else {
                            props.onOpenNode?.(um.node);
                          }
                        }}
                      >
                        {um.node.title}
                      </button>
                      <span class="unlinked-snippet">{um.snippet}</span>
                    </div>
                    <Show when={props.onLinkUnlinkedMention && props.currentNode}>
                      <button
                        type="button"
                        class="ghost-tool"
                        title={`Wrap "${um.matchText}" in [[${props.currentNode!.title}]]`}
                        onClick={() => {
                          const nextBody = linkUnlinkedMentionInBody(
                            um.node.body_md,
                            um,
                            props.currentNode!.title,
                          );
                          if (nextBody !== um.node.body_md) {
                            props.onLinkUnlinkedMention!(um.node, nextBody);
                          }
                        }}
                      >
                        Link
                      </button>
                    </Show>
                  </div>
                )}
              </For>
            </div>
            </Show>
          </Show>
        </div>
      </Show>
      {/* Image Lightbox Modal */}
      <Show when={lightbox()}>
        {(lb) => (
          <div
            class="image-lightbox-backdrop"
            tabindex={-1}
            onClick={() => setLightbox(null)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setLightbox(null);
            }}
          >
            <div class="image-lightbox-card" onClick={(e) => e.stopPropagation()}>
              <div class="image-lightbox-head">
                <span class="image-lightbox-title">{lb().alt || "Image preview"}</span>
                <div class="row-actions" style="gap: 8px">
                  <a
                    class="ghost-btn small"
                    href={lb().src}
                    target="_blank"
                    rel="noreferrer"
                  >
                    ↗ Open
                  </a>
                  <button
                    type="button"
                    class="ghost-btn small"
                    onClick={() => setLightbox(null)}
                    aria-label="Close image preview"
                  >
                    ×
                  </button>
                </div>
              </div>
              <div class="image-lightbox-body">
                <img src={lb().src} alt={lb().alt || "Image"} />
              </div>
            </div>
          </div>
        )}
      </Show>
    </div>
  );
}
