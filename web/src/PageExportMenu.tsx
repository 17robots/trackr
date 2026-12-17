import { For, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { isTemplateNode, isTrashedNode, type PageBlock, type TrackrNode } from "./api";
import type { CollectionExportFormat, PageExportFormat } from "./exporting";
import { parseReportBlock, REPORT_KIND_META, type ReportDef } from "./reports";
import { IconPrinter } from "./Icons";

/** The pages a page's Export menu writes as rows: its direct child pages. */
export function pageRows(page: TrackrNode, allNodes: TrackrNode[]): TrackrNode[] {
  return allNodes.filter((n) => n.parent_id === page.id && !isTemplateNode(n) && !isTrashedNode(n));
}

/** The reports kept on a page. */
export function pageReports(page: TrackrNode, allBlocks: PageBlock[]): ReportDef[] {
  return allBlocks
    .filter((b) => b.container_id === page.id)
    .map(parseReportBlock)
    .filter((r): r is ReportDef => r !== null);
}

/** Every stored prop some row has, in first-seen order. */
function rowColumns(rows: TrackrNode[], isExportedProp: (k: string) => boolean): string[] {
  const seen = new Set<string>();
  for (const n of rows) {
    for (const k of Object.keys(n.props)) if (isExportedProp(k)) seen.add(k);
  }
  return Array.from(seen);
}

export interface PageExportMenuProps {
  /** The page as it reads now, drafts included. */
  page: () => TrackrNode;
  rows: TrackrNode[];
  reports: ReportDef[];
  onRunReport?: (reportId: number) => void;
  onClose: () => void;
  /** Extra formats only some pages have (a canvas file). */
  extra?: JSX.Element;
}

/**
 * The one Export menu every page has: the page as Markdown, HTML or print,
 * its rows as CSV, JSON or Markdown, and the reports kept on it.
 */
export function PageExportMenu(props: PageExportMenuProps) {
  const page = (format: PageExportFormat) => {
    const cur = props.page();
    props.onClose();
    void import("./exporting").then(({ exportPage }) => exportPage(cur, format));
  };
  const rows = (format: CollectionExportFormat) => {
    const title = props.page().title;
    const list = props.rows;
    props.onClose();
    void import("./exporting").then(({ exportCollection, isExportedProp }) =>
      exportCollection(title, list, rowColumns(list, isExportedProp), format),
    );
  };
  const item = (cls: string, icon: JSX.Element, label: string, run: () => void) => (
    <button type="button" class={`popover-item ${cls}`} onClick={run}>
      <span class="base-view-icon">{icon}</span>
      <span class="popover-item-label">{label}</span>
    </button>
  );
  return (
    <div class="page-export-menu">
      <div class="popover-label">Export page</div>
      <div class="popover-list">
        {props.extra}
        {item("export-md", "⤓", "Markdown (.md)", () => page("md"))}
        {item("export-html", "◇", "HTML (.html)", () => page("html"))}
        {item("export-print", <IconPrinter size={13} />, "Print / Save as PDF", () => page("pdf"))}
      </div>
      <Show when={props.rows.length > 0}>
        <div class="popover-label">Export {props.rows.length === 1 ? "1 row" : `${props.rows.length} rows`}</div>
        <div class="popover-list">
          {item("export-csv", "▦", "CSV (.csv)", () => rows("csv"))}
          {item("export-json", "{}", "JSON (.json)", () => rows("json"))}
          {item("export-rows-md", "⤓", "Markdown (.md)", () => rows("md"))}
        </div>
      </Show>
      <Show when={props.reports.length > 0 && props.onRunReport}>
        <div class="popover-label">Reports</div>
        <div class="popover-list">
          <For each={props.reports}>
            {(r) =>
              item("export-report", REPORT_KIND_META[r.kind].icon, r.name, () => {
                props.onClose();
                props.onRunReport?.(r.id);
              })
            }
          </For>
        </div>
      </Show>
    </div>
  );
}
