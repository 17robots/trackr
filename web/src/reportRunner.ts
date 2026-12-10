import type { PageBlock, ModelForm, TrackrNode } from "./api";
import { downloadFile, printHtml } from "./exporting";
import { renderStudioDocument, specForReport, type ReportRuntimeParams } from "./reportStudio";
import type { ReportDef, RenderedReportDoc } from "./reports";

/* --- Running a report: render it, then print (PDF) or download the file --- */

/** Renders a report with the Studio; older v1 reports render through their converted spec. */
export function renderReportDocument(
  out: ReportDef,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks?: PageBlock[],
  runtimeParams?: ReportRuntimeParams,
  formsByModel?: Record<string, ModelForm>,
): RenderedReportDoc {
  return renderStudioDocument(
    out,
    specForReport(out, container, allNodes),
    container,
    allNodes,
    allBlocks ?? [],
    runtimeParams,
    formsByModel,
  );
}

export function executeDocumentReport(
  out: ReportDef,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks?: PageBlock[],
  runtimeParams?: ReportRuntimeParams,
  /** Model forms, so formula and rollup fields have values. */
  formsByModel?: Record<string, ModelForm>,
): { ok: boolean; detail: string } {
  const rendered = renderReportDocument(out, container, allNodes, allBlocks, runtimeParams, formsByModel);

  const entries = `${rendered.itemCount} ${rendered.itemCount === 1 ? "entry" : "entries"}`;
  if (out.kind === "pdf") {
    if (!printHtml(rendered.content)) return { ok: false, detail: "Browser blocked print frame" };
    return { ok: true, detail: `Opened Print / Save as PDF (${entries})` };
  }
  downloadFile(rendered.filename, rendered.content, rendered.mime);
  return { ok: true, detail: `Downloaded ${rendered.filename} (${entries})` };
}
