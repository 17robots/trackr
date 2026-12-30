import { serializeMarkdownTable, type TableAlign } from "../markdownHelpers";

/**
 * Zero-dependency HTML-to-Markdown & TSV-to-GFM-Table clipboard conversion helpers.
 * Uses the native browser `DOMParser` when available and falls back to a lightweight
 * built-in HTML parser in non-DOM environments (such as unit tests).
 */

interface HtmlNodeLike {
  readonly nodeType: number; // 1 = ELEMENT_NODE, 3 = TEXT_NODE
  readonly nodeName: string;
  readonly nodeValue: string | null;
  readonly childNodes: ArrayLike<HtmlNodeLike>;
  getAttribute?(name: string): string | null;
}

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const SKIP_TAGS = new Set([
  "script",
  "style",
  "head",
  "meta",
  "link",
  "title",
  "noscript",
  "template",
]);

const RAW_TEXT_TAGS = new Set(["script", "style", "title", "textarea"]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
  laquo: "«",
  raquo: "»",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  middot: "·",
};

function decodeHtmlEntities(input: string): string {
  if (!input.includes("&")) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const cp = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    if (body.startsWith("#")) {
      const cp = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

interface FallbackEl extends HtmlNodeLike {
  nodeType: 1;
  nodeName: string;
  nodeValue: null;
  attrs: Map<string, string>;
  childNodes: HtmlNodeLike[];
  getAttribute(name: string): string | null;
}

interface FallbackText extends HtmlNodeLike {
  nodeType: 3;
  nodeName: "#text";
  nodeValue: string;
  childNodes: HtmlNodeLike[];
}

function makeFallbackEl(tag: string, attrs = new Map<string, string>()): FallbackEl {
  const upper = tag.toUpperCase();
  return {
    nodeType: 1,
    nodeName: upper,
    nodeValue: null,
    attrs,
    childNodes: [],
    getAttribute(name: string) {
      return attrs.get(name.toLowerCase()) ?? null;
    },
  };
}

function makeFallbackText(value: string): FallbackText {
  return {
    nodeType: 3,
    nodeName: "#text",
    nodeValue: value,
    childNodes: [],
  };
}

function parseAttributes(raw: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs.set(key, decodeHtmlEntities(val));
  }
  return attrs;
}

function parseHtmlFallback(html: string): HtmlNodeLike {
  const root = makeFallbackEl("body");
  const stack: FallbackEl[] = [root];
  const len = html.length;
  let i = 0;

  const autoCloseIf = (pred: (topTag: string) => boolean) => {
    while (stack.length > 1 && pred(stack[stack.length - 1].nodeName.toLowerCase())) {
      stack.pop();
    }
  };

  while (i < len) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      const text = decodeHtmlEntities(html.slice(i));
      if (text) stack[stack.length - 1].childNodes.push(makeFallbackText(text));
      break;
    }
    if (lt > i) {
      const text = decodeHtmlEntities(html.slice(i, lt));
      if (text) stack[stack.length - 1].childNodes.push(makeFallbackText(text));
    }

    // Comment
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    // Doctype / PI / CDATA
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const end = html.indexOf(">", lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }
    // Closing tag
    if (html.startsWith("</", lt)) {
      const gt = html.indexOf(">", lt + 2);
      if (gt === -1) break;
      const closeTag = html.slice(lt + 2, gt).trim().toLowerCase();
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].nodeName.toLowerCase() === closeTag) {
          stack.length = k;
          break;
        }
      }
      i = gt + 1;
      continue;
    }

    // Opening tag
    let gt = lt + 1;
    let quote: string | null = null;
    while (gt < len) {
      const ch = html[gt];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
      gt++;
    }
    if (gt >= len) {
      const text = decodeHtmlEntities(html.slice(lt));
      if (text) stack[stack.length - 1].childNodes.push(makeFallbackText(text));
      break;
    }

    const inner = html.slice(lt + 1, gt);
    const selfClosing = inner.trimEnd().endsWith("/");
    const cleanInner = selfClosing ? inner.trimEnd().slice(0, -1) : inner;
    const m = cleanInner.match(/^([a-zA-Z][a-zA-Z0-9:-]*)([\s\S]*)$/);
    if (!m) {
      stack[stack.length - 1].childNodes.push(makeFallbackText(html.slice(lt, gt + 1)));
      i = gt + 1;
      continue;
    }

    const tagName = m[1].toLowerCase();
    const attrs = parseAttributes(m[2]);

    // Implicit HTML closures for common pasted fragments
    if (tagName === "li") autoCloseIf((t) => t === "li");
    else if (tagName === "td" || tagName === "th") autoCloseIf((t) => t === "td" || t === "th");
    else if (tagName === "tr") autoCloseIf((t) => t === "td" || t === "th" || t === "tr");
    else if (tagName === "p") autoCloseIf((t) => t === "p");

    if (RAW_TEXT_TAGS.has(tagName)) {
      const closeRe = new RegExp(`</${tagName}\\s*>`, "i");
      const rest = html.slice(gt + 1);
      const cm = closeRe.exec(rest);
      const rawEnd = cm ? gt + 1 + cm.index : len;
      const rawEl = makeFallbackEl(tagName, attrs);
      const rawContent = html.slice(gt + 1, rawEnd);
      if (rawContent) rawEl.childNodes.push(makeFallbackText(rawContent));
      stack[stack.length - 1].childNodes.push(rawEl);
      i = cm ? rawEnd + cm[0].length : len;
      continue;
    }

    // Flatten html/body wrappers into root
    if (tagName === "html" || tagName === "body") {
      i = gt + 1;
      continue;
    }

    const el = makeFallbackEl(tagName, attrs);
    stack[stack.length - 1].childNodes.push(el);
    if (!selfClosing && !VOID_TAGS.has(tagName)) {
      stack.push(el);
    }
    i = gt + 1;
  }

  return root;
}

