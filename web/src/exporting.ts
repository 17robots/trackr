/*
 * Export: every way Trackr data leaves as a file.
 *
 *   Page        → Markdown (.md), HTML (.html), or Print / Save as PDF
 *   Collection  → CSV, Markdown, or JSON of the items in the current view
 *   Workspace   → a .zip of Markdown files with YAML frontmatter, folders by parent
 *
 * All exports share one CSV writer, one Markdown writer (frontmatter, embed markers
 * stripped), one Markdown → HTML renderer, one download helper and one print helper.
 * Designed documents (invoices, logs) are Reports, not exports; see reports.ts.
 */
import { isInternalPropKey, isTemplateNode, isTrashedNode, type TrackrNode } from "./api";
import { todayIso } from "./dates";
import { stripAllEmbedMarkers } from "./docEmbeds";
import { escapeHtml } from "./escapeHtml";
import {
  formatRelativeDateChip,
  highlightCodeLine,
  parseImageAltWidth,
  parseMarkdownBlocks,
  tokenizeInline,
} from "./markdownHelpers";
import { renderMathHtml } from "./mathRender";
import { safeUrl } from "./urlSafety";

export { safeUrl };

/* ---------------- Files ---------------- */

/** "Q3 Plan!" + "md" → "q3-plan.md" */
/** Lowercase words joined by dashes, or fallback when nothing is left. */
export function slugify(text: string, fallback: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || fallback
  );
}

export function safeFilename(title: string, ext: string, fallback = "export"): string {
  return `${slugify(title, fallback)}.${ext}`;
}

export function downloadFile(filename: string, content: string | Uint8Array, mime = "text/plain;charset=utf-8"): void {
  let part: BlobPart;
  if (typeof content === "string") {
    part = content;
  } else {
    const copy = new Uint8Array(content.byteLength);
    copy.set(content);
    part = copy.buffer;
  }
  // Excel only reads a CSV as UTF-8 when it starts with a byte order mark.
  if (typeof part === "string" && mime.startsWith("text/csv") && !part.startsWith("\uFEFF")) part = `\uFEFF${part}`;
  const url = URL.createObjectURL(new Blob([part], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** Opens the browser's Print / Save as PDF dialog for a full HTML document. */
export function printHtml(html: string): boolean {
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("sandbox", "allow-modals allow-same-origin");
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);
  const win = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!win || !doc) {
    iframe.remove();
    return false;
  }
  doc.open();
  doc.write(html);
  doc.close();
  win.addEventListener("afterprint", () => window.setTimeout(() => iframe.remove(), 300), { once: true });
  window.setTimeout(() => {
    win.focus();
    win.print();
  }, 120);
  // Fallback cleanup in case afterprint never fires
  window.setTimeout(() => {
    if (iframe.isConnected) iframe.remove();
  }, 60_000);
  return true;
}

/* ---------------- Writers ---------------- */

export function csvCell(val: string): string {
  // Neutralize spreadsheet formula injection (=, +, -, @ with optional leading whitespace/control chars,
  // or leading tab/CR/LF) while keeping plain negative numbers intact.
  let safe = val;
  if (
    (/^[\s\u0000-\u001f]*[=+\-@]/.test(safe) || /^[\t\r\n]/.test(safe)) &&
    !/^-\d+(?:\.\d+)?$/.test(safe)
  ) {
    safe = `'${safe}`;
  }
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\n");
}

export function isExportedProp(key: string): boolean {
  return !isInternalPropKey(key) && key !== "page";
}

/** Frontmatter keys Trackr writes for its own fields; props with these names are nested under `props:`. */
export const TRACKR_FRONTMATTER_KEYS = ["title", "kind", "models", "props"];

/** A YAML key: bare when it is plain words, otherwise double-quoted (JSON string syntax is valid YAML). */
export function yamlKey(key: string): string {
  const plain = /^[A-Za-z_][A-Za-z0-9_\- ]*$/.test(key) && !/ $/.test(key);
  return plain && !/^(true|false|null|yes|no|on|off|y|n)$/i.test(key) ? key : JSON.stringify(key);
}

function yamlScalar(v: unknown): string {
  return typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) ? String(v) : JSON.stringify(String(v));
}

