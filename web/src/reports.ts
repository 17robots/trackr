import {
  encodeFlatDcf,
  parseFlatDcf,
  type ContainerBlock,
  type PropValue,
} from "./api";
import type { ReportDocSpec } from "./reportStudio";

/* ============================================================================
 * Reports: a page's saved documents (block kind "report"), rendered by
 * the Report Studio (reportStudio.ts). Also the paste importer and the quick
 * container export.
 * ============================================================================ */

/** The format a report is produced in; "pdf" prints the HTML page. */
export type ContainerReportKind = "pdf" | "html" | "markdown" | "csv" | "json";

export type ReportLayout = "table" | "cards" | "document";
export type ReportPageSize = "letter" | "a4";

export interface ContainerReportDef {
  id: number; // ContainerBlock.id (kind = "report")
  containerId: number;
  name: string;
  kind: ContainerReportKind;
  /** The Studio document. Reports saved before the Studio have none; see docSpecFromLegacy. */
  docSpec?: ReportDocSpec;
  // Settings of older (v1) reports, read only to convert them.
  sourceCollectionTag?: string;
  layout?: ReportLayout;
  pageSize?: ReportPageSize;
  includeBody?: boolean;
  includeProps?: string;
  headerText?: string;
  footerText?: string;
  filterField?: string;
  filterEquals?: string;
}

export const REPORT_KIND_META: Record<ContainerReportKind, { label: string; shortLabel: string; icon: string }> = {
  pdf: { label: "PDF (print)", shortLabel: "PDF", icon: "¶" },
  html: { label: "HTML page", shortLabel: "HTML", icon: "▤" },
  markdown: { label: "Markdown", shortLabel: "Markdown", icon: "≡" },
  csv: { label: "CSV spreadsheet", shortLabel: "CSV", icon: "⊞" },
  json: { label: "JSON", shortLabel: "JSON", icon: "◇" },
};

/* --- Parsers & Encoders --- */

const REPORT_KINDS: ContainerReportKind[] = ["pdf", "html", "markdown", "csv", "json"];

/**
 * Whether a block is a report. Reports were "output" blocks (with output_json)
 * before migration 4; a synced device or older client may still send those.
 */
export function isReportBlock(block: ContainerBlock): boolean {
  return block.kind === "report" || block.kind === "output";
}

/** A report block's stored JSON, under its current or older key. */
export function reportJsonOf(cfg: Record<string, string>): string {
  return cfg.report_json || cfg.output_json || "";
}

/** The report a button runs, or 0. Buttons said action = output and output_id before migration 4. */
export function reportIdOfButton(cfg: Record<string, string>): number {
  if (cfg.action !== "report" && cfg.action !== "output") return 0;
  return Number(cfg.report_id || cfg.output_id || 0);
}

/** A report block, or null for anything else (including old webhook outputs, which became automations). */
export function parseReportBlock(block: ContainerBlock): ContainerReportDef | null {
  if (!isReportBlock(block)) return null;
  const cfg = parseFlatDcf(block.config_dcf);
  const raw = reportJsonOf(cfg);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<ContainerReportDef>;
    if (!p.kind || !REPORT_KINDS.includes(p.kind)) return null;
    return {
      id: block.id,
      containerId: block.container_id,
      name: p.name || cfg.title || "Untitled report",
      kind: p.kind,
      docSpec: p.docSpec && p.docSpec.version === 2 ? p.docSpec : undefined,
      sourceCollectionTag: p.sourceCollectionTag || "",
      layout: p.layout === "cards" || p.layout === "document" ? p.layout : "table",
      pageSize: p.pageSize === "a4" ? "a4" : "letter",
      includeBody: p.includeBody !== false,
      includeProps: p.includeProps || "",
      headerText: p.headerText || "",
      footerText: p.footerText || "",
      filterField: p.filterField || "",
      filterEquals: p.filterEquals || "",
    };
  } catch {
    return null;
  }
}

/** Saves the Studio document; the older v1 settings are dropped once a spec exists. */
export function encodeReportConfig(def: Omit<ContainerReportDef, "id" | "containerId">): string {
  const stored = def.docSpec ? { name: def.name, kind: def.kind, docSpec: def.docSpec } : def;
  return encodeFlatDcf({
    title: def.name,
    report_json: JSON.stringify(stored),
  });
}

/* --- Live Import Helpers (CSV & JSON) --- */

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export interface ImportedEntry {
  title: string;
  body_md: string;
  props: Record<string, PropValue>;
}

export function parseBulkImportText(raw: string): ImportedEntry[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // 1. JSON array or single JSON object
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed) as unknown;
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const entries: ImportedEntry[] = [];
    for (const item of arr) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const title = String(
        rec.title ?? rec.name ?? rec.subject ?? rec.label ?? rec.id ?? "Imported Page",
      ).trim();
      const body_md = String(rec.body_md ?? rec.body ?? rec.description ?? rec.notes ?? "");
      const props: Record<string, PropValue> = {};
      for (const [k, v] of Object.entries(rec)) {
        if (
          k === "title" ||
          k === "name" ||
          k === "body_md" ||
          k === "body" ||
          k === "description" ||
          k === "notes"
        ) {
          continue;
        }
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
          props[k] = v;
        } else if (Array.isArray(v)) {
          props[k] = v
            .map((x) => (typeof x === "object" && x && "name" in x ? String((x as { name: unknown }).name) : String(x)))
            .join(", ");
        }
      }
      entries.push({ title: title || "Imported Page", body_md, props });
    }
    return entries;
  }

  // 2. CSV (first line headers)
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]);
  const titleIdx = headers.findIndex((h) =>
    ["title", "name", "item", "task", "subject"].includes(h.toLowerCase()),
  );
  const bodyIdx = headers.findIndex((h) =>
    ["body", "body_md", "notes", "description"].includes(h.toLowerCase()),
  );
  const useTitleIdx = titleIdx >= 0 ? titleIdx : 0;

  const entries: ImportedEntry[] = [];
  for (let r = 1; r < lines.length; r++) {
    const cells = splitCsvLine(lines[r]);
    const title = (cells[useTitleIdx] ?? "").trim();
    if (!title) continue;
    const body_md = bodyIdx >= 0 ? (cells[bodyIdx] ?? "") : "";
    const props: Record<string, PropValue> = {};
    for (let c = 0; c < headers.length; c++) {
      if (c === useTitleIdx || c === bodyIdx) continue;
      const key = headers[c].trim();
      const val = (cells[c] ?? "").trim();
      if (!key || val === "") continue;
      if (val === "true") props[key] = true;
      else if (val === "false") props[key] = false;
      else if (/^-?\d+(\.\d+)?$/.test(val)) props[key] = Number(val);
      else props[key] = val;
    }
    entries.push({ title, body_md, props });
  }
  return entries;
}

export interface RenderedReportDoc {
  content: string;
  mime: string;
  ext: string;
  filename: string;
  itemCount: number;
}