function parseHtmlBody(html: string): HtmlNodeLike {
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      if (doc?.body) return doc.body as unknown as HtmlNodeLike;
    } catch {
      // Fall through to pure fallback parser
    }
  }
  return parseHtmlFallback(html);
}

function isDangerousUrl(raw: string): boolean {
  const compact = raw.replace(/[\u0000-\u001f\s]+/g, "").toLowerCase();
  return (
    compact.startsWith("javascript:") ||
    compact.startsWith("vbscript:") ||
    compact.startsWith("data:text/html")
  );
}

function getTag(node: HtmlNodeLike): string {
  return node.nodeType === 1 ? node.nodeName.toLowerCase() : "";
}

function getAttr(node: HtmlNodeLike, name: string): string {
  if (node.nodeType !== 1 || !node.getAttribute) return "";
  return node.getAttribute(name) ?? "";
}

function parseStyleFlags(style: string): {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  monospacePre: boolean;
  align: TableAlign | null;
} {
  if (!style) {
    return { bold: false, italic: false, strike: false, monospacePre: false, align: null };
  }
  const low = style.toLowerCase();
  const fwMatch = low.match(/font-weight\s*:\s*([^;]+)/);
  let bold = false;
  if (fwMatch) {
    const fw = fwMatch[1].trim();
    const num = Number.parseInt(fw, 10);
    bold = fw === "bold" || fw === "bolder" || (Number.isFinite(num) && num >= 600);
  }
  const italic = /font-style\s*:\s*(?:italic|oblique)\b/.test(low);
  const strike = /text-decoration(?:-line)?\s*:[^;]*line-through/.test(low);
  const hasPre = /white-space\s*:\s*pre(?:-wrap)?\b/.test(low);
  const hasMono =
    /font-family\s*:[^;]*(?:monospace|consolas|menlo|monaco|courier|fira\s*code|jetbrains|source\s*code|sf\s*mono|cascadia)/.test(
      low,
    );
  const alignMatch = low.match(/text-align\s*:\s*(left|center|right)\b/);
  const align = (alignMatch?.[1] as TableAlign | undefined) ?? null;
  return { bold, italic, strike, monospacePre: hasPre && hasMono, align };
}

function extractRawText(node: HtmlNodeLike): string {
  if (node.nodeType === 3) return node.nodeValue ?? "";
  if (node.nodeType !== 1) return "";
  const tag = getTag(node);
  if (SKIP_TAGS.has(tag)) return "";
  if (tag === "br") return "\n";
  let out = "";
  for (let i = 0; i < node.childNodes.length; i++) {
    out += extractRawText(node.childNodes[i]);
  }
  return out;
}