/**
 * A node as portable Markdown: YAML frontmatter, then the body without embed markers.
 * Props sit at the top level (Obsidian reads them as properties), except a prop
 * whose name matches one of Trackr's own keys, which goes under `props:`.
 */
export function nodeToMarkdown(node: TrackrNode): string {
  const fm: string[] = ["---"];
  fm.push(`title: ${JSON.stringify(node.title)}`);
  fm.push(`kind: ${node.kind}`);
  if (node.models.length > 0) {
    fm.push(`models: [${node.models.map((m) => JSON.stringify(m)).join(", ")}]`);
  }
  const nested: string[] = [];
  for (const [k, v] of Object.entries(node.props)) {
    if (!isExportedProp(k) || v === null || v === undefined) continue;
    if (TRACKR_FRONTMATTER_KEYS.includes(k.toLowerCase())) {
      nested.push(`  ${yamlKey(k)}: ${yamlScalar(v)}`);
    } else {
      fm.push(`${yamlKey(k)}: ${yamlScalar(v)}`);
    }
  }
  if (nested.length > 0) fm.push("props:", ...nested);
  fm.push("---");
  const body = stripAllEmbedMarkers(node.body_md || "");
  return body ? `${fm.join("\n")}\n\n${body}\n` : `${fm.join("\n")}\n`;
}

function renderInlineHtml(text: string): string {
  let out = "";
  for (const tok of tokenizeInline(text)) {
    if (tok.kind === "comment") continue;
    if (tok.kind === "bolditalic") {
      out += `<strong><em>${escapeHtml(tok.text)}</em></strong>`;
    } else if (tok.kind === "bold") {
      out += `<strong>${escapeHtml(tok.text)}</strong>`;
    } else if (tok.kind === "italic") {
      out += `<em>${escapeHtml(tok.text)}</em>`;
    } else if (tok.kind === "strike") {
      out += `<del>${escapeHtml(tok.text)}</del>`;
    } else if (tok.kind === "highlight") {
      out += `<mark>${escapeHtml(tok.text)}</mark>`;
    } else if (tok.kind === "code") {
      out += `<code>${escapeHtml(tok.text)}</code>`;
    } else if (tok.kind === "math") {
      out += `<span class="math-inline">${renderMathHtml(tok.expr)}</span>`;
    } else if (tok.kind === "footnote") {
      out += `<sup><a href="#fn-${escapeHtml(tok.id)}">[${escapeHtml(tok.id)}]</a></sup>`;
    } else if (tok.kind === "date") {
      const info = formatRelativeDateChip(tok.iso);
      out += `<span class="date-chip" title="${escapeHtml(tok.iso)}">${escapeHtml(info.label)} (${escapeHtml(tok.iso)})</span>`;
    } else if (tok.kind === "tag") {
      out += `<span class="tag">#${escapeHtml(tok.tag)}</span>`;
    } else if (tok.kind === "image") {
      const src = safeUrl(tok.src, true);
      const img = parseImageAltWidth(tok.alt);
      const widthAttr = img.width ? ` width="${img.width}"` : "";
      out += src === null ? escapeHtml(img.alt) : `<img src="${escapeHtml(src)}" alt="${escapeHtml(img.alt)}"${widthAttr} />`;
    } else if (tok.kind === "link" || tok.kind === "autolink") {
      const label = tok.kind === "link" ? tok.label : tok.href;
      const href = safeUrl(tok.href, false);
      out +=
        href === null
          ? escapeHtml(label)
          : `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`;
    } else if (tok.kind === "wikilink" || tok.kind === "transclusion") {
      const label = tok.kind === "transclusion" ? tok.alias : tok.label;
      out += `<span class="wikilink">${escapeHtml(label)}</span>`;
    } else {
      out += escapeHtml(tok.text);
    }
  }
  return out;
}

