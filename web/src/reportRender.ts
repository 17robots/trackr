/*
 * Rendering a saved report without a browser, for the server's
 * generate_report automation step. The server writes a ReportRenderInput to a
 * file and runs web/scripts/render-report.ts on it through bun; this module is
 * the part that runs the same Studio renderer the app uses.
 */
import {
  templateCollectionId,
  isTrashedNode,
  resolveModelsForScope,
  type PageBlock,
  type Model,
  type ModelForm,
  type TrackrNode,
} from "./api";
import { renderReportDocument } from "./reportRunner";
import { parseReportBlock, type RenderedReportDoc } from "./reports";

export interface ReportRenderInput {
  reportId: number;
  /** Param values by key; a missing or empty value means the param's default. */
  params: Record<string, string>;
  /** Wanted filename; empty = the report's own. */
  filename?: string;
  nodes: TrackrNode[];
  blocks: PageBlock[];
  models: Model[];
  forms: { modelId: number; form: ModelForm }[];
}

export type ReportRenderOutput =
  | {
      ok: true;
      /** The report's format; "pdf" renders print-ready HTML that render-report.ts then prints. */
      kind: string;
      filename: string;
      mime: string;
      ext: string;
      content: string;
      /** "base64" when content is binary (a printed PDF); absent for text. */
      encoding?: "base64";
      /** Something the run log should say about the file, such as a PDF made as HTML. */
      note?: string;
      itemCount: number;
    }
  | { ok: false; error: string };

/**
 * The filename for a rendered report: `wanted` when given, with the report's
 * extension added unless it already ends with one; else the report's own.
 */
export function reportFilename(wanted: string | undefined, rendered: Pick<RenderedReportDoc, "filename" | "ext">): string {
  const name = (wanted ?? "").trim().replace(/[\\/]+/g, "-");
  if (!name) return rendered.filename;
  return name.toLowerCase().endsWith(`.${rendered.ext}`) ? name : `${name}.${rendered.ext}`;
}

/** The nodes the app works with: no trashed nodes and no templates of deleted collections. */
function liveNodes(nodes: TrackrNode[], blocks: PageBlock[]): TrackrNode[] {
  const blockIds = new Set(blocks.map((b) => b.id));
  return nodes.filter((n) => {
    if (isTrashedNode(n)) return false;
    const tpl = templateCollectionId(n);
    return tpl === null || blockIds.has(tpl);
  });
}

/** Model forms visible from a container, by model name, as the app resolves them. */
function formsForScope(input: ReportRenderInput, scopeId: number, byId: Map<number, TrackrNode>): Record<string, ModelForm> {
  const formById = new Map(input.forms.map((f) => [f.modelId, f.form]));
  const out: Record<string, ModelForm> = {};
  for (const m of resolveModelsForScope(input.models, scopeId, byId)) {
    const f = formById.get(m.id);
    if (f) out[m.name] = f;
  }
  return out;
}

export function renderReportInput(input: ReportRenderInput): ReportRenderOutput {
  const block = input.blocks.find((b) => b.id === input.reportId);
  if (!block) return { ok: false, error: "the report no longer exists" };
  const report = parseReportBlock(block);
  if (!report) return { ok: false, error: "that block is not a report" };
  const nodes = liveNodes(input.nodes, input.blocks);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const container = byId.get(report.containerId);
  if (!container) return { ok: false, error: "the report's page no longer exists" };
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.params ?? {})) {
    if (typeof v === "string") {
      // Preserve explicit empty-string overrides ("") so cleared select/filter params
      // (e.g. "All") override defaultValue instead of silently re-applying it.
      if (v === "") params[k] = "";
      else if (v.trim() !== "") params[k] = v;
    }
  }
  const rendered = renderReportDocument(report, container, nodes, input.blocks, params, formsForScope(input, container.id, byId));
  return {
    ok: true,
    kind: report.kind,
    filename: reportFilename(input.filename, rendered),
    mime: rendered.mime,
    ext: rendered.ext,
    content: rendered.content,
    itemCount: rendered.itemCount,
  };
}
