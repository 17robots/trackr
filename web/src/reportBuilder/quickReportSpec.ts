import { parseFlatDcf, type ModelForm, type PageBlock, type TrackrNode } from "../api";
import type { ReportKind } from "../reports";
import {
  buildReportBlueprint,
  discoverSourceFields,
  makeStudioId,
  type ReportBlueprintId,
  type ReportDocBlock,
  type ReportDocSpec,
  type ReportTableColumn,
} from "../reportStudio";

export type QuickReportTemplateId = "summary" | "invoice" | "timesheet" | "digest";

export interface QuickReportTemplateMeta {
  id: QuickReportTemplateId;
  icon: string;
  label: string;
  description: string;
  defaultName: string;
  defaultKind: ReportKind;
  blueprint: ReportBlueprintId;
}

export const QUICK_REPORT_TEMPLATES: QuickReportTemplateMeta[] = [
  {
    id: "summary",
    icon: "Σ",
    label: "Summary Table",
    description: "Clean data table with automatic counts and totals",
    defaultName: "Summary Report",
    defaultKind: "pdf",
    blueprint: "report",
  },
  {
    id: "invoice",
    icon: "▣",
    label: "Invoice",
    description: "Line items, subtotal, tax & grand total",
    defaultName: "Invoice",
    defaultKind: "pdf",
    blueprint: "invoice",
  },
  {
    id: "timesheet",
    icon: "⊞",
    label: "Work Log",
    description: "Date-filtered entries with total hours or counts",
    defaultName: "Work Log",
    defaultKind: "pdf",
    blueprint: "timesheet",
  },
  {
    id: "digest",
    icon: "☰",
    label: "Notes Digest",
    description: "Readable list of pages with optional full note bodies",
    defaultName: "Notes Digest",
    defaultKind: "pdf",
    blueprint: "blank",
  },
];

export interface QuickReportOptions {
  templateId: QuickReportTemplateId;
  name: string;
  collectionBlockId?: number;
  selectedColumns: string[];
  filterField?: string;
  filterValue?: string;
  includeBodies?: boolean;
  askDateRange?: boolean;
  dateField?: string;
}

function guessFormatForField(field: string): "text" | "number" | "currency" | "date" {
  const f = field.toLowerCase();
  if (/price|cost|budget|amount|rate|total|fee|salary|revenue/.test(f)) return "currency";
  if (/date|due|when|updated_at|created_at|deadline/.test(f)) return "date";
  if (/hour|qty|quantity|count|score|rating|progress|units|days/.test(f)) return "number";
  return "text";
}