/** Renders Markdown (callouts, tables, math, code, footnotes) to HTML body markup. */
export function markdownToHtml(md: string, headingOffset = 0): string {
  const blocks = parseMarkdownBlocks(md);
  let bodyHtml = "";
  for (const blk of blocks) {
    if (blk.kind === "heading") {
      const tag = `h${Math.min(6, Math.max(1, blk.level + headingOffset))}`;
      bodyHtml += `<${tag} id="${escapeHtml(blk.slug)}">${renderInlineHtml(blk.text)}</${tag}>\n`;
    } else if (blk.kind === "task") {
      const mark = blk.checked ? "&#9745;" : "&#9744;";
      const cls = blk.checked ? "task done" : "task";
      bodyHtml += `<div class="${cls}" style="padding-left:${blk.indent * 20}px"><span>${mark}</span> <span>${renderInlineHtml(blk.text)}</span></div>\n`;
    } else if (blk.kind === "bullet") {
      bodyHtml += `<div class="bullet" style="padding-left:${blk.indent * 20}px"><span class="dot">•</span> <span>${renderInlineHtml(blk.text)}</span></div>\n`;
    } else if (blk.kind === "ordered") {
      bodyHtml += `<div class="ordered" style="padding-left:${blk.indent * 20}px"><span class="num">${escapeHtml(blk.num)}.</span> <span>${renderInlineHtml(blk.text)}</span></div>\n`;
    } else if (blk.kind === "callout") {
      const inner = blk.lines.map((l) => `<div>${renderInlineHtml(l)}</div>`).join("");
      bodyHtml += `<div class="callout callout-${escapeHtml(blk.tone)}"><div class="callout-title">${escapeHtml(blk.icon)} ${escapeHtml(blk.title)}</div><div class="callout-body">${inner}</div></div>\n`;
    } else if (blk.kind === "quote") {
      bodyHtml += `<blockquote>${renderInlineHtml(blk.text)}</blockquote>\n`;
    } else if (blk.kind === "math") {
      bodyHtml += `<div class="math-block">${renderMathHtml(blk.expr)}</div>\n`;
    } else if (blk.kind === "table") {
      const ths = blk.headers
        .map((h, i) => `<th style="text-align:${blk.alignments[i] ?? "left"}">${renderInlineHtml(h)}</th>`)
        .join("");
      const trs = blk.rows
        .map(
          (row) =>
            `<tr>${row
              .map(
                (c, i) =>
                  `<td style="text-align:${blk.alignments[i] ?? "left"}">${renderInlineHtml(c)}</td>`,
              )
              .join("")}</tr>`,
        )
        .join("");
      bodyHtml += `<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>\n`;
    } else if (blk.kind === "code") {
      const linesHtml = blk.code
        .split("\n")
        .map((ln) =>
          highlightCodeLine(ln, blk.lang)
            .map((t) =>
              t.kind === "plain" ? escapeHtml(t.text) : `<span class="tok-${t.kind}">${escapeHtml(t.text)}</span>`,
            )
            .join(""),
        )
        .join("\n");
      bodyHtml += `<pre>${blk.lang ? `<div class="code-lang">${escapeHtml(blk.lang)}</div>` : ""}<code>${linesHtml}</code></pre>\n`;
    } else if (blk.kind === "footnotes") {
      const items = blk.defs
        .map((d) => `<div id="fn-${escapeHtml(d.id)}" class="fn-item"><strong>[${escapeHtml(d.id)}]</strong> ${renderInlineHtml(d.text)}</div>`)
        .join("");
      bodyHtml += `<section class="footnotes"><h4>Footnotes</h4>${items}</section>\n`;
    } else if (blk.kind === "transclusion") {
      bodyHtml += `<div class="transclusion">¶ ${escapeHtml(blk.alias)}</div>\n`;
    } else if (blk.kind === "hr") {
      bodyHtml += `<hr />\n`;
    } else if (blk.kind === "para") {
      bodyHtml += `<p>${renderInlineHtml(blk.text)}</p>\n`;
    }
  }
  return bodyHtml;
}

/* ---------------- Page ---------------- */

export type PageExportFormat = "md" | "html" | "pdf";

