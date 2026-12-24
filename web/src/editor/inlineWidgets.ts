import { EditorView, WidgetType } from "@codemirror/view";
import { resolveBlobUrl, type TrackrNode } from "../api";
import { getNodeTitleSet } from "../api/graph";
import { writeClipboardText } from "../clipboardText";
import {
  followWikilink,
  parseWikilinkRef,
  toggleCalloutFoldLine,
  tokenizeInline,
  type CalloutFold,
  type CalloutTone,
} from "../markdownHelpers";
import { renderMathHtml } from "../mathRender";
import { safeMediaUrl, safeUrl } from "../urlSafety";

/* ============================================================================
 * CodeMirror 6 Widgets for Obsidian-style Live Preview
 * ============================================================================ */

export class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly bracketPos: number,
    readonly onAfterToggle: (nextDoc: string) => void,
  ) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked;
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
      const pos = view.posAtDOM(wrap);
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

export class BulletWidget extends WidgetType {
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

/** Zero-width widget used to hide `# ` / `> ` prefixes while keeping CodeMirror's widget buffer intact on iOS Safari. */
export class HiddenPrefixWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-md-prefix-hidden";
    return span;
  }
  ignoreEvent() {
    return false;
  }
}

export class HrWidget extends WidgetType {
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

export class CodeFenceCapWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly isEnd: boolean,
    readonly hasCodeBody = true,
  ) {
    super();
  }
  eq(other: CodeFenceCapWidget) {
    return (
      other.lang === this.lang &&
      other.isEnd === this.isEnd &&
      other.hasCodeBody === this.hasCodeBody
    );
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = this.isEnd ? "cm-md-fence-cap is-end" : "cm-md-fence-cap";
    if (this.isEnd) return wrap;
    const langEl = document.createElement("span");
    langEl.className = "cm-md-fence-lang";
    langEl.textContent = this.lang;
    wrap.appendChild(langEl);
    if (this.hasCodeBody) {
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
        // Read the fenced code block lazily from the live CM6 doc on click instead of
        // concatenating every code block on every cursor move.
        const pos = view.posAtDOM(wrap);
        const doc = view.state.doc;
        const startLine = doc.lineAt(pos).number;
        const codeLines: string[] = [];
        for (let k = startLine + 1; k <= doc.lines; k++) {
          const t = doc.line(k).text;
          if (/^\s*```/.test(t)) break;
          codeLines.push(t);
        }
        const codeText = codeLines.join("\n");
        if (!codeText) return;
        void writeClipboardText(codeText).then((ok) => {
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

export class WikilinkWidget extends WidgetType {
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
      other.exists === this.exists
    );
  }
  toDOM(view: EditorView) {
    const btn = document.createElement("span");
    btn.className = this.exists ? "cm-md-wikilink" : "cm-md-wikilink missing";
    btn.textContent = this.label;
    btn.dataset.target = this.target;
    btn.title = this.exists
      ? `Click to open "${this.target}" · Ctrl/⌘-click for new tab · Alt-click to edit`
      : `Click to create "${this.target}" · Ctrl/⌘-click for new tab · Alt-click to edit`;
    btn.addEventListener("mousedown", (e) => {
      if (e.altKey) {
        // Alt-click moves cursor inside to edit the raw [[wikilink]]
        e.preventDefault();
        const pos = view.posAtDOM(btn);
        view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + 2) } });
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

export class ExternalLinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly href: string,
    readonly from: number,
  ) {
    super();
  }
  eq(other: ExternalLinkWidget) {
    return other.label === this.label && other.href === this.href;
  }
  toDOM(view: EditorView) {
    const safeHref = safeUrl(this.href, false);
    if (!safeHref) {
      const span = document.createElement("span");
      span.className = "cm-md-link cm-md-link-unsafe";
      span.textContent = this.label;
      span.title = "Blocked unsafe link · Alt-click to edit";
      span.addEventListener("mousedown", (e) => {
        if (e.altKey) {
          e.preventDefault();
          const pos = view.posAtDOM(span);
          view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + 1) } });
          view.focus();
          return;
        }
        e.stopPropagation();
      });
      return span;
    }
    const a = document.createElement("a");
    a.className = "cm-md-link";
    a.href = safeHref;
    a.target = "_blank";
    a.rel = "noreferrer";
    a.textContent = this.label;
    a.title = `${safeHref} · Alt-click to edit`;
    a.addEventListener("mousedown", (e) => {
      if (e.altKey) {
        e.preventDefault();
        const pos = view.posAtDOM(a);
        view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + 1) } });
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

export class ImageWidget extends WidgetType {
  constructor(
    readonly alt: string,
    readonly src: string,
    readonly from: number,
    readonly onOpenLightbox: (src: string, alt: string) => void,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return other.alt === this.alt && other.src === this.src;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-md-image-wrap";
    const safeSrc = safeMediaUrl(this.src, "image");
    if (!safeSrc) {
      const span = document.createElement("span");
      span.textContent = this.alt || "Blocked image";
      wrap.appendChild(span);
      return wrap;
    }
    const img = document.createElement("img");
    img.className = "cm-md-image";
    img.src = safeSrc;
    img.alt = this.alt || "Image";
    img.loading = "lazy";
    img.title = `${this.alt || "Image"} · Click to zoom · Alt-click to edit markdown`;
    img.addEventListener("mousedown", (e) => {
      if (e.altKey) {
        e.preventDefault();
        const pos = view.posAtDOM(wrap);
        view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + 2) } });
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
      this.onOpenLightbox(safeSrc, this.alt);
    });
    wrap.appendChild(img);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

export interface LivePreviewCallbacks {
  getAllNodes: () => TrackrNode[];
  getBlobBaseUrl: () => string | undefined;
  onOpenWikilink: (target: string, inNewTab?: boolean) => void;
  onJumpToHeading: (heading: string) => void;
  onClickTag: (tag: string) => void;
  onOpenLightbox: (src: string, alt: string) => void;
  onDocMutateSave: (nextDoc: string) => void;
  /** Optional unresolved inline comment anchors (selected text quotes) to highlight. */
  getInlineComments?: () => ReadonlyArray<{ id: string; quote: string }>;
  /** Optional callback to edit a transcluded/synced source node inline. */
  onSaveTranscludedNode?: (node: TrackrNode, nextBody: string) => void;
}

export function appendSafeInlineDom(
  parent: HTMLElement,
  text: string,
  opts: Pick<LivePreviewCallbacks, "getAllNodes" | "getBlobBaseUrl" | "onOpenWikilink" | "onJumpToHeading" | "onClickTag">,
) {
  const titleSet = getNodeTitleSet(opts.getAllNodes());
  for (const tok of tokenizeInline(text)) {
    if (tok.kind === "comment") continue;
    if (tok.kind === "color") {
      const el = document.createElement("span");
      el.className = `md-color-${tok.color}`;
      el.textContent = tok.text;
      parent.appendChild(el);
    } else if (tok.kind === "bg") {
      const el = document.createElement("mark");
      el.className = `md-bg-${tok.color}`;
      el.textContent = tok.text;
      parent.appendChild(el);
    } else if (tok.kind === "bolditalic") {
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
      const exists = !ref.page || titleSet.has(ref.page.toLowerCase());
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = exists ? "md-wikilink" : "md-wikilink missing";
      btn.textContent = tok.label;
      btn.dataset.target = tok.target;
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        followWikilink(tok.target, e.ctrlKey || e.metaKey, opts.onOpenWikilink, opts.onJumpToHeading);
      });
      parent.appendChild(btn);
    } else if (tok.kind === "link" || tok.kind === "autolink") {
      const rawHref =
        tok.kind === "link"
          ? resolveBlobUrl(opts.getBlobBaseUrl(), tok.href)
          : tok.href;
      const href = safeUrl(rawHref, false);
      const label = tok.kind === "link" ? tok.label : tok.href.replace(/^https?:\/\//i, "");
      if (!href) {
        const span = document.createElement("span");
        span.className = "md-link-unsafe";
        span.textContent = label;
        parent.appendChild(span);
      } else {
        const a = document.createElement("a");
        a.className = "md-link";
        a.href = href;
        a.target = "_blank";
        a.rel = "noreferrer";
        a.textContent = label;
        a.addEventListener("mousedown", (e) => e.stopPropagation());
        a.addEventListener("click", (e) => e.stopPropagation());
        parent.appendChild(a);
      }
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

export class CalloutHeaderWidget extends WidgetType {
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
      other.hasBody === this.hasBody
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
        const line = view.state.doc.lineAt(view.posAtDOM(wrap));
        const nextLine = toggleCalloutFoldLine(line.text);
        if (!nextLine) return;
        view.dispatch({
          changes: { from: line.from, to: line.to, insert: nextLine },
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

export class MathInlineWidget extends WidgetType {
  constructor(
    readonly expr: string,
    readonly from: number,
  ) {
    super();
  }
  eq(other: MathInlineWidget) {
    return other.expr === this.expr;
  }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.className = "cm-md-math-inline";
    span.innerHTML = renderMathHtml(this.expr);
    span.title = `${this.expr} · Click to edit math`;
    span.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = view.posAtDOM(span);
      view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + 1) } });
      view.focus();
    });
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

export class FootnoteRefWidget extends WidgetType {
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
      other.defLineIdx === this.defLineIdx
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
        const pos = view.posAtDOM(sup);
        view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + 2) } });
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

export class TagWidget extends WidgetType {
  constructor(
    readonly tag: string,
    readonly from: number,
    readonly onClickTag: (tag: string) => void,
  ) {
    super();
  }
  eq(other: TagWidget) {
    return other.tag === this.tag;
  }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.className = "cm-md-tag";
    span.textContent = `#${this.tag}`;
    span.title = `Search #${this.tag} · Alt-click to edit`;
    span.addEventListener("mousedown", (e) => {
      if (e.altKey) {
        e.preventDefault();
        const pos = view.posAtDOM(span);
        view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, pos + 1) } });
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
