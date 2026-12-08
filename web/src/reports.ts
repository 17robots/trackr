import {
  encodeFlatDcf,
  isInternalPropKey,
  isTemplateNode,
  parseFlatDcf,
  type ContainerBlock,
  type PropValue,
  type TrackrNode,
} from "./api";
import type { OutputDocSpec } from "./outputStudio";

/* ============================================================================
 * Reports: a container's saved documents (block kind "output"), rendered by
 * the Report Studio (outputStudio.ts). Also the paste importer and the quick
 * container export.
 * ============================================================================ */

/** The format a report is produced in; "pdf" prints the HTML page. */
export type ContainerOutputKind = "pdf" | "html" | "markdown" | "csv" | "json";

export type OutputLayout = "table" | "cards" | "document";
export type OutputPageSize = "letter" | "a4";

export interface ContainerOutputDef {
  id: number; // ContainerBlock.id (kind = "output")
  containerId: number;
  name: string;
  kind: ContainerOutputKind;
  /** The Studio document. Reports saved before the Studio have none; see docSpecFromLegacy. */
  docSpec?: OutputDocSpec;
  // Settings of older (v1) reports, read only to convert them.
  sourceCollectionTag?: string;
  layout?: OutputLayout;
  pageSize?: OutputPageSize;
  includeBody?: boolean;
  includeProps?: string;
  headerText?: string;
  footerText?: string;
  filterField?: string;
  filterEquals?: string;
}

export const OUTPUT_KIND_META: Record<ContainerOutputKind, { label: string; shortLabel: string; icon: string }> = {
  pdf: { label: "PDF (print)", shortLabel: "PDF", icon: "¶" },
  html: { label: "HTML page", shortLabel: "HTML", icon: "▤" },
  markdown: { label: "Markdown", shortLabel: "Markdown", icon: "≡" },
  csv: { label: "CSV spreadsheet", shortLabel: "CSV", icon: "⊞" },
  json: { label: "JSON", shortLabel: "JSON", icon: "◇" },
};

/* --- Parsers & Encoders --- */

const REPORT_KINDS: ContainerOutputKind[] = ["pdf", "html", "markdown", "csv", "json"];

/** A report block, or null for anything else (including old webhook outputs, which became automations). */
export function parseOutputBlock(block: ContainerBlock): ContainerOutputDef | null {
  if (block.kind !== "output") return null;
  const cfg = parseFlatDcf(block.config_dcf);
  if (!cfg.output_json) return null;
  try {
    const p = JSON.parse(cfg.output_json) as Partial<ContainerOutputDef>;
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
export function encodeOutputConfig(def: Omit<ContainerOutputDef, "id" | "containerId">): string {
  const stored = def.docSpec ? { name: def.name, kind: def.kind, docSpec: def.docSpec } : def;
  return encodeFlatDcf({
    title: def.name,
    output_json: JSON.stringify(stored),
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
        rec.title ?? rec.name ?? rec.subject ?? rec.label ?? rec.id ?? "Imported Item",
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
      entries.push({ title: title || "Imported Item", body_md, props });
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

/* --- Live Export Helpers (JSON / CSV / Markdown) --- */

export function buildContainerExport(
  container: TrackrNode,
  allNodes: TrackrNode[],
  format: "json" | "csv" | "markdown",
): string {
  const items = allNodes.filter(
    (n) => n.parent_id === container.id && n.kind !== "container" && !isTemplateNode(n),
  );
  if (format === "json") {
    return JSON.stringify(
      {
        container: container.title,
        exported_at: new Date().toISOString(),
        count: items.length,
        items: items.map((n) => ({
          id: n.id,
          title: n.title,
          models: n.models,
          props: n.props,
          body_md: n.body_md,
          updated_at: n.updated_at,
        })),
      },
      null,
      2,
    );
  }

  if (format === "markdown") {
    const parts = [`# ${container.title}\n`];
    for (const n of items) {
      parts.push(`## ${n.title}`);
      const propLines = Object.entries(n.props)
        .filter(([k, v]) => !k.startsWith("_") && v !== "")
        .map(([k, v]) => `- **${k}:** ${String(v)}`);
      if (propLines.length > 0) parts.push(propLines.join("\n"));
      if (n.body_md.trim()) parts.push(n.body_md.trim());
      parts.push("");
    }
    return parts.join("\n");
  }

  // CSV
  const propKeys = new Set<string>();
  for (const n of items) {
    for (const k of Object.keys(n.props)) {
      if (!isInternalPropKey(k)) propKeys.add(k);
    }
  }
  const cols = ["title", ...Array.from(propKeys), "body_md"];
  const esc = (v: string) =>
    v.includes(",") || v.includes('"') || v.includes("\n")
      ? `"${v.replace(/"/g, '""')}"`
      : v;
  const rows = [cols.map(esc).join(",")];
  for (const n of items) {
    rows.push(
      cols
        .map((c) => {
          if (c === "title") return esc(n.title);
          if (c === "body_md") return esc(n.body_md);
          return esc(String(n.props[c] ?? ""));
        })
        .join(","),
    );
  }
  return rows.join("\n");
}

export interface RenderedOutputDoc {
  content: string;
  mime: string;
  ext: string;
  filename: string;
  itemCount: number;
}
