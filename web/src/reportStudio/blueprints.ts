// The report formats and the starter blueprints.
import {
  parseFlatDcf,
  type PageBlock,
  type ModelForm,
  type TrackrNode,
} from "../api";
import type { ReportKind } from "../reports";
import { discoverSourceFields } from "./evaluate";
import {
  defaultDocStyle,
  makeStudioId,
  type ReportDataSource,
  type ReportDocSpec,
  type ReportSourceFilterRule,
  type ReportTableColumn,
  type ReportValueFormat,
} from "./spec";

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
    const invoiceRules: ReportSourceFilterRule[] = [];
    if (dateFld) {
      invoiceRules.push(
        { id: makeStudioId("rf"), field: dateFld, op: "gte", param: "start_date" },
        { id: makeStudioId("rf"), field: dateFld, op: "lte", param: "end_date" },
      );
    }
    if (customerFld) {
      invoiceRules.push({ id: makeStudioId("rf"), field: customerFld, op: "is", param: "customer" });
    }
    const src: ReportDataSource = {
      ...baseSrc,
      filterRules: invoiceRules.length > 0 ? invoiceRules : undefined,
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
    const timesheetRules: ReportSourceFilterRule[] = dateFld
      ? [
          { id: makeStudioId("rf"), field: dateFld, op: "gte", param: "start_date" },
          { id: makeStudioId("rf"), field: dateFld, op: "lte", param: "end_date" },
        ]
      : [];
    const src: ReportDataSource = {
      ...baseSrc,
      filterRules: timesheetRules.length > 0 ? timesheetRules : undefined,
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
