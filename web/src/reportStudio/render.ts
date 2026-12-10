// Renders an evaluated Studio spec to JSON, CSV or Markdown; HTML and PDF go to renderHtml.ts.
import type { PageBlock, ModelForm, TrackrNode } from "../api";
import type { ReportDef, RenderedReportDoc } from "../reports";
import { csvCell, slugify } from "../exporting";
import {
  evalItemsBlockData,
  evalReportExpr,
  evalTableBlockData,
  evaluateStudioSpec,
  formatReportValue,
  interpolateTemplateExprs,
  rawReportValue,
} from "./evaluate";
import { renderStudioHtml } from "./renderHtml";
import {
  type ReportDocBlock,
  type ReportDocSpec,
  type ReportRuntimeParams,
  resolveDefaultRuntimeParams,
} from "./spec";

export function renderStudioDocument(
  out: ReportDef,
  spec: ReportDocSpec,
  page: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
  runtimeParams?: ReportRuntimeParams,
  formsByModel?: Record<string, ModelForm>,
): RenderedReportDoc {
  const ctx = evaluateStudioSpec(spec, out.name, page, allNodes, allBlocks, runtimeParams, formsByModel);
  const { env } = ctx;
  const baseSlug = slugify(out.name, slugify(page.title, "report"));

  // JSON export of the dynamic studio output
  if (out.kind === "json") {
    const tables = spec.blocks
      .filter((b): b is Extract<ReportDocBlock, { kind: "table" }> => b.kind === "table")
      .map((b) => {
        const td = evalTableBlockData(b, ctx);
        return {
          heading: b.heading || "Table",
          ...(td.error ? { error: td.error } : {}),
          columns: td.headers,
          rows: td.rows.map((r) =>
            Object.fromEntries(td.headers.map((h, i) => [h, r.rawVals[i]])),
          ),
          summary: td.hasSummary
            ? Object.fromEntries(td.headers.map((h, i) => [h, td.summaries[i]]))
            : undefined,
        };
      });
    const itemLists = spec.blocks
      .filter((b): b is Extract<ReportDocBlock, { kind: "items" }> => b.kind === "items")
      .map((b) => {
        const data = evalItemsBlockData(b, ctx);
        return {
          heading: b.heading || "Items",
          ...(data.error ? { error: data.error } : {}),
          items: data.rows.map((r) => ({
            title: r.title,
            fields: Object.fromEntries(r.fields.map((f) => [f.label, f.value])),
            ...(b.showBody ? { body: r.body } : {}),
          })),
        };
      });
    const calculations = Object.fromEntries(
      spec.blocks
        .filter((b): b is Extract<ReportDocBlock, { kind: "calculations" }> => b.kind === "calculations")
        .flatMap((b) =>
          b.rows.map((r) => [
            r.key || r.label,
            { label: r.label, value: ctx.calcResults[r.id]?.value, formatted: ctx.calcResults[r.id]?.formatted },
          ]),
        ),
    );
    return {
      content: JSON.stringify(
        {
          report: out.name,
          page: page.title,
          generated_at: new Date().toISOString(),
          params: runtimeParams ?? resolveDefaultRuntimeParams(spec),
          tables,
          items: itemLists.length > 0 ? itemLists : undefined,
          calculations,
        },
        null,
        2,
      ),
      mime: "application/json;charset=utf-8",
      ext: "json",
      filename: `${baseSlug}.json`,
      itemCount: ctx.totalRows,
    };
  }

  // CSV export (exports the primary table block with calculated columns!)
  if (out.kind === "csv") {
    const firstTable = spec.blocks.find(
      (b): b is Extract<ReportDocBlock, { kind: "table" }> => b.kind === "table",
    );
    if (firstTable) {
      const td = evalTableBlockData(firstTable, ctx);
      const sym = ctx.env.currencySymbol;
      // Spreadsheets get plain numbers ("1234.5"), not display text ("$1,234.50").
      const lines = [td.headers.map(csvCell).join(",")];
      for (const r of td.rows) {
        lines.push(r.rawVals.map((v, ci) => csvCell(rawReportValue(v, firstTable.columns[ci].format, sym))).join(","));
      }
      if (td.hasSummary) lines.push(td.rawSummaries.map(csvCell).join(","));
      return {
        content: td.error ? `Error: ${td.error}` : lines.join("\n"),
        mime: "text/csv;charset=utf-8",
        ext: "csv",
        filename: `${baseSlug}.csv`,
        itemCount: td.rows.length,
      };
    }
    const firstItems = spec.blocks.find((b): b is Extract<ReportDocBlock, { kind: "items" }> => b.kind === "items");
    if (firstItems) {
      const { rows, error } = evalItemsBlockData(firstItems, ctx);
      if (error) {
        return { content: `Error: ${error}`, mime: "text/csv;charset=utf-8", ext: "csv", filename: `${baseSlug}.csv`, itemCount: 0 };
      }
      const cols: string[] = [];
      for (const r of rows) for (const f of r.fields) if (!cols.includes(f.label)) cols.push(f.label);
      const head = ["title", ...cols, ...(firstItems.showBody ? ["body"] : [])];
      const lines = [head.map(csvCell).join(",")];
      for (const r of rows) {
        const byLabel = Object.fromEntries(r.fields.map((f) => [f.label, f.value]));
        lines.push([r.title, ...cols.map((c) => byLabel[c] ?? ""), ...(firstItems.showBody ? [r.body] : [])].map(csvCell).join(","));
      }
      return { content: lines.join("\n"), mime: "text/csv;charset=utf-8", ext: "csv", filename: `${baseSlug}.csv`, itemCount: rows.length };
    }
    return {
      content: "No table block configured",
      mime: "text/csv;charset=utf-8",
      ext: "csv",
      filename: `${baseSlug}.csv`,
      itemCount: 0,
    };
  }

  // Markdown export
  if (out.kind === "markdown") {
    const parts: string[] = [];
    for (const blk of spec.blocks) {
      if (blk.kind === "header") {
        parts.push(`# ${interpolateTemplateExprs(blk.title, env)}`);
        if (blk.subtitle) parts.push(`_${interpolateTemplateExprs(blk.subtitle, env)}_`);
        parts.push("");
      } else if (blk.kind === "meta") {
        for (const p of [...blk.leftPairs, ...blk.rightPairs]) {
          parts.push(`- **${p.label}:** ${interpolateTemplateExprs(p.value, env)}`);
        }
        parts.push("");
      } else if (blk.kind === "text") {
        if (blk.heading) parts.push(`## ${interpolateTemplateExprs(blk.heading, env)}`);
        parts.push(interpolateTemplateExprs(blk.markdown, env), "");
      } else if (blk.kind === "table") {
        if (blk.heading) parts.push(`## ${interpolateTemplateExprs(blk.heading, env)}`);
        const td = evalTableBlockData(blk, ctx);
        if (td.error) {
          parts.push(`_Error: ${td.error}_`, "");
          continue;
        }
        const c = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
        parts.push(`| ${td.headers.map(c).join(" | ")} |`);
        parts.push(`| ${td.headers.map(() => "---").join(" | ")} |`);
        for (const r of td.rows) parts.push(`| ${r.cells.map(c).join(" | ")} |`);
        if (td.hasSummary) parts.push(`| ${td.summaries.map((s) => (s ? `**${c(s)}**` : "")).join(" | ")} |`);
        parts.push("");
      } else if (blk.kind === "calculations") {
        if (blk.heading) parts.push(`## ${interpolateTemplateExprs(blk.heading, env)}`);
        for (const r of blk.rows) {
          const val = ctx.calcResults[r.id]?.formatted ?? "";
          parts.push(r.emphasize ? `- **${r.label}: ${val}**` : `- ${r.label}: ${val}`);
        }
        parts.push("");
      } else if (blk.kind === "equation") {
        const evalTxt =
          blk.showEvaluated && blk.evalExpr
            ? (() => {
                const r = evalReportExpr(blk.evalExpr, env);
                return r.ok
                  ? ` = ${formatReportValue(r.value, blk.format ?? "number", env.currencySymbol)}`
                  : "";
              })()
            : "";
        parts.push(`> **${blk.label || "Formula"}:** \`${blk.math}${evalTxt}\``, "");
      } else if (blk.kind === "divider") {
        parts.push("---", "");
      } else if (blk.kind === "items") {
        if (blk.heading) parts.push(`## ${interpolateTemplateExprs(blk.heading, env)}`, "");
        const { rows, error } = evalItemsBlockData(blk, ctx);
        if (error) parts.push(`_Error: ${error}_`, "");
        else if (rows.length === 0) parts.push(`_${blk.emptyText || "No matching items."}_`, "");
        for (const r of rows) {
          parts.push(`### ${r.title}`);
          for (const f of r.fields) parts.push(`- **${f.label}:** ${f.value}`);
          if (r.body) parts.push("", r.body);
          parts.push("");
        }
      }
    }
    return {
      content: parts.join("\n"),
      mime: "text/markdown;charset=utf-8",
      ext: "md",
      filename: `${baseSlug}.md`,
      itemCount: ctx.totalRows,
    };
  }
  return renderStudioHtml(out, spec, page, ctx, baseSlug);
}
