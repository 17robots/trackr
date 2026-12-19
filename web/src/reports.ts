import {
  encodeFlatDcf,
  parseFlatDcf,
  type PageBlock,
  type PropValue,
} from "./api";
import { defaultReportSpec, sanitizeReportSpec, type ReportDocSpec } from "./reportStudio/spec";
import { parseCsvMatrix } from "./vaultTransfer";

/* ============================================================================
 * Reports: a page's saved documents (block kind "report"), rendered by
 * the Report Studio (reportStudio.ts). Also the paste importer and the quick
 * container export.
 * ============================================================================ */

/** The format a report is produced in; "pdf" prints the HTML page. */
export type ReportKind = "pdf" | "html" | "markdown" | "csv" | "json";

export interface ReportDef {
  id: number; // PageBlock.id (kind = "report")
  containerId: number;
  name: string;
  kind: ReportKind;
  /** The Studio document. The vault's sweep at open gave older (v1) reports theirs. */
  docSpec: ReportDocSpec;
}

export const REPORT_KIND_META: Record<ReportKind, { label: string; shortLabel: string; icon: string }> = {
  pdf: { label: "PDF (print)", shortLabel: "PDF", icon: "¶" },
  html: { label: "HTML page", shortLabel: "HTML", icon: "▤" },
  markdown: { label: "Markdown", shortLabel: "Markdown", icon: "≡" },
  csv: { label: "CSV spreadsheet", shortLabel: "CSV", icon: "⊞" },
  json: { label: "JSON", shortLabel: "JSON", icon: "◇" },
};

/* --- Parsers & Encoders --- */

const REPORT_KINDS: ReportKind[] = ["pdf", "html", "markdown", "csv", "json"];

export function isReportBlock(block: PageBlock): boolean {
  return block.kind === "report";
}

/** A report block's stored JSON. */
export function reportJsonOf(cfg: Record<string, string>): string {
  return cfg.report_json || "";
}

/** The report a button runs, or 0. */
export function reportIdOfButton(cfg: Record<string, string>): number {
  if (cfg.action !== "report") return 0;
  return Number(cfg.report_id || 0);
}

const FORBIDDEN_PROP_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** A report block, or null for anything else. */
export function parseReportBlock(block: PageBlock): ReportDef | null {
  if (!isReportBlock(block)) return null;
  const cfg = parseFlatDcf(block.config_dcf);
  const raw = reportJsonOf(cfg);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<ReportDef>;
    if (!p.kind || !REPORT_KINDS.includes(p.kind)) return null;
    return {
      id: block.id,
      containerId: block.container_id,
      name: p.name || cfg.title || "Untitled report",
      kind: p.kind,
      docSpec: p.docSpec?.version === 2 ? sanitizeReportSpec(p.docSpec) : defaultReportSpec(),
    };
  } catch {
    return null;
  }
}

/** Saves the Studio document. */
export function encodeReportConfig(def: Omit<ReportDef, "id" | "containerId">): string {
  return encodeFlatDcf({
    title: def.name,
    report_json: JSON.stringify({ name: def.name, kind: def.kind, docSpec: def.docSpec }),
  });
}

/* --- Live Import Helpers (CSV & JSON) --- */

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
          FORBIDDEN_PROP_KEYS.has(k) ||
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

  // 2. CSV (first row headers; RFC-4180 via vaultTransfer.parseCsvMatrix)
  const matrix = parseCsvMatrix(trimmed);
  if (matrix.length < 2) return [];
  const headers = matrix[0].map((h) => h.trim());
  const titleIdx = headers.findIndex((h) =>
    ["title", "name", "item", "task", "subject"].includes(h.toLowerCase()),
  );
  const bodyIdx = headers.findIndex((h) =>
    ["body", "body_md", "notes", "description"].includes(h.toLowerCase()),
  );
  const useTitleIdx = titleIdx >= 0 ? titleIdx : 0;

  const entries: ImportedEntry[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    const title = (cells[useTitleIdx] ?? "").trim();
    if (!title) continue;
    const body_md = bodyIdx >= 0 ? (cells[bodyIdx] ?? "") : "";
    const props: Record<string, PropValue> = {};
    for (let c = 0; c < headers.length; c++) {
      if (c === useTitleIdx || c === bodyIdx) continue;
      const key = headers[c];
      const val = (cells[c] ?? "").trim();
      if (!key || FORBIDDEN_PROP_KEYS.has(key) || val === "") continue;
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
