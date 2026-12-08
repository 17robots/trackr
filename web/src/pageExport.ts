import type { TrackrNode } from "./api";
import { stripAllEmbedMarkers } from "./docEmbeds";
import { highlightCodeLine, parseMarkdownBlocks, tokenizeInline } from "./markdownHelpers";
import { renderMathHtml } from "./outputStudio";
import { nodeToMarkdownWithFrontmatter, triggerTextDownload } from "./vaultTransfer";

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeFilename(title: string, ext: string): string {
  const clean =
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "page";
  return `${clean}.${ext}`;
}

function renderInlineHtml(text: string): string {
  let out = "";
  for (const tok of tokenizeInline(text)) {
    if (tok.kind === "comment") continue;
    if (tok.kind === "bolditalic") {
      out += `<strong><em>${escHtml(tok.text)}</em></strong>`;
    } else if (tok.kind === "bold") {
      out += `<strong>${escHtml(tok.text)}</strong>`;
    } else if (tok.kind === "italic") {
      out += `<em>${escHtml(tok.text)}</em>`;
    } else if (tok.kind === "strike") {
      out += `<del>${escHtml(tok.text)}</del>`;
    } else if (tok.kind === "highlight") {
      out += `<mark>${escHtml(tok.text)}</mark>`;
    } else if (tok.kind === "code") {
      out += `<code>${escHtml(tok.text)}</code>`;
    } else if (tok.kind === "math") {
      out += `<span class="math-inline">${renderMathHtml(tok.expr)}</span>`;
    } else if (tok.kind === "footnote") {
      out += `<sup><a href="#fn-${escHtml(tok.id)}">[${escHtml(tok.id)}]</a></sup>`;
    } else if (tok.kind === "tag") {
      out += `<span class="tag">#${escHtml(tok.tag)}</span>`;
    } else if (tok.kind === "image") {
      out += `<img src="${escHtml(tok.src)}" alt="${escHtml(tok.alt)}" />`;
    } else if (tok.kind === "link") {
      out += `<a href="${escHtml(tok.href)}" target="_blank" rel="noreferrer">${escHtml(tok.label)}</a>`;
    } else if (tok.kind === "autolink") {
      out += `<a href="${escHtml(tok.href)}" target="_blank" rel="noreferrer">${escHtml(tok.href)}</a>`;
    } else if (tok.kind === "wikilink" || tok.kind === "transclusion") {
      const label = tok.kind === "transclusion" ? tok.alias : tok.label;
      out += `<span class="wikilink">${escHtml(label)}</span>`;
    } else {
      out += escHtml(tok.text);
    }
  }
  return out;
}

export function buildNodeMarkdownExport(node: TrackrNode): string {
  const cleanNode: TrackrNode = {
    ...node,
    body_md: stripAllEmbedMarkers(node.body_md),
  };
  return nodeToMarkdownWithFrontmatter(cleanNode);
}

export function buildNodeHtmlExport(node: TrackrNode): string {
  const cleanBody = stripAllEmbedMarkers(node.body_md);
  const blocks = parseMarkdownBlocks(cleanBody);
  const visibleProps = Object.entries(node.props ?? {}).filter(
    ([k, v]) =>
      !k.startsWith("_") &&
      k !== "icon" &&
      k !== "full_width" &&
      k !== "layout_locked" &&
      String(v).trim() !== "",
  );

  let bodyHtml = "";
  for (const blk of blocks) {
    if (blk.kind === "heading") {
      const tag = `h${Math.min(6, Math.max(1, blk.level))}`;
      bodyHtml += `<${tag} id="${escHtml(blk.slug)}">${renderInlineHtml(blk.text)}</${tag}>\n`;
    } else if (blk.kind === "task") {
      const mark = blk.checked ? "&#9745;" : "&#9744;";
      const cls = blk.checked ? "task done" : "task";
      bodyHtml += `<div class="${cls}" style="padding-left:${blk.indent * 20}px"><span>${mark}</span> <span>${renderInlineHtml(blk.text)}</span></div>\n`;
    } else if (blk.kind === "bullet") {
      bodyHtml += `<div class="bullet" style="padding-left:${blk.indent * 20}px"><span class="dot">•</span> <span>${renderInlineHtml(blk.text)}</span></div>\n`;
    } else if (blk.kind === "ordered") {
      bodyHtml += `<div class="ordered" style="padding-left:${blk.indent * 20}px"><span class="num">${escHtml(blk.num)}.</span> <span>${renderInlineHtml(blk.text)}</span></div>\n`;
    } else if (blk.kind === "callout") {
      const inner = blk.lines.map((l) => `<div>${renderInlineHtml(l)}</div>`).join("");
      bodyHtml += `<div class="callout callout-${escHtml(blk.tone)}"><div class="callout-title">${escHtml(blk.icon)} ${escHtml(blk.title)}</div><div class="callout-body">${inner}</div></div>\n`;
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
              t.kind === "plain" ? escHtml(t.text) : `<span class="tok-${t.kind}">${escHtml(t.text)}</span>`,
            )
            .join(""),
        )
        .join("\n");
      bodyHtml += `<pre>${blk.lang ? `<div class="code-lang">${escHtml(blk.lang)}</div>` : ""}<code>${linesHtml}</code></pre>\n`;
    } else if (blk.kind === "footnotes") {
      const items = blk.defs
        .map((d) => `<div id="fn-${escHtml(d.id)}" class="fn-item"><strong>[${escHtml(d.id)}]</strong> ${renderInlineHtml(d.text)}</div>`)
        .join("");
      bodyHtml += `<section class="footnotes"><h4>Footnotes</h4>${items}</section>\n`;
    } else if (blk.kind === "transclusion") {
      bodyHtml += `<div class="transclusion">¶ ${escHtml(blk.alias)}</div>\n`;
    } else if (blk.kind === "hr") {
      bodyHtml += `<hr />\n`;
    } else if (blk.kind === "para") {
      bodyHtml += `<p>${renderInlineHtml(blk.text)}</p>\n`;
    }
  }

  const propsHtml =
    visibleProps.length > 0
      ? `<table class="props-table"><tbody>${visibleProps
          .map(
            ([k, v]) =>
              `<tr><th>${escHtml(k)}</th><td>${escHtml(String(v))}</td></tr>`,
          )
          .join("")}</tbody></table>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escHtml(node.title)}</title>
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
  <h1 class="doc-title">${escHtml(node.title)}</h1>
  ${propsHtml}
  ${bodyHtml}
</main>
</body>
</html>`;
}

export function downloadNodeMarkdown(node: TrackrNode): void {
  triggerTextDownload(safeFilename(node.title, "md"), buildNodeMarkdownExport(node), "text/markdown;charset=utf-8");
}

export function downloadNodeHtml(node: TrackrNode): void {
  triggerTextDownload(safeFilename(node.title, "html"), buildNodeHtmlExport(node), "text/html;charset=utf-8");
}

export function printNodeAsPdf(node: TrackrNode): void {
  const html = buildNodeHtmlExport(node);
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  window.setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        iframe.remove();
      }, 1000);
    }
  }, 120);
}