export function pageToHtml(node: TrackrNode): string {
  const bodyHtml = markdownToHtml(stripAllEmbedMarkers(node.body_md));
  const visibleProps = Object.entries(node.props ?? {}).filter(
    ([k, v]) => isExportedProp(k) && String(v).trim() !== "",
  );

  const propsHtml =
    visibleProps.length > 0
      ? `<table class="props-table"><tbody>${visibleProps
          .map(
            ([k, v]) =>
              `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(String(v))}</td></tr>`,
          )
          .join("")}</tbody></table>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https: http: blob:;" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(node.title)}</title>
<style>
  :root { color-scheme: light; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #18181b; background: #fff; margin: 0; padding: 36px 24px 64px; line-height: 1.65; }
  main { max-width: 780px; margin: 0 auto; }
  h1.doc-title { font-size: 28px; margin: 0 0 14px; letter-spacing: -0.02em; }
  h1, h2, h3, h4, h5, h6 { margin: 1.2em 0 0.45em; line-height: 1.3; }
  p { margin: 0.55em 0; }
  a { color: #2563eb; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; background: #f4f4f5; padding: 1px 5px; border-radius: 4px; }
  pre { background: #f8fafc; border: 1px solid #e4e4e7; border-radius: 8px; padding: 12px 14px; overflow-x: auto; font-size: 13px; line-height: 1.55; }
  pre code { background: none; padding: 0; }
  .code-lang { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #71717a; margin-bottom: 6px; }
  .tok-kw { color: #7c3aed; font-weight: 600; }
  .tok-str { color: #15803d; }
  .tok-num { color: #b45309; }
  .tok-comment { color: #71717a; font-style: italic; }
  .tok-type { color: #0369a1; }
  .tok-fn { color: #1d4ed8; }
  blockquote { margin: 8px 0; padding: 6px 14px; border-left: 3px solid #3b82f6; background: #f8fafc; color: #3f3f46; }
  .callout { margin: 10px 0; padding: 10px 14px; border-left: 3px solid #3b82f6; border-radius: 6px; background: #eff6ff; }
  .callout-title { font-weight: 600; margin-bottom: 4px; color: #1d4ed8; }
  .callout-tip { border-left-color: #16a34a; background: #f0fdf4; } .callout-tip .callout-title { color: #15803d; }
  .callout-warning { border-left-color: #d97706; background: #fffbeb; } .callout-warning .callout-title { color: #b45309; }
  .callout-danger { border-left-color: #dc2626; background: #fef2f2; } .callout-danger .callout-title { color: #b91c1c; }
  .callout-quote { border-left-color: #7c3aed; background: #f5f3ff; } .callout-quote .callout-title { color: #6d28d9; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 14px; }
  th, td { border: 1px solid #e4e4e7; padding: 7px 10px; }
  th { background: #f4f4f5; font-weight: 600; }
  .props-table { margin-bottom: 20px; font-size: 13px; }
  .props-table th { width: 160px; text-align: left; color: #52525b; }
  .bullet, .ordered, .task { margin: 3px 0; }
  .task.done { text-decoration: line-through; color: #71717a; }
  .tag { display: inline-block; padding: 0 7px; border-radius: 999px; background: #eff6ff; color: #1d4ed8; font-size: 12px; }
  .wikilink { color: #1d4ed8; font-weight: 500; }
  mark { background: #fef08a; padding: 0 3px; border-radius: 3px; }
  .math-inline, .math-block { font-family: Georgia, serif; font-style: italic; }
  .math-block { text-align: center; padding: 10px; margin: 10px 0; background: #fafafa; border: 1px solid #e4e4e7; border-radius: 6px; font-size: 17px; }
  .math-frac { display: inline-flex; flex-direction: column; align-items: center; vertical-align: middle; margin: 0 3px; }
  .math-num { border-bottom: 1px solid currentColor; padding: 0 3px; line-height: 1.15; }
  .math-den { padding: 0 3px; line-height: 1.15; }
  .footnotes { margin-top: 28px; padding-top: 12px; border-top: 1px solid #e4e4e7; font-size: 13px; color: #52525b; }
  img { max-width: 100%; border-radius: 6px; }
  @media print { body { padding: 0; } main { max-width: none; } pre, .callout, table { break-inside: avoid; } }
</style>
</head>
<body>
<main>
  <h1 class="doc-title">${escapeHtml(node.title)}</h1>
  ${propsHtml}
  ${bodyHtml}
</main>
</body>
</html>`;
}

