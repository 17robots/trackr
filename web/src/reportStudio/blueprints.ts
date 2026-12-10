// Converts older v1 reports to Studio specs, and builds the starter blueprints.
import {
  isInternalPropKey,
  parseFlatDcf,
  type PageBlock,
  type ModelForm,
  type TrackrNode,
} from "../api";
import type { ReportDef, ReportKind } from "../reports";
import { listsInUntaggedCollection } from "../pageView";
import { discoverSourceFields } from "./evaluate";
import {
  defaultDocStyle,
  makeStudioId,
  type ReportDataSource,
  type ReportDocBlock,
  type ReportDocSpec,
  type ReportTableColumn,
  type ReportValueFormat,
} from "./spec";

/* ---------------- Older (v1) outputs ---------------- */

/**
 * The Studio spec equivalent to an older v1 output (layout table / cards /
 * document with optional bodies, header and footer text, a collection tag and
 * a "field is set / equals" filter). Reports always render and edit through
 * this, so opening an old output in the Studio keeps its settings.
 */
export function docSpecFromLegacy(out: ReportDef, page: TrackrNode, allNodes: TrackrNode[]): ReportDocSpec {
  const tag = out.sourceCollectionTag?.trim() ?? "";
  const src: ReportDataSource = { id: "src_items", name: "items", collectionTag: tag || undefined };
  const ff = out.filterField?.trim() ?? "";
  if (ff && out.filterEquals?.trim()) {
    src.filterField = ff;
    src.filterValue = out.filterEquals.trim();
  } else if (ff) {
    src.filterScript = `filled(prop(${JSON.stringify(ff)}))`;
  }
  const chosen = (out.includeProps ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const includeBody = out.includeBody !== false;
  const blocks: ReportDocBlock[] = [
    { id: "b_header", kind: "header", title: "{{report}}", subtitle: "{{page}} · {{count}} entries · {{today}}", align: "left", showAccentBar: true },
  ];
  if (out.headerText?.trim()) blocks.push({ id: "b_intro", kind: "text", markdown: out.headerText.trim() });
  const layout = out.layout ?? "table";
  if (layout === "table") {
    // v1 tables showed every property the items had; a Studio table lists its columns.
    let keys = chosen;
    if (keys.length === 0) {
      const seen = new Set<string>();
      for (const n of allNodes) {
        if (n.parent_id !== page.id || !listsInUntaggedCollection(n)) continue;
        if (tag && String(n.props._collection ?? "") !== tag) continue;
        for (const k of Object.keys(n.props)) if (!isInternalPropKey(k)) seen.add(k);
      }
      keys = [...seen];
    }
    blocks.push({
      id: "b_table",
      kind: "table",
      sourceId: src.id,
      striped: true,
      columns: [
        { id: "col_title", label: "Name", mode: "field", field: "title", format: "text", align: "left", summary: "none" },
        ...keys.map((k, i): ReportTableColumn => ({ id: `col_${i}`, label: k, mode: "field", field: k, format: "text", align: "left", summary: "none" })),
      ],
      emptyText: "No entries matched this report.",
    });
    if (includeBody) blocks.push({ id: "b_notes", kind: "items", heading: "Notes", sourceId: src.id, fields: "", showBody: true, layout: "sections" });
  } else {
    blocks.push({
      id: "b_items",
      kind: "items",
      sourceId: src.id,
      fields: chosen.length > 0 ? chosen.join(", ") : "*",
      showBody: includeBody,
      layout: layout === "cards" ? "cards" : "sections",
      emptyText: "No entries matched this report.",
    });
  }
  const style = defaultDocStyle();
  style.theme = "clean";
  style.pageSize = out.pageSize === "a4" ? "a4" : "letter";
  style.footerText = out.footerText?.trim() || "Generated from {{page}} · {{today}}";
  return { version: 2, params: [], sources: [src], style, blocks };
}

/** The spec a report renders and edits with: its own, or the converted v1 settings. */
export function specForReport(out: ReportDef, page: TrackrNode, allNodes: TrackrNode[]): ReportDocSpec {
  return out.docSpec?.version === 2 ? out.docSpec : docSpecFromLegacy(out, page, allNodes);
}

export const REPORT_FORMATS: ReportKind[] = ["pdf", "html", "markdown", "csv", "json"];

/* ---------------- 1-Click Starter Blueprints ---------------- */

export type ReportBlueprintId = "invoice" | "report" | "timesheet" | "blank";

function pickMatchingField(fields: string[], patterns: RegExp[]): string | undefined {
  for (const pat of patterns) {
    const found = fields.find((f) => pat.test(f));
    if (found) return found;
  }
  return undefined;
}

export function buildReportBlueprint(
  blueprint: ReportBlueprintId,
  page: TrackrNode,
  allBlocks: PageBlock[],
  allNodes: TrackrNode[],
  formsByModel?: Record<string, ModelForm>,
): { name: string; spec: ReportDocSpec } {
  const firstCol = allBlocks.find(
    (b) => b.container_id === page.id && b.kind === "collection",
  );
  const firstTag = firstCol ? (parseFlatDcf(firstCol.config_dcf).collection_tag || "").trim() : "";
  const srcId = makeStudioId("src");
  const baseSrc: ReportDataSource = {
    id: srcId,
    name: "work",
    collectionBlockId: firstCol?.id,
    collectionTag: firstTag || undefined,
    sortDir: "asc",
  };
  const fields = discoverSourceFields(baseSrc, page, allNodes, allBlocks, formsByModel);
  const dateFld = pickMatchingField(fields, [/^date$/i, /date/i, /due/i, /updated_at/i]);
  const customerFld = pickMatchingField(fields, [/customer/i, /client/i, /account/i, /company/i]);
  const hoursFld = pickMatchingField(fields, [/hour/i, /qty/i, /quantity/i, /units/i]);
  const rateFld = pickMatchingField(fields, [/rate/i, /price/i, /cost/i, /amount/i]);
  const statusFld = pickMatchingField(fields, [/status/i, /stage/i, /state/i]);

  if (blueprint === "invoice") {
    const src: ReportDataSource = {
      ...baseSrc,
      dateField: dateFld,
      startDateParam: "start_date",
      endDateParam: "end_date",
      filterField: customerFld,
      filterParam: customerFld ? "customer" : undefined,
      sortField: dateFld || "title",
      sortDir: "asc",
    };
    const amountExpr =
      hoursFld && rateFld
        ? `\`${hoursFld}\` * \`${rateFld}\``
        : rateFld
          ? `num(\`${rateFld}\`)`
          : hoursFld
            ? `num(\`${hoursFld}\`) * 100`
            : "100";

    const cols: ReportTableColumn[] = [];
    if (dateFld) {
      cols.push({
        id: makeStudioId("col"),
        label: "Date",
        mode: "field",
        field: dateFld,
        format: "date",
        align: "left",
        summary: "none",
      });
    }
    cols.push({
      id: makeStudioId("col"),
      label: "Description",
      mode: "field",
      field: "title",
      format: "text",
      align: "left",
      summary: "count",
    });
    if (hoursFld) {
      cols.push({
        id: makeStudioId("col"),
        label: hoursFld,
        mode: "field",
        field: hoursFld,
        format: "number",
        align: "right",
        summary: "sum",
      });
    }
    if (rateFld) {
      cols.push({
        id: makeStudioId("col"),
        label: rateFld,
        mode: "field",
        field: rateFld,
        format: "currency",
        align: "right",
        summary: "none",
      });
    }
    cols.push({
      id: makeStudioId("col"),
      label: "Amount",
      mode: "formula",
      formula: amountExpr,
      format: "currency",
      align: "right",
      summary: "sum",
    });

    return {
      name: "Customer Invoice",
      spec: {
        version: 2,
        params: [
          {
            id: makeStudioId("p"),
            key: "customer",
            label: "Customer",
            type: customerFld ? "select" : "text",
            defaultValue: "",
            sourceId: customerFld ? srcId : undefined,
            sourceField: customerFld,
          },
          {
            id: makeStudioId("p"),
            key: "start_date",
            label: "Period Start",
            type: "date",
            defaultValue: "{{month_start}}",
          },
          {
            id: makeStudioId("p"),
            key: "end_date",
            label: "Period End",
            type: "date",
            defaultValue: "{{today}}",
          },
          {
            id: makeStudioId("p"),
            key: "tax_rate",
            label: "Tax Rate (%)",
            type: "number",
            defaultValue: "8.25",
          },
          {
            id: makeStudioId("p"),
            key: "invoice_no",
            label: "Invoice #",
            type: "text",
            defaultValue: "INV-{{today}}",
          },
        ],
        sources: [src],
        style: {
          ...defaultDocStyle(),
          theme: "invoice",
          accentColor: "#1d4ed8",
          footerText: "Thank you for your business · {{invoice_no}}",
        },
        blocks: [
          {
            id: makeStudioId("b"),
            kind: "header",
            title: "INVOICE",
            subtitle: "{{invoice_no}}",
            rightTitle: page.title,
            rightLines: "Issue Date: {{today}}\nBilling Period: {{start_date}} to {{end_date}}",
            align: "split",
            showAccentBar: true,
          },
          {
            id: makeStudioId("b"),
            kind: "meta",
            leftHeading: "Bill To",
            leftPairs: [
              { label: "Customer", value: "{{if(filled(customer), customer, 'All Customers')}}" },
              { label: "Work Items", value: "{{count('work')}}" },
            ],
            rightHeading: "Invoice Details",
            rightPairs: [
              { label: "Period", value: "{{start_date}} – {{end_date}}" },
              { label: "Tax Rate", value: "{{tax_rate}}%" },
            ],
          },
          {
            id: makeStudioId("b"),
            kind: "table",
            heading: "Line Items",
            sourceId: srcId,
            columns: cols,
            striped: true,
            emptyText: "No billable work items matched the selected customer and date range.",
          },
          {
            id: makeStudioId("b"),
            kind: "calculations",
            layout: "totals",
            rows: [
              {
                id: makeStudioId("c"),
                key: "subtotal",
                label: "Subtotal",
                expr: `sum("work", ${JSON.stringify(amountExpr)})`,
                format: "currency",
              },
              {
                id: makeStudioId("c"),
                key: "tax",
                label: "Tax",
                expr: "subtotal * (num(tax_rate) / 100)",
                format: "currency",
              },
              {
                id: makeStudioId("c"),
                key: "total",
                label: "Total Due",
                expr: "subtotal + tax",
                format: "currency",
                emphasize: true,
              },
            ],
          },
          {
            id: makeStudioId("b"),
            kind: "text",
            heading: "Payment Terms & Notes",
            markdown: "Payment due within **30 days** of issue date. Total due: **{{currency(total)}}**.",
          },
        ],
      },
    };
  }

  if (blueprint === "timesheet") {
    const src: ReportDataSource = {
      ...baseSrc,
      dateField: dateFld,
      startDateParam: "start_date",
      endDateParam: "end_date",
      sortField: dateFld || "title",
      sortDir: "asc",
    };
    const cols: ReportTableColumn[] = [
      ...(dateFld
        ? [
            {
              id: makeStudioId("col"),
              label: "Date",
              mode: "field" as const,
              field: dateFld,
              format: "date" as const,
              align: "left" as const,
              summary: "none" as const,
            },
          ]
        : []),
      {
        id: makeStudioId("col"),
        label: "Task / Entry",
        mode: "field",
        field: "title",
        format: "text",
        align: "left",
        summary: "count",
      },
      ...(statusFld
        ? [
            {
              id: makeStudioId("col"),
              label: statusFld,
              mode: "field" as const,
              field: statusFld,
              format: "text" as const,
              align: "left" as const,
              summary: "none" as const,
            },
          ]
        : []),
      ...(hoursFld
        ? [
            {
              id: makeStudioId("col"),
              label: hoursFld,
              mode: "field" as const,
              field: hoursFld,
              format: "number" as const,
              align: "right" as const,
              summary: "sum" as const,
            },
          ]
        : []),
    ];
    return {
      name: "Period Work Log",
      spec: {
        version: 2,
        params: [
          { id: makeStudioId("p"), key: "start_date", label: "From", type: "date", defaultValue: "{{month_start}}" },
          { id: makeStudioId("p"), key: "end_date", label: "To", type: "date", defaultValue: "{{today}}" },
        ],
        sources: [src],
        style: { ...defaultDocStyle(), theme: "clean", accentColor: "#0f766e" },
        blocks: [
          {
            id: makeStudioId("b"),
            kind: "header",
            title: "{{page}} · Work Log",
            subtitle: "Period: {{start_date}} to {{end_date}}",
            align: "split",
            showAccentBar: true,
          },
          {
            id: makeStudioId("b"),
            kind: "calculations",
            layout: "kpis",
            rows: [
              { id: makeStudioId("c"), key: "entries", label: "Entries", expr: `count("work")`, format: "number" },
              ...(hoursFld
                ? [
                    {
                      id: makeStudioId("c"),
                      key: "total_hours",
                      label: `Total ${hoursFld}`,
                      expr: `sum("work", ${JSON.stringify(hoursFld)})`,
                      format: "number" as const,
                      emphasize: true,
                    },
                    {
                      id: makeStudioId("c"),
                      key: "avg_hours",
                      label: `Avg ${hoursFld}`,
                      expr: `avg("work", ${JSON.stringify(hoursFld)})`,
                      format: "number" as const,
                    },
                  ]
                : []),
            ],
          },
          {
            id: makeStudioId("b"),
            kind: "table",
            heading: "Completed Work",
            sourceId: srcId,
            columns: cols,
            striped: true,
          },
        ],
      },
    };
  }

  if (blueprint === "report") {
    const metricFld = rateFld || hoursFld;
    const cols: ReportTableColumn[] = [
      {
        id: makeStudioId("col"),
        label: "Item",
        mode: "field",
        field: "title",
        format: "text",
        align: "left",
        summary: "count",
      },
      ...fields
        .filter((f) => f !== "title" && f !== "updated_at")
        .slice(0, 4)
        .map((f): ReportTableColumn => ({
          id: makeStudioId("col"),
          label: f,
          mode: "field",
          field: f,
          format: f === rateFld ? "currency" : f === hoursFld ? "number" : "text",
          align: f === rateFld || f === hoursFld ? "right" : "left",
          summary: f === rateFld || f === hoursFld ? "sum" : "none",
        })),
    ];
    return {
      name: `${page.title} Executive Report`,
      spec: {
        version: 2,
        params: [],
        sources: [baseSrc],
        style: { ...defaultDocStyle(), theme: "executive", accentColor: "#111827" },
        blocks: [
          {
            id: makeStudioId("b"),
            kind: "header",
            title: `${page.title} Report`,
            subtitle: "Generated {{today}}",
            align: "split",
            showAccentBar: true,
          },
          {
            id: makeStudioId("b"),
            kind: "calculations",
            layout: "kpis",
            rows: [
              { id: makeStudioId("c"), key: "total_items", label: "Total Records", expr: `count("work")`, format: "number", emphasize: true },
              ...(metricFld
                ? [
                    {
                      id: makeStudioId("c"),
                      key: "metric_sum",
                      label: `Sum (${metricFld})`,
                      expr: `sum("work", ${JSON.stringify(metricFld)})`,
                      format: (metricFld === rateFld ? "currency" : "number") as ReportValueFormat,
                    },
                    {
                      id: makeStudioId("c"),
                      key: "metric_avg",
                      label: `Average (${metricFld})`,
                      expr: `avg("work", ${JSON.stringify(metricFld)})`,
                      format: (metricFld === rateFld ? "currency" : "number") as ReportValueFormat,
                    },
                  ]
                : []),
            ],
          },
          {
            id: makeStudioId("b"),
            kind: "table",
            heading: "Data Breakdown",
            sourceId: srcId,
            columns: cols,
            striped: true,
          },
          {
            id: makeStudioId("b"),
            kind: "equation",
            label: "Average Per Record",
            math: metricFld
              ? `\\bar{x} = \\frac{\\sum ${metricFld}}{n}`
              : `n = \\text{count}(work)`,
            evalExpr: metricFld
              ? `avg("work", ${JSON.stringify(metricFld)})`
              : `count("work")`,
            format: metricFld === rateFld ? "currency" : "number",
            showEvaluated: true,
          },
        ],
      },
    };
  }

  // Blank starter
  return {
    name: `${page.title} report`,
    spec: {
      version: 2,
      params: [],
      sources: [baseSrc],
      style: defaultDocStyle(),
      blocks: [
        {
          id: makeStudioId("b"),
          kind: "header",
          title: "{{report}}",
          subtitle: "{{page}} · {{today}}",
          align: "split",
          showAccentBar: true,
        },
        {
          id: makeStudioId("b"),
          kind: "table",
          sourceId: srcId,
          columns: [
            {
              id: makeStudioId("col"),
              label: "Title",
              mode: "field",
              field: "title",
              format: "text",
              align: "left",
              summary: "count",
            },
            ...fields
              .filter((f) => f !== "title" && f !== "updated_at")
              .slice(0, 3)
              .map((f): ReportTableColumn => ({
                id: makeStudioId("col"),
                label: f,
                mode: "field",
                field: f,
                format: "text",
                align: "left",
                summary: "none",
              })),
          ],
          striped: true,
        },
      ],
    },
  };
}