function extractCodeLanguage(preNode: HtmlNodeLike, codeNode: HtmlNodeLike | null): string {
  const candidates = [
    codeNode ? getAttr(codeNode, "data-language") : "",
    codeNode ? getAttr(codeNode, "data-lang") : "",
    codeNode ? getAttr(codeNode, "class") : "",
    getAttr(preNode, "data-language"),
    getAttr(preNode, "data-lang"),
    getAttr(preNode, "class"),
  ];
  for (const c of candidates) {
    if (!c) continue;
    const m = c.match(/(?:^|\s)(?:language|lang|brush:)-?([a-z0-9_+#.-]+)/i);
    if (m) return m[1].toLowerCase();
    if (/^[a-z0-9_+#.-]{1,24}$/i.test(c.trim()) && c !== getAttr(preNode, "class") && c !== (codeNode ? getAttr(codeNode, "class") : "")) {
      return c.trim().toLowerCase();
    }
  }
  return "";
}

function wrapInline(content: string, marker: string): string {
  if (!content.trim()) return content;
  const lead = content.match(/^(\s*)/)?.[1] ?? "";
  const trail = content.match(/(\s*)$/)?.[1] ?? "";
  const core = content.slice(lead.length, content.length - trail.length);
  if (!core) return content;
  return `${lead}${marker}${core}${marker}${trail}`;
}

function formatInlineCode(text: string): string {
  const cleaned = text.replace(/\r\n?/g, "\n").replace(/\n+/g, " ");
  if (!cleaned) return "";
  let ticks = "`";
  while (cleaned.includes(ticks)) ticks += "`";
  const needsPad = cleaned.startsWith("`") || cleaned.endsWith("`");
  return needsPad ? `${ticks} ${cleaned} ${ticks}` : `${ticks}${cleaned}${ticks}`;
}

const SEMANTIC_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "b",
  "em",
  "i",
  "s",
  "del",
  "strike",
  "mark",
  "code",
  "pre",
  "ul",
  "ol",
  "blockquote",
  "hr",
  "table",
]);

function isCodeEditorWrapper(root: HtmlNodeLike): boolean {
  const meaningfulChildren: HtmlNodeLike[] = [];
  for (let i = 0; i < root.childNodes.length; i++) {
    const ch = root.childNodes[i];
    if (ch.nodeType === 3 && !(ch.nodeValue ?? "").trim()) continue;
    if (ch.nodeType === 1 && SKIP_TAGS.has(getTag(ch))) continue;
    meaningfulChildren.push(ch);
  }
  if (meaningfulChildren.length !== 1) return false;
  const only = meaningfulChildren[0];
  if (only.nodeType !== 1 || getTag(only) !== "div") return false;
  const flags = parseStyleFlags(getAttr(only, "style"));
  if (!flags.monospacePre) return false;
  // Ensure it contains only div/span/br wrappers (typical VS Code / Monaco / JetBrains clipboard HTML)
  const checkPlain = (n: HtmlNodeLike): boolean => {
    if (n.nodeType === 3) return true;
    if (n.nodeType !== 1) return true;
    const t = getTag(n);
    if (t !== "div" && t !== "span" && t !== "br") return false;
    for (let i = 0; i < n.childNodes.length; i++) {
      if (!checkPlain(n.childNodes[i])) return false;
    }
    return true;
  };
  return checkPlain(only);
}

/**
 * Returns true if the HTML string contains genuine semantic/formatting markup
 * (headings, bold/italic/strike, links, images, lists, code blocks, quotes, tables,
 * horizontal rules, or multi-paragraph structure) rather than a trivial plain-text
 * span/div wrapper (such as VS Code syntax-highlighted copies or bare browser spans).
 */
export function hasSemanticHtmlMarkup(html: string): boolean {
  if (!html || !html.includes("<")) return false;
  const body = parseHtmlBody(html);
  if (isCodeEditorWrapper(body)) return false;

  let pCount = 0;
  let found = false;

  const scan = (node: HtmlNodeLike) => {
    if (found) return;
    if (node.nodeType === 1) {
      const tag = getTag(node);
      if (SKIP_TAGS.has(tag)) return;
      if (SEMANTIC_TAGS.has(tag)) {
        found = true;
        return;
      }
      if (tag === "a") {
        const href = getAttr(node, "href").trim();
        if (href && !isDangerousUrl(href)) {
          found = true;
          return;
        }
      }
      if (tag === "img") {
        const src = getAttr(node, "src").trim();
        if (src && !isDangerousUrl(src)) {
          found = true;
          return;
        }
      }
      if (tag === "p") {
        pCount++;
        if (pCount >= 2) {
          found = true;
          return;
        }
      }
      const style = getAttr(node, "style");
      if (style) {
        const flags = parseStyleFlags(style);
        if (flags.bold || flags.italic || flags.strike) {
          found = true;
          return;
        }
      }
    }
    for (let i = 0; i < node.childNodes.length; i++) {
      scan(node.childNodes[i]);
      if (found) return;
    }
  };

  scan(body);
  return found;
}

interface RenderCtx {
  inTableCell: boolean;
  listDepth: number;
}

function renderChildren(node: HtmlNodeLike, ctx: RenderCtx): string {
  let out = "";
  for (let i = 0; i < node.childNodes.length; i++) {
    out += renderNode(node.childNodes[i], ctx);
  }
  return out;
}

function renderTable(tableNode: HtmlNodeLike): string {
  const rowNodes: HtmlNodeLike[] = [];
  const collectRows = (n: HtmlNodeLike) => {
    for (let i = 0; i < n.childNodes.length; i++) {
      const ch = n.childNodes[i];
      if (ch.nodeType !== 1) continue;
      const t = getTag(ch);
      if (t === "tr") rowNodes.push(ch);
      else if (t === "thead" || t === "tbody" || t === "tfoot") collectRows(ch);
    }
  };
  collectRows(tableNode);
  if (rowNodes.length === 0) return "";

  const parsedRows: Array<{ cells: string[]; aligns: TableAlign[]; hasTh: boolean }> = [];
  for (const tr of rowNodes) {
    const cells: string[] = [];
    const aligns: TableAlign[] = [];
    let hasTh = false;
    for (let i = 0; i < tr.childNodes.length; i++) {
      const cell = tr.childNodes[i];
      if (cell.nodeType !== 1) continue;
      const t = getTag(cell);
      if (t !== "th" && t !== "td") continue;
      if (t === "th") hasTh = true;
      const rawContent = renderChildren(cell, { inTableCell: true, listDepth: 0 })
        .replace(/\r\n?/g, "\n")
        .replace(/\n+/g, "<br>")
        .replace(/\s{2,}/g, " ")
        .trim();
      const alignAttr = getAttr(cell, "align").toLowerCase();
      const styleAlign = parseStyleFlags(getAttr(cell, "style")).align;
      const align: TableAlign =
        styleAlign ??
        (alignAttr === "center" || alignAttr === "right" || alignAttr === "left"
          ? alignAttr
          : "left");
      const colspan = Math.max(1, Math.min(20, Number.parseInt(getAttr(cell, "colspan"), 10) || 1));
      cells.push(rawContent);
      aligns.push(align);
      for (let c = 1; c < colspan; c++) {
        cells.push("");
        aligns.push(align);
      }
    }
    if (cells.length > 0) {
      parsedRows.push({ cells, aligns, hasTh });
    }
  }
  if (parsedRows.length === 0) return "";

  const colCount = parsedRows.reduce((m, r) => Math.max(m, r.cells.length), 1);
  const headerRow = parsedRows[0];
  const headers = Array.from({ length: colCount }, (_, i) => headerRow.cells[i] ?? "");
  const alignments: TableAlign[] = Array.from({ length: colCount }, (_, i) => {
    for (const r of parsedRows) {
      if (r.aligns[i] && r.aligns[i] !== "left") return r.aligns[i];
    }
    return headerRow.aligns[i] ?? "left";
  });
  const bodyRows = parsedRows
    .slice(1)
    .map((r) => Array.from({ length: colCount }, (_, i) => r.cells[i] ?? ""));

  return `\n\n${serializeMarkdownTable(headers, alignments, bodyRows)}\n\n`;
}

function findLeadingCheckbox(li: HtmlNodeLike): { node: HtmlNodeLike; checked: boolean } | null {
  const inspect = (parent: HtmlNodeLike): { node: HtmlNodeLike; checked: boolean } | null => {
    for (let i = 0; i < parent.childNodes.length; i++) {
      const ch = parent.childNodes[i];
      if (ch.nodeType === 3) {
        if ((ch.nodeValue ?? "").trim()) return null;
        continue;
      }
      if (ch.nodeType !== 1) continue;
      const t = getTag(ch);
      if (t === "input" && getAttr(ch, "type").toLowerCase() === "checkbox") {
        const checkedAttr = ch.getAttribute?.("checked");
        const checked = checkedAttr !== null && checkedAttr !== undefined && checkedAttr !== "false";
        return { node: ch, checked };
      }
      if (t === "p" || t === "label" || t === "span") {
        return inspect(ch);
      }
      return null;
    }
    return null;
  };
  return inspect(li);
}

function renderList(listNode: HtmlNodeLike, ordered: boolean, ctx: RenderCtx): string {
  const startAttr = ordered ? Number.parseInt(getAttr(listNode, "start"), 10) : 1;
  let index = Number.isFinite(startAttr) && startAttr > 0 ? startAttr : 1;
  const indent = "  ".repeat(ctx.listDepth);
  const lines: string[] = [];

  for (let i = 0; i < listNode.childNodes.length; i++) {
    const ch = listNode.childNodes[i];
    if (ch.nodeType !== 1) continue;
    const tag = getTag(ch);
    if (tag !== "li") {
      if (tag === "ul" || tag === "ol") {
        const nested = renderList(ch, tag === "ol", { ...ctx, listDepth: ctx.listDepth + 1 }).trimEnd();
        if (nested) lines.push(nested);
      }
      continue;
    }

    const checkbox = !ordered ? findLeadingCheckbox(ch) : null;
    const bullet = ordered ? `${index}. ` : checkbox ? (checkbox.checked ? "- [x] " : "- [ ] ") : "- ";
    index++;

    const inlineParts: string[] = [];
    const nestedLists: string[] = [];
    for (let j = 0; j < ch.childNodes.length; j++) {
      const sub = ch.childNodes[j];
      if (sub.nodeType === 1 && (getTag(sub) === "ul" || getTag(sub) === "ol")) {
        const renderedNested = renderList(sub, getTag(sub) === "ol", {
          ...ctx,
          listDepth: ctx.listDepth + 1,
        }).trimEnd();
        if (renderedNested) nestedLists.push(renderedNested);
      } else {
        inlineParts.push(renderNode(sub, { ...ctx, listDepth: ctx.listDepth + 1 }));
      }
    }

    const itemText = inlineParts
      .join("")
      .replace(/^\n+|\n+$/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    if (itemText) {
      const subLines = itemText.split("\n");
      lines.push(`${indent}${bullet}${subLines[0]}`);
      const contIndent = `${indent}${" ".repeat(bullet.length)}`;
      for (let k = 1; k < subLines.length; k++) {
        lines.push(subLines[k].trim() ? `${contIndent}${subLines[k]}` : "");
      }
    } else if (nestedLists.length > 0 || checkbox) {
      lines.push(`${indent}${bullet.trimEnd()}`);
    }

    for (const nl of nestedLists) {
      lines.push(nl);
    }
  }

  if (lines.length === 0) return "";
  const joined = lines.join("\n");
  return ctx.listDepth === 0 ? `\n\n${joined}\n\n` : `\n${joined}\n`;
}

function renderNode(node: HtmlNodeLike, ctx: RenderCtx): string {
  if (node.nodeType === 3) {
    const raw = node.nodeValue ?? "";
    // Collapse ASCII whitespace runs in normal HTML text flow
    return raw.replace(/[\t\r\n ]+/g, " ");
  }
  if (node.nodeType !== 1) return "";

  const tag = getTag(node);
  if (SKIP_TAGS.has(tag)) return "";

  // Headings h1-h6
  if (/^h[1-6]$/.test(tag)) {
    const level = Number.parseInt(tag[1], 10);
    const text = renderChildren(node, ctx).replace(/\s+/g, " ").trim();
    if (!text) return "";
    if (ctx.inTableCell) return `**${text}**`;
    return `\n\n${"#".repeat(level)} ${text}\n\n`;
  }

  // Fenced code blocks
  if (tag === "pre") {
    let codeChild: HtmlNodeLike | null = null;
    for (let i = 0; i < node.childNodes.length; i++) {
      const ch = node.childNodes[i];
      if (ch.nodeType === 1 && getTag(ch) === "code") {
        codeChild = ch;
        break;
      }
    }
    const lang = extractCodeLanguage(node, codeChild);
    const raw = extractRawText(codeChild ?? node).replace(/\r\n?/g, "\n").replace(/\n$/, "");
    if (ctx.inTableCell) return formatInlineCode(raw);
    let fence = "```";
    while (raw.includes(fence)) fence += "`";
    return `\n\n${fence}${lang}\n${raw}\n${fence}\n\n`;
  }

  // Inline code
  if (tag === "code" || tag === "kbd") {
    return formatInlineCode(extractRawText(node));
  }

  // Line breaks & horizontal rules
  if (tag === "br") {
    return ctx.inTableCell ? "<br>" : "\n";
  }
  if (tag === "hr") {
    return ctx.inTableCell ? " " : "\n\n---\n\n";
  }

  // Checkbox inputs are handled by their enclosing <li>
  if (tag === "input") {
    return "";
  }

  // Images
  if (tag === "img") {
    const src = getAttr(node, "src").trim();
    if (!src || isDangerousUrl(src)) return "";
    const alt = getAttr(node, "alt").replace(/[\r\n]+/g, " ").replace(/\]/g, "\\]").trim();
    return `![${alt}](${src})`;
  }

  // Links
  if (tag === "a") {
    const href = getAttr(node, "href").trim();
    const inner = renderChildren(node, ctx);
    const trimmedInner = inner.trim();
    if (!href || isDangerousUrl(href)) return inner;
    if (!trimmedInner) return /^https?:\/\//i.test(href) ? href : "";
    const lead = inner.match(/^(\s*)/)?.[1] ?? "";
    const trail = inner.match(/(\s*)$/)?.[1] ?? "";
    return `${lead}[${trimmedInner}](${href})${trail}`;
  }

  // Inline semantic emphasis
  if (tag === "strong" || tag === "b") {
    return wrapInline(renderChildren(node, ctx), "**");
  }
  if (tag === "em" || tag === "i") {
    return wrapInline(renderChildren(node, ctx), "*");
  }
  if (tag === "s" || tag === "del" || tag === "strike") {
    return wrapInline(renderChildren(node, ctx), "~~");
  }
  if (tag === "mark") {
    return wrapInline(renderChildren(node, ctx), "==");
  }

  // Lists
  if (tag === "ul") {
    return ctx.inTableCell ? renderChildren(node, ctx) : renderList(node, false, ctx);
  }
  if (tag === "ol") {
    return ctx.inTableCell ? renderChildren(node, ctx) : renderList(node, true, ctx);
  }

  // Blockquotes
  if (tag === "blockquote") {
    const inner = renderChildren(node, ctx)
      .replace(/^\n+|\n+$/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!inner) return "";
    if (ctx.inTableCell) return inner;
    const quoted = inner
      .split("\n")
      .map((line) => (line.trim() ? `> ${line}` : ">"))
      .join("\n");
    return `\n\n${quoted}\n\n`;
  }

  // Tables
  if (tag === "table") {
    return renderTable(node);
  }

  // Paragraphs & generic block containers
  if (tag === "p") {
    const inner = renderChildren(node, ctx).trim();
    if (!inner) return "";
    return ctx.inTableCell ? `${inner}<br>` : `\n\n${inner}\n\n`;
  }

  if (tag === "div" || tag === "section" || tag === "article" || tag === "header" || tag === "footer" || tag === "main" || tag === "aside" || tag === "figure" || tag === "figcaption") {
    const inner = renderChildren(node, ctx);
    if (!inner.trim()) return "";
    if (ctx.inTableCell) return inner;
    return `\n${inner.trim()}\n`;
  }

  // Inline spans with explicit CSS formatting (bold / italic / strikethrough)
  if (tag === "span" || tag === "font") {
    let out = renderChildren(node, ctx);
    const flags = parseStyleFlags(getAttr(node, "style"));
    if (flags.strike) out = wrapInline(out, "~~");
    if (flags.italic) out = wrapInline(out, "*");
    if (flags.bold) out = wrapInline(out, "**");
    return out;
  }

  return renderChildren(node, ctx);
}

/**
 * Converts HTML clipboard markup into clean GitHub-Flavored Markdown.
 * Plain single-line wrappers (like `<span>text</span>` or VS Code plain-code divs)
 * pass through cleanly as plain text without stray markup.
 */
export function htmlToMarkdown(html: string): string {
  if (!html) return "";
  const body = parseHtmlBody(html);
  if (isCodeEditorWrapper(body)) {
    // Preserve raw lines for IDE wrappers without adding markdown formatting
    const lines: string[] = [];
    const walkLines = (n: HtmlNodeLike) => {
      for (let i = 0; i < n.childNodes.length; i++) {
        const ch = n.childNodes[i];
        if (ch.nodeType === 1 && getTag(ch) === "div") {
          const hasChildDiv = Array.from(ch.childNodes).some(
            (c) => c.nodeType === 1 && getTag(c) === "div",
          );
          if (hasChildDiv) walkLines(ch);
          else lines.push(extractRawText(ch).replace(/\u00a0/g, " "));
        }
      }
    };
    walkLines(body);
    if (lines.length > 0) return lines.join("\n").trimEnd();
    return extractRawText(body).replace(/\u00a0/g, " ").trimEnd();
  }

  const raw = renderChildren(body, { inTableCell: false, listDepth: 0 });
  return raw
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * High-level clipboard HTML conversion helper:
 * returns converted Markdown ONLY when the HTML has meaningful semantic markup
 * (ignoring trivial plain-text spans or IDE syntax-highlighted code copies),
 * otherwise returns `null` so plain text paste proceeds untouched.
 */
export function convertClipboardHtmlToMarkdown(html: string, plainText = ""): string | null {
  if (!hasSemanticHtmlMarkup(html)) return null;
  const md = htmlToMarkdown(html);
  if (!md) return null;
  if (plainText && md === plainText.replace(/\r\n?/g, "\n").trim()) return null;
  return md;
}

/**
 * Parses tab-separated clipboard text (e.g., from Excel, Google Sheets, or Trackr TableView)
 * into a 2D cell grid, handling RFC-4180 quoted cells with embedded newlines or tabs.
 * Returns `null` if the input does not contain any tab-delimited multi-column data.
 */
export function parseTsvGrid(text: string): string[][] | null {
  if (!text || !text.includes("\t")) return null;
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  if (!normalized) return null;

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === "\t") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  rows.push(row);

  const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  if (maxCols < 2) return null;
  return rows;
}

/**
 * Detects multi-row, multi-column tab-separated clipboard text (e.g., from Excel/Sheets/TableView)
 * and converts it into a clean GFM Markdown table. Returns `null` for plain text, single-row text,
 * or tab-indented source code.
 */
export function tsvToMarkdownTable(text: string): string | null {
  const grid = parseTsvGrid(text);
  if (!grid || grid.length < 2) return null;

  // Reject tab-indented code snippets where lines start with tabs and header cell 0 is empty
  const nonEmptyCol0 = grid.some((r) => (r[0] ?? "").trim().length > 0);
  if (!nonEmptyCol0) return null;
  // First row must have at least 2 columns and a non-empty first header or at least 2 non-empty cells
  if (grid[0].length < 2) return null;
  const rowsWithTab = grid.filter((r) => r.length >= 2).length;
  if (rowsWithTab < 2) return null;
  // Avoid false positives on tab-indented code blocks like `fn() {\n\treturn 1;\n\treturn 2;\n}`
  // where rows after row 0 only have leading empty cells before tabs
  const looksLikeIndentedCode =
    grid[0][0].trim().length === 0 ||
    grid.slice(1).every((r) => r[0] === "" && r.length === 2);
  if (looksLikeIndentedCode) return null;

  const colCount = grid.reduce((m, r) => Math.max(m, r.length), 2);
  const normalizeCell = (v: string) => v.replace(/\r\n?/g, "\n").replace(/\n/g, "<br>").trim();
  const headers = Array.from({ length: colCount }, (_, i) => normalizeCell(grid[0][i] ?? ""));
  const alignments: TableAlign[] = Array.from({ length: colCount }, () => "left");
  const bodyRows = grid
    .slice(1)
    .map((r) => Array.from({ length: colCount }, (_, i) => normalizeCell(r[i] ?? "")));

  return serializeMarkdownTable(headers, alignments, bodyRows);
}