export function exportPage(node: TrackrNode, format: PageExportFormat): void {
  if (format === "md") {
    downloadFile(safeFilename(node.title, "md", "page"), nodeToMarkdown(node), "text/markdown;charset=utf-8");
  } else if (format === "html") {
    downloadFile(safeFilename(node.title, "html", "page"), pageToHtml(node), "text/html;charset=utf-8");
  } else {
    printHtml(pageToHtml(node));
  }
}

/* ---------------- Collection ---------------- */

export type CollectionExportFormat = "csv" | "md" | "json";

/**
 * Reads a formula/rollup column's value for an item; undefined for stored props.
 * Exports call it so computed columns are not blank.
 */
export type ComputedColumnValue = (node: TrackrNode, column: string) => string | number | boolean | null | undefined;

function exportCell(n: TrackrNode, c: string, computed?: ComputedColumnValue): string {
  const cv = computed?.(n, c);
  const v = cv !== undefined ? cv : n.props[c];
  return v === undefined || v === null ? "" : String(v);
}

/** Title plus the given columns, one row per item. */
export function collectionToCsv(nodes: TrackrNode[], columns: string[], computed?: ComputedColumnValue): string {
  const cols = columns.filter((c) => c && isExportedProp(c));
  const rows = [["Title", ...cols]];
  for (const n of nodes) {
    rows.push([n.title, ...cols.map((c) => exportCell(n, c, computed))]);
  }
  return toCsv(rows);
}

/** One Markdown file: a heading per item, its visible fields as a list, then its body. */
export function collectionToMarkdown(
  name: string,
  nodes: TrackrNode[],
  columns: string[],
  computed?: ComputedColumnValue,
): string {
  const cols = columns.filter((c) => c && isExportedProp(c));
  const parts = [`# ${name}`, ""];
  for (const n of nodes) {
    parts.push(`## ${n.title}`, "");
    const fields = cols
      .map((c) => [c, exportCell(n, c, computed)])
      .filter(([, v]) => v !== "")
      .map(([c, v]) => `- **${c}:** ${v}`);
    if (fields.length > 0) parts.push(fields.join("\n"), "");
    const body = stripAllEmbedMarkers(n.body_md || "");
    if (body) parts.push(body, "");
  }
  return parts.join("\n");
}

export function collectionToJson(
  name: string,
  nodes: TrackrNode[],
  columns: string[] = [],
  computed?: ComputedColumnValue,
): string {
  const computedOf = (n: TrackrNode) => {
    const out: Record<string, unknown> = {};
    for (const c of columns) {
      const v = computed?.(n, c);
      if (v !== undefined && v !== null && v !== "") out[c] = v;
    }
    return out;
  };
  return JSON.stringify(
    {
      collection: name,
      exported_at: new Date().toISOString(),
      count: nodes.length,
      items: nodes.map((n) => ({
        id: n.id,
        title: n.title,
        models: n.models,
        props: {
          ...Object.fromEntries(Object.entries(n.props).filter(([k]) => isExportedProp(k))),
          ...computedOf(n),
        },
        body_md: stripAllEmbedMarkers(n.body_md || ""),
        updated_at: n.updated_at,
      })),
    },
    null,
    2,
  );
}

export function exportCollection(
  name: string,
  nodes: TrackrNode[],
  columns: string[],
  format: CollectionExportFormat,
  computed?: ComputedColumnValue,
): void {
  if (format === "csv") {
    downloadFile(safeFilename(name, "csv", "collection"), collectionToCsv(nodes, columns, computed), "text/csv;charset=utf-8");
  } else if (format === "md") {
    downloadFile(safeFilename(name, "md", "collection"), collectionToMarkdown(name, nodes, columns, computed), "text/markdown;charset=utf-8");
  } else {
    downloadFile(safeFilename(name, "json", "collection"), collectionToJson(name, nodes, columns, computed), "application/json;charset=utf-8");
  }
}