function prettyLabel(field: string): string {
  if (field === "title") return "Title";
  if (field === "updated_at") return "Updated";
  return field
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Generates a ready-to-render ReportDocSpec from the 3-step Quick Report Wizard
 * choices so users can build polished PDF/HTML/Markdown/CSV/JSON reports in seconds
 * without touching formulas or raw block specs (and still hand off to Studio anytime).
 */
export function buildQuickReportSpec(
  opts: QuickReportOptions,
  container: TrackrNode,
  allBlocks: PageBlock[],
  allNodes: TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
): ReportDocSpec {
  const tpl =
    QUICK_REPORT_TEMPLATES.find((t) => t.id === opts.templateId) ?? QUICK_REPORT_TEMPLATES[0];
  const built = buildReportBlueprint(
    tpl.blueprint,
    container,
    allBlocks,
    allNodes,
    formsByModel,
  );
  const spec = JSON.parse(JSON.stringify(built.spec)) as ReportDocSpec;

  const chosenBlock = opts.collectionBlockId
    ? allBlocks.find((b) => b.id === opts.collectionBlockId && b.kind === "collection")
    : undefined;
  const chosenTag = chosenBlock
    ? (parseFlatDcf(chosenBlock.config_dcf).collection_tag || "").trim()
    : undefined;

  const primarySource = spec.sources[0];
  if (primarySource) {
    if (chosenBlock) {
      primarySource.collectionBlockId = chosenBlock.id;
      primarySource.collectionTag = chosenTag || undefined;
    } else if (opts.collectionBlockId === 0) {
      primarySource.collectionBlockId = undefined;
      primarySource.collectionTag = undefined;
    }

    const ff = (opts.filterField || "").trim();
    const fv = (opts.filterValue || "").trim();
    let nextRules = Array.isArray(primarySource.filterRules) ? [...primarySource.filterRules] : [];
    // Clear legacy single-field properties so everything lives cleanly in filterRules.
    primarySource.dateField = undefined;
    primarySource.startDateParam = undefined;
    primarySource.endDateParam = undefined;
    primarySource.filterField = undefined;
    primarySource.filterValue = undefined;
    primarySource.filterParam = undefined;

    if (ff && fv) {
      nextRules = nextRules.filter((r) => !(r.field === ff && r.op === "is"));
      nextRules.push({ id: makeStudioId("rf"), field: ff, op: "is", value: fv });
    } else if (opts.templateId !== "invoice") {
      nextRules = nextRules.filter((r) => r.param !== "customer");
    }

    if (opts.askDateRange && opts.dateField) {
      nextRules = nextRules.filter((r) => r.param !== "start_date" && r.param !== "end_date");
      nextRules.push(
        { id: makeStudioId("rf"), field: opts.dateField, op: "gte", param: "start_date" },
        { id: makeStudioId("rf"), field: opts.dateField, op: "lte", param: "end_date" },
      );
      if (!spec.params.some((p) => p.key === "start_date")) {
        spec.params.push(
          { id: makeStudioId("p"), key: "start_date", label: "From", type: "date", defaultValue: "{{month_start}}" },
          { id: makeStudioId("p"), key: "end_date", label: "To", type: "date", defaultValue: "{{today}}" },
        );
      }
    } else if (opts.askDateRange === false) {
      nextRules = nextRules.filter((r) => r.param !== "start_date" && r.param !== "end_date");
      spec.params = spec.params.filter((p) => p.key !== "start_date" && p.key !== "end_date");
    }
    primarySource.filterRules = nextRules.length > 0 ? nextRules : undefined;
  }

  const availFields = primarySource
    ? discoverSourceFields(primarySource, container, allNodes, allBlocks, formsByModel)
    : ["title"];
  const cols = (opts.selectedColumns.length > 0 ? opts.selectedColumns : availFields.slice(0, 4)).filter(Boolean);

  if (opts.templateId === "digest") {
    const srcId = primarySource?.id ?? makeStudioId("src");
    const blocks: ReportDocBlock[] = [
      {
        id: makeStudioId("b"),
        kind: "header",
        title: opts.name.trim() || "{{report}}",
        subtitle: "{{page}} · {{today}}",
        align: "split",
        showAccentBar: true,
      },
      {
        id: makeStudioId("b"),
        kind: "items",
        heading: "Entries",
        sourceId: srcId,
        layout: "cards",
        fields: cols.filter((c) => c !== "title").join(", "),
        showBody: opts.includeBodies !== false,
        emptyText: "No pages matched this report.",
      },
    ];
    spec.blocks = blocks;
    return spec;
  }

  // Sync user-picked columns onto the first data table block (preserving formula columns like Invoice Total)
  const tableBlk = spec.blocks.find((b) => b.kind === "table");
  if (tableBlk && tableBlk.kind === "table" && opts.selectedColumns.length > 0) {
    const formulaCols = tableBlk.columns.filter((c) => c.mode === "formula");
    const fieldCols: ReportTableColumn[] = cols.map((field, idx) => {
      const fmt = guessFormatForField(field);
      const isNum = fmt === "number" || fmt === "currency";
      return {
        id: makeStudioId("col"),
        label: prettyLabel(field),
        mode: "field",
        field,
        format: fmt,
        align: isNum ? "right" : "left",
        summary: idx === 0 ? "count" : isNum ? "sum" : "none",
      };
    });
    tableBlk.columns = [...fieldCols, ...formulaCols];
  }

  return spec;
}
