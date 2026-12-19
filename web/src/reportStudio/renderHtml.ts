// The print-ready HTML (and PDF) rendering of a Studio spec.
import type { TrackrNode } from "../api";
import type { ReportDef, RenderedReportDoc } from "../reports";
import { escapeHtml } from "../escapeHtml";
import { markdownToHtml } from "../exporting";
import { renderMathHtml } from "../mathRender";
import {
  evalItemsBlockData,
  evalReportExpr,
  evalTableBlockData,
  type EvaluatedStudioContext,
  formatReportValue,
  interpolateTemplateExprs,
} from "./evaluate";
import { sanitizeReportSpec, type ReportDocSpec, type ReportMetaPair } from "./spec";

export const REPORT_BROWSER_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data: https: http: blob:;";
export const REPORT_STRICT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:;";

/** The print-ready HTML document; PDF output prints this same page. */
export function renderStudioHtml(
  out: ReportDef,
  rawSpec: ReportDocSpec,
  page: TrackrNode,
  ctx: EvaluatedStudioContext,
  baseSlug: string,
  options?: { strictCsp?: boolean },
): RenderedReportDoc {
  const { env } = ctx;
  const spec = sanitizeReportSpec(rawSpec);
  const st = spec.style;
  const pageSizeCss = `${st.pageSize === "a4" ? "A4" : st.pageSize === "legal" ? "legal" : "letter"} ${st.orientation}`;
  const marginCss = st.margins === "compact" ? "11mm" : st.margins === "wide" ? "24mm" : "17mm";
  const fontCss =
    st.fontFamily === "serif"
      ? '"Georgia", "Times New Roman", serif'
      : st.fontFamily === "mono"
        ? 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
        : '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif';
  const accent = st.accentColor;
  const cspContent = options?.strictCsp ? REPORT_STRICT_CSP : REPORT_BROWSER_CSP;

  const blocksHtml: string[] = [];
  for (const blk of spec.blocks) {
    if (blk.kind === "header") {
      const title = escapeHtml(interpolateTemplateExprs(blk.title, env));
      const subtitle = blk.subtitle ? escapeHtml(interpolateTemplateExprs(blk.subtitle, env)) : "";
      const rightTitle = blk.rightTitle ? escapeHtml(interpolateTemplateExprs(blk.rightTitle, env)) : "";
      const rightLines = (blk.rightLines ?? "")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => `<div>${escapeHtml(interpolateTemplateExprs(l, env))}</div>`)
        .join("");
      blocksHtml.push(`
        <header class="doc-header align-${blk.align}${blk.showAccentBar ? " has-accent-bar" : ""}">
          <div class="doc-header-left">
            <h1 class="doc-title">${title}</h1>
            ${subtitle ? `<div class="doc-subtitle">${subtitle}</div>` : ""}
          </div>
          ${
            rightTitle || rightLines
              ? `<div class="doc-header-right">${rightTitle ? `<div class="doc-brand">${rightTitle}</div>` : ""}${rightLines}</div>`
              : ""
          }
        </header>
      `);
    } else if (blk.kind === "meta") {
      const renderSide = (heading: string | undefined, pairs: ReportMetaPair[]) => {
        if (!heading && pairs.length === 0) return "";
        const rows = pairs
          .filter((p) => p.label.trim() || p.value.trim())
          .map(
            (p) =>
              `<div class="meta-row"><span class="meta-label">${escapeHtml(p.label)}</span><span class="meta-val">${escapeHtml(interpolateTemplateExprs(p.value, env))}</span></div>`,
          )
          .join("");
        return `<div class="meta-col">${heading ? `<div class="meta-heading">${escapeHtml(heading)}</div>` : ""}${rows}</div>`;
      };
      blocksHtml.push(`
        <section class="doc-meta-grid">
          ${renderSide(blk.leftHeading, blk.leftPairs)}
          ${renderSide(blk.rightHeading, blk.rightPairs)}
        </section>
      `);
    } else if (blk.kind === "text") {
      const heading = blk.heading
        ? `<h2 class="section-heading">${escapeHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      const body = markdownToHtml(interpolateTemplateExprs(blk.markdown, env), 1);
      blocksHtml.push(`<section class="doc-text-block">${heading}<div class="prose">${body}</div></section>`);
    } else if (blk.kind === "table") {
      const td = evalTableBlockData(blk, ctx);
      const heading = blk.heading
        ? `<h2 class="section-heading">${escapeHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      if (td.error || td.rows.length === 0) {
        const msg = td.error ? `Error: ${td.error}` : blk.emptyText || "No matching items for the selected filters.";
        blocksHtml.push(
          `<section class="doc-table-block">${heading}<div class="empty-table${td.error ? " err" : ""}">${escapeHtml(msg)}</div></section>`,
        );
      } else {
        const ths = blk.columns
          .map(
            (c, i) => `<th style="text-align:${c.align}">${escapeHtml(td.headers[i])}</th>`,
          )
          .join("");
        const trs = td.rows
          .map(
            (r) =>
              `<tr>${r.cells
                .map(
                  (cell, ci) =>
                    `<td style="text-align:${blk.columns[ci].align}">${escapeHtml(cell || "—")}</td>`,
                )
                .join("")}</tr>`,
          )
          .join("\n");
        const tfoot = td.hasSummary
          ? `<tfoot><tr>${td.summaries
              .map(
                (s, ci) =>
                  `<td style="text-align:${blk.columns[ci].align}">${escapeHtml(s)}</td>`,
              )
              .join("")}</tr></tfoot>`
          : "";
        const tblCls = [
          "studio-table",
          blk.striped ? "striped" : "",
          blk.bordered ? "bordered" : "",
          blk.compact ? "compact" : "",
        ]
          .filter(Boolean)
          .join(" ");
        blocksHtml.push(`
          <section class="doc-table-block">
            ${heading}
            <table class="${tblCls}">
              <thead><tr>${ths}</tr></thead>
              <tbody>${trs}</tbody>
              ${tfoot}
            </table>
          </section>
        `);
      }
    } else if (blk.kind === "calculations") {
      const heading = blk.heading
        ? `<h2 class="section-heading">${escapeHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      if (blk.layout === "kpis") {
        const cards = blk.rows
          .map((r) => {
            const res = ctx.calcResults[r.id];
            return `<div class="kpi-card${r.emphasize ? " emph" : ""}">
              <div class="kpi-label">${escapeHtml(r.label)}</div>
              <div class="kpi-val${res?.error ? " err" : ""}">${escapeHtml(res?.formatted ?? "0")}</div>
            </div>`;
          })
          .join("");
        blocksHtml.push(`<section class="doc-calc-block">${heading}<div class="kpi-grid">${cards}</div></section>`);
      } else {
        const rows = blk.rows
          .map((r) => {
            const res = ctx.calcResults[r.id];
            return `<div class="totals-row${r.emphasize ? " emph" : ""}">
              <span class="totals-label">${escapeHtml(r.label)}</span>
              <span class="totals-val${res?.error ? " err" : ""}">${escapeHtml(res?.formatted ?? "0")}</span>
            </div>`;
          })
          .join("");
        blocksHtml.push(`<section class="doc-calc-block">${heading}<div class="totals-box">${rows}</div></section>`);
      }
    } else if (blk.kind === "equation") {
      let evalSpan = "";
      if (blk.showEvaluated && blk.evalExpr?.trim()) {
        const r = evalReportExpr(blk.evalExpr, env);
        const formatted = r.ok
          ? formatReportValue(r.value, blk.format ?? "number", env.currencySymbol)
          : `ERR: ${r.error}`;
        evalSpan = `<span class="eq-equals">=</span><span class="eq-result${r.ok ? "" : " err"}">${escapeHtml(formatted)}</span>`;
      }
      blocksHtml.push(`
        <section class="doc-eq-block">
          ${blk.label ? `<div class="eq-label">${escapeHtml(interpolateTemplateExprs(blk.label, env))}</div>` : ""}
          <div class="eq-display">
            <span class="eq-math">${renderMathHtml(blk.math)}</span>
            ${evalSpan}
          </div>
        </section>
      `);
    } else if (blk.kind === "divider") {
      blocksHtml.push(`<div class="doc-divider style-${blk.style}"></div>`);
    } else if (blk.kind === "items") {
      const heading = blk.heading
        ? `<h2 class="section-heading">${escapeHtml(interpolateTemplateExprs(blk.heading, env))}</h2>`
        : "";
      const { rows, error } = evalItemsBlockData(blk, ctx);
      const body = error
        ? `<div class="empty-table err">${escapeHtml(`Error: ${error}`)}</div>`
        : rows.length === 0
          ? `<div class="empty-table">${escapeHtml(blk.emptyText || "No matching items.")}</div>`
          : rows
              .map((r) => {
                const fields = r.fields.length
                  ? `<div class="item-fields">${r.fields.map((f) => `<span><b>${escapeHtml(f.label)}</b> ${escapeHtml(f.value)}</span>`).join("")}</div>`
                  : "";
                const bodyHtml = r.body ? `<div class="prose">${markdownToHtml(r.body, 2)}</div>` : "";
                return `<article class="item-entry"><h3>${escapeHtml(r.title)}</h3>${fields}${bodyHtml}</article>`;
              })
              .join("\n");
      blocksHtml.push(`<section class="doc-items-block layout-${blk.layout}">${heading}<div class="item-list">${body}</div></section>`);
    }
  }

  const runningHeader = st.headerText?.trim()
    ? `<div class="running-header">${escapeHtml(interpolateTemplateExprs(st.headerText.trim(), env))}</div>`
    : "";
  const runningFooter = st.footerText?.trim()
    ? `<footer class="running-footer"><span>${escapeHtml(interpolateTemplateExprs(st.footerText.trim(), env))}</span></footer>`
    : "";
  // Printed pages get "Page N of M" in the bottom margin (CSS page-margin boxes).
  const pageNumbersCss = st.showPageNumbers
    ? `@bottom-right { content: "Page " counter(page) " of " counter(pages); font-family: ${fontCss}; font-size: 8pt; color: #6b7280; }`
    : "";

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${cspContent}" />
<title>${escapeHtml(out.name || page.title)}</title>
<style>
  @page { size: ${pageSizeCss}; margin: ${marginCss}; ${pageNumbersCss} }
  * { box-sizing: border-box; }
  :root {
    --accent: ${accent};
    --ink: #111827;
    --ink-soft: #374151;
    --muted: #6b7280;
    --line: #e5e7eb;
    --line-strong: #d1d5db;
    --tint: #f9fafb;
  }
  body {
    margin: 0;
    padding: 26px 32px 36px;
    font-family: ${fontCss};
    font-size: ${st.fontSize}pt;
    line-height: 1.5;
    color: var(--ink);
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  @media print {
    body { padding: 0; }
  }
  .page-sheet { max-width: ${st.orientation === "landscape" ? "1060px" : "800px"}; margin: 0 auto; }
  .running-header {
    font-size: 8.5pt;
    color: var(--muted);
    padding-bottom: 10px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--line);
  }
  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 20px;
    margin-bottom: 20px;
    padding-bottom: 14px;
    border-bottom: 1.5px solid var(--line);
  }
  .doc-header.has-accent-bar { border-bottom: 3px solid var(--accent); }
  .doc-header.align-center { flex-direction: column; align-items: center; text-align: center; }
  .doc-header.align-left { flex-direction: column; align-items: flex-start; }
  .doc-title {
    margin: 0;
    font-size: ${st.theme === "invoice" ? "24pt" : st.theme === "executive" ? "21pt" : "19pt"};
    font-weight: 700;
    letter-spacing: ${st.theme === "invoice" ? "0.04em" : "-0.02em"};
    color: ${st.theme === "minimal" || st.theme === "mono" ? "var(--ink)" : "var(--accent)"};
  }
  .doc-subtitle { margin-top: 4px; font-size: 10pt; color: var(--muted); }
  .doc-header-right { text-align: right; font-size: 9pt; color: var(--ink-soft); line-height: 1.5; }
  .doc-brand { font-weight: 700; font-size: 11pt; color: var(--ink); margin-bottom: 2px; }
  .section-heading {
    margin: 18px 0 8px;
    font-size: 10.5pt;
    font-weight: 700;
    text-transform: ${st.theme === "invoice" || st.theme === "executive" ? "uppercase" : "none"};
    letter-spacing: ${st.theme === "invoice" || st.theme === "executive" ? "0.05em" : "-0.01em"};
    color: ${st.theme === "minimal" ? "var(--ink)" : "var(--ink-soft)"};
  }
  .doc-meta-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 18px;
    margin: 0 0 18px;
    padding: ${st.theme === "minimal" ? "4px 0" : "12px 14px"};
    background: ${st.theme === "minimal" ? "transparent" : "var(--tint)"};
    border: ${st.theme === "minimal" ? "none" : "1px solid var(--line)"};
    border-radius: 6px;
  }
  .meta-heading {
    font-size: 8pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    margin-bottom: 6px;
  }
  .meta-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 9.5pt;
    padding: 2px 0;
  }
  .meta-label { color: var(--muted); }
  .meta-val { font-weight: 600; color: var(--ink); text-align: right; }
  .studio-table {
    width: 100%;
    border-collapse: collapse;
    margin: 6px 0 16px;
    font-size: 9.5pt;
  }
  .studio-table th {
    padding: 8px 10px;
    font-size: 8.5pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: ${st.theme === "executive" ? "#ffffff" : "var(--ink-soft)"};
    background: ${st.theme === "executive" ? "var(--accent)" : "var(--tint)"};
    border-bottom: 1.5px solid ${st.theme === "executive" ? "var(--accent)" : "var(--line-strong)"};
  }
  .studio-table td {
    padding: 8px 10px;
    border-bottom: 1px solid var(--line);
    vertical-align: top;
  }
  .studio-table.compact th, .studio-table.compact td { padding: 5px 8px; }
  .studio-table.striped tbody tr:nth-child(even) { background: var(--tint); }
  .studio-table.bordered th, .studio-table.bordered td { border: 1px solid var(--line); }
  .studio-table tfoot td {
    font-weight: 700;
    background: var(--tint);
    border-top: 1.5px solid var(--line-strong);
    border-bottom: 1.5px solid var(--line-strong);
  }
  .empty-table {
    padding: 14px;
    border: 1px dashed var(--line-strong);
    border-radius: 6px;
    color: var(--muted);
    text-align: center;
    font-size: 9.5pt;
    margin-bottom: 14px;
  }
  .totals-box {
    margin: 12px 0 16px auto;
    width: 290px;
    max-width: 100%;
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 8px 14px;
    background: var(--tint);
    page-break-inside: avoid;
  }
  .totals-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    padding: 5px 0;
    font-size: 9.5pt;
    border-bottom: 1px solid var(--line);
  }
  .totals-row:last-child { border-bottom: none; }
  .totals-row.emph {
    margin-top: 4px;
    padding-top: 8px;
    border-top: 2px solid var(--accent);
    font-size: 11.5pt;
    font-weight: 700;
    color: var(--accent);
  }
  .totals-label { color: var(--ink-soft); }
  .totals-row.emph .totals-label { color: var(--ink); }
  .totals-val { font-variant-numeric: tabular-nums; font-weight: 600; }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    gap: 10px;
    margin: 8px 0 16px;
    page-break-inside: avoid;
  }
  .kpi-card {
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: 7px;
    background: var(--tint);
  }
  .kpi-card.emph {
    border-color: var(--accent);
    background: #ffffff;
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .kpi-label { font-size: 8pt; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
  .kpi-val { margin-top: 4px; font-size: 15pt; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--ink); }
  .kpi-card.emph .kpi-val { color: var(--accent); }
  .doc-eq-block {
    margin: 12px 0 16px;
    padding: 12px 16px;
    border: 1px solid var(--line);
    border-left: 3px solid var(--accent);
    border-radius: 6px;
    background: var(--tint);
    page-break-inside: avoid;
  }
  .eq-label { font-size: 8pt; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin-bottom: 6px; }
  .eq-display {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 10px;
    font-family: "Georgia", "Times New Roman", serif;
    font-size: 12.5pt;
    color: var(--ink);
  }
  .math-frac {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    vertical-align: middle;
    margin: 0 3px;
    font-size: 0.9em;
    line-height: 1.15;
  }
  .math-num { padding: 0 4px 2px; border-bottom: 1px solid var(--ink); }
  .math-den { padding: 2px 4px 0; }
  .math-sqrt { display: inline-flex; align-items: baseline; }
  .math-rad { font-size: 1.15em; margin-right: 1px; }
  .math-over { border-top: 1px solid var(--ink); padding: 0 2px; }
  .eq-equals { color: var(--muted); font-family: ${fontCss}; font-size: 11pt; }
  .eq-result { font-family: ${fontCss}; font-weight: 700; color: var(--accent); font-size: 12pt; }
  .err { color: #dc2626 !important; }
  .doc-text-block { margin: 10px 0 14px; }
  .doc-items-block { margin: 10px 0 14px; }
  .item-list { display: flex; flex-direction: column; gap: 12px; }
  .layout-cards .item-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .item-entry { break-inside: avoid; }
  .layout-cards .item-entry { border: 1px solid var(--line); border-radius: 6px; padding: 10px 12px; }
  .layout-sections .item-entry + .item-entry { border-top: 1px solid var(--line); padding-top: 12px; }
  .item-entry h3 { margin: 0 0 4px; font-size: 1.05em; color: var(--ink); }
  .item-fields { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 0.88em; color: var(--muted); margin-bottom: 6px; }
  .item-fields b { font-weight: 600; color: var(--ink-soft); }
  .prose p { margin: 0 0 8px; color: var(--ink-soft); }
  .prose ul { margin: 4px 0 8px 18px; padding: 0; color: var(--ink-soft); }
  .prose .bullet, .prose .ordered, .prose .task { margin: 2px 0; color: var(--ink-soft); }
  .prose .task.done { color: var(--muted); text-decoration: line-through; }
  .prose blockquote { margin: 6px 0; padding-left: 10px; border-left: 3px solid var(--line-strong); color: var(--muted); }
  .prose .callout { margin: 8px 0; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--tint); }
  .prose .callout-title { font-weight: 600; margin-bottom: 2px; color: var(--ink); }
  .prose pre { padding: 8px 10px; background: var(--tint); border: 1px solid var(--line); border-radius: 6px; overflow-x: auto; }
  .prose pre .code-lang { font-size: 0.75em; color: var(--muted); margin-bottom: 4px; }
  .prose table { border-collapse: collapse; margin: 6px 0; }
  .prose th, .prose td { border: 1px solid var(--line); padding: 3px 8px; }
  .prose code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.9em;
    padding: 1px 4px;
    background: var(--tint);
    border: 1px solid var(--line);
    border-radius: 3px;
  }
  .doc-divider.style-line { height: 1px; background: var(--line); margin: 14px 0; }
  .doc-divider.style-dashed { border-top: 1px dashed var(--line-strong); margin: 14px 0; }
  .doc-divider.style-space { height: 18px; }
  .running-footer {
    margin-top: 26px;
    padding-top: 10px;
    border-top: 1px solid var(--line);
    display: flex;
    justify-content: space-between;
    font-size: 8.5pt;
    color: var(--muted);
  }
</style>
</head>
<body>
  <div class="page-sheet">
    ${runningHeader}
    ${blocksHtml.join("\n")}
    ${runningFooter}
  </div>
</body>
</html>`;

  return {
    content: html,
    mime: "text/html;charset=utf-8",
    ext: "html",
    filename: `${baseSlug}.html`,
    itemCount: ctx.totalRows,
  };
}