/* ---------------- Workspace (.zip of Markdown) ---------------- */

let crcTable: Uint32Array | null = null;
function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  crcTable = tbl;
  return tbl;
}

function crc32(bytes: Uint8Array): number {
  const tbl = getCrcTable();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = tbl[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntryInput {
  path: string;
  content: string | Uint8Array;
}

export const MAX_ZIP_ENTRIES = 0xffff;

export function buildZipArchive(entries: ZipEntryInput[]): Uint8Array {
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive cannot exceed ${MAX_ZIP_ENTRIES} entries (got ${entries.length}).`);
  }
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.path.replace(/^\/+/, ""));
    const dataBytes =
      typeof entry.content === "string" ? enc.encode(entry.content) : entry.content;
    const sum = crc32(dataBytes);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Store (no compression)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, sum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory header signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, sum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    localParts.push(lh, dataBytes);
    centralParts.push(ch);
    offset += lh.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const cp of centralParts) centralSize += cp.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

/** One file or folder name inside the zip: no separators, no "."/".." (zip-slip), nothing Windows refuses. */
export function sanitizeZipSegment(raw: string): string {
  let clean = raw
    .replace(/[\u0000-\u001f\u007f]+/g, "")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 80)
    .replace(/[. ]+$/, "");
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(clean)) clean = `${clean}_`;
  return clean || "Untitled";
}

export function buildWorkspaceZip(
  nodes: TrackrNode[],
  workspaceName = "Trackr Vault",
): { filename: string; bytes: Uint8Array; fileCount: number } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rootSlug = sanitizeZipSegment(workspaceName);
  const usedPaths = new Set<string>();
  const entries: ZipEntryInput[] = [];

  const folderTrailFor = (node: TrackrNode): string[] => {
    const parts: string[] = [];
    const visited = new Set<number>([node.id]);
    let pid = node.parent_id;
    let guard = 0;
    while (pid !== null && guard < 12) {
      if (visited.has(pid)) break;
      visited.add(pid);
      const parent = byId.get(pid);
      if (!parent) break;
      parts.unshift(sanitizeZipSegment(parent.title));
      pid = parent.parent_id;
      guard++;
    }
    return parts;
  };

  // A page with child pages becomes a folder that holds its own note too.
  const skipped = (n: TrackrNode) => isTrashedNode(n) || isTemplateNode(n);
  const parentIds = new Set<number>();
  for (const n of nodes) {
    if (n.parent_id !== null && !skipped(n)) parentIds.add(n.parent_id);
  }

  for (const n of nodes) {
    if (skipped(n)) continue;
    const trail = folderTrailFor(n);
    const baseName = sanitizeZipSegment(n.title);
    const dir = trail.length > 0 ? `${rootSlug}/${trail.join("/")}` : rootSlug;
    const isFolder = parentIds.has(n.id);
    let candidate =
      isFolder ? `${dir}/${baseName}/${baseName}.md` : `${dir}/${baseName}.md`;
    let suffix = 2;
    while (usedPaths.has(candidate.toLowerCase())) {
      candidate =
        isFolder
          ? `${dir}/${baseName}/${baseName}-${suffix}.md`
          : `${dir}/${baseName}-${suffix}.md`;
      suffix++;
    }
    usedPaths.add(candidate.toLowerCase());
    entries.push({ path: candidate, content: nodeToMarkdown(n) });
  }

  const today = todayIso();
  return {
    filename: `${rootSlug.toLowerCase().replace(/\s+/g, "-")}-${today}.zip`,
    bytes: buildZipArchive(entries),
    fileCount: entries.length,
  };
}

export function exportWorkspaceZip(nodes: TrackrNode[], workspaceName = "Trackr Vault"): number {
  const { filename, bytes, fileCount } = buildWorkspaceZip(nodes, workspaceName);
  downloadFile(filename, bytes, "application/zip");
  return fileCount;
}
