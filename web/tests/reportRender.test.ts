import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PageBlock, FormField, Model, TrackrNode } from "../src/api";
import { blankAutomation, inputDefaults, needsInputs, needsReportFilename, reportStepIssues, reportParamRows, type Automation, type AutomationStep } from "../src/automations/model";
import { syncReportParamsToInputs, toEditorState, toEditStep } from "../src/automations/editorState";
import { monthStartIso, todayIso } from "../src/dates";
import type { ReportDocSpec } from "../src/reportStudio";
import { encodeReportConfig, type ReportKind } from "../src/reports";
import { findChrome } from "../scripts/render-report";
import { renderReportInput, reportFilename, type ReportRenderInput } from "../src/reportRender";

// The generate_report automation step: the server runs scripts/render-report.ts
// through bun on a JSON input file; these cover that renderer and the step's
// param mapping in the editor model.

const node = (p: Partial<TrackrNode> & { id: number; title: string }): TrackrNode => ({
  workspace_id: 1,
  parent_id: 1,
  kind: "page",
  body_md: "",
  view_mode: "",
  updated_at: "2026-12-08T00:00:00Z",
  models: [],
  props: {},
  ...p,
});

const formField = (name: string, doc: string): FormField => ({
  name,
  widget: "text",
  dcf_type: "string",
  format: "",
  doc,
  required: false,
  default: "",
  min: "",
  max: "",
  choices: [],
});

export const hoursSpec: ReportDocSpec = {
  version: 2,
  params: [{ id: "p1", key: "start", label: "Start", type: "date", defaultValue: "2026-01-01" }],
  sources: [{ id: "s1", name: "work", collectionTag: "work", dateField: "day", startDateParam: "start" }],
  style: { pageSize: "letter", orientation: "portrait", margins: "normal", theme: "clean", fontFamily: "sans", fontSize: 11, accentColor: "#000", currencySymbol: "$", showPageNumbers: false },
  blocks: [
    { id: "b1", kind: "text", markdown: "Hours since {{start}}" },
    {
      id: "b2",
      kind: "table",
      sourceId: "s1",
      columns: [
        { id: "c1", label: "Task", mode: "field", field: "title", format: "text", align: "left", summary: "none" },
        { id: "c2", label: "Cost", mode: "field", field: "Cost", format: "number", align: "right", summary: "sum" },
      ],
    },
  ],
};

function input(kind: ReportKind, over: Partial<ReportRenderInput> = {}): ReportRenderInput {
  const report: PageBlock = {
    id: 50,
    workspace_id: 1,
    container_id: 1,
    kind: "report",
    config_dcf: encodeReportConfig({ name: "Hours", kind, docSpec: hoursSpec }),
  };
  const task: Model = { id: 7, workspace_id: 1, scope_node_id: null, name: "Task", schema_dcf: "", version: 1, updated_at: "" };
  return {
    reportId: 50,
    params: {},
    nodes: [
      node({ id: 1, title: "Hub", kind: "page", parent_id: null }),
      node({ id: 11, title: "Design", models: ["Task"], props: { _collection: "work", day: "2026-01-02", Hours: 4, Rate: 100 } }),
      node({ id: 12, title: "Build", models: ["Task"], props: { _collection: "work", day: "2026-02-10", Hours: 2, Rate: 50 } }),
      node({ id: 13, title: "Old", models: ["Task"], props: { _collection: "work", day: "2025-12-01", Hours: 9, Rate: 10 } }),
      node({ id: 14, title: "Binned", models: ["Task"], props: { _collection: "work", day: "2026-03-01", Hours: 1, Rate: 1, _trashed: true } }),
    ],
    blocks: [report],
    models: [task],
    forms: [{ modelId: 7, form: { model: "Task", version: 1, fields: [formField("Cost", "@formula(Hours * Rate)")] } }],
    ...over,
  };
}

describe("[R] report rendering for automations", () => {
  test("defaults, params, formula fields and trashed items render as in the app", () => {
    const def = renderReportInput(input("markdown"));
    expect(def.ok).toBe(true);
    if (!def.ok) return;
    expect(def.filename).toBe("hours.md");
    expect(def.mime).toContain("text/markdown");
    expect(def.content).toContain("Hours since 2026-01-01");
    expect(def.content).toContain("Design");
    expect(def.content).toContain("Build");
    expect(def.content).not.toContain("Old");
    expect(def.content).not.toContain("Binned");
    expect(def.content).toContain("400");
    expect(def.itemCount).toBe(2);

    const later = renderReportInput(input("markdown", { params: { start: "2026-02-01" } }));
    expect(later.ok && later.content.includes("Hours since 2026-02-01") && !later.content.includes("Design")).toBe(true);
    expect(later.ok && later.itemCount).toBe(1);

    // An empty value keeps the default.
    const blank = renderReportInput(input("markdown", { params: { start: "  " } }));
    expect(blank.ok && blank.content.includes("Hours since 2026-01-01")).toBe(true);
  });

  test("formats and filenames follow the report's kind; pdf reports become print-ready HTML", () => {
    const csv = renderReportInput(input("csv", { filename: "hours-{{x}}" }));
    expect(csv.ok && csv.filename).toBe("hours-{{x}}.csv");
    expect(csv.ok && csv.content.split("\n")[0]).toBe("Task,Cost");
    const pdf = renderReportInput(input("pdf"));
    expect(pdf.ok && pdf.mime.startsWith("text/html") && pdf.filename === "hours.html").toBe(true);
    expect(reportFilename("Q1 / Hours.csv", { filename: "hours.csv", ext: "csv" })).toBe("Q1 - Hours.csv");
    expect(reportFilename("", { filename: "hours.csv", ext: "csv" })).toBe("hours.csv");
  });

  test("a deleted report or page is a clear error", () => {
    expect(renderReportInput(input("markdown", { reportId: 99 }))).toEqual({ ok: false, error: "the report no longer exists" });
    const orphan = input("markdown");
    orphan.nodes = orphan.nodes.filter((n) => n.id !== 1);
    expect(renderReportInput(orphan)).toEqual({ ok: false, error: "the report's page no longer exists" });
  });

  test("scripts/render-report.ts prints one JSON result and runs without a DOM", () => {
    const dir = mkdtempSync(join(tmpdir(), "trackr-render-"));
    try {
      const file = join(dir, "input.json");
      writeFileSync(file, JSON.stringify(input("markdown", { params: { start: "2026-02-01" } })));
      const script = resolve(import.meta.dir, "..", "scripts", "render-report.ts");
      const ok = spawnSync(process.execPath, [script, file], { encoding: "utf8" });
      expect(ok.status).toBe(0);
      const out = JSON.parse(ok.stdout);
      expect(out.ok).toBe(true);
      expect(out.content).toContain("Hours since 2026-02-01");
      const bad = spawnSync(process.execPath, [script, join(dir, "missing.json")], { encoding: "utf8" });
      expect(bad.status).toBe(1);
      expect(JSON.parse(bad.stdout).ok).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("scripts/render-report.ts prints a PDF report to a real PDF, or says why it made HTML", () => {
    const dir = mkdtempSync(join(tmpdir(), "trackr-render-"));
    try {
      const file = join(dir, "input.json");
      writeFileSync(file, JSON.stringify(input("pdf", { filename: "Q1 hours" })));
      const script = resolve(import.meta.dir, "..", "scripts", "render-report.ts");
      // No browser: the print-ready HTML page, and a note for the run log.
      const env = { ...process.env, TRACKR_CHROME: join(dir, "no-such-chrome") };
      const html = JSON.parse(spawnSync(process.execPath, [script, file], { encoding: "utf8", env }).stdout);
      expect(html.ok).toBe(true);
      expect(html.mime).toContain("text/html");
      expect(html.note).toContain("instead of a PDF");
      expect(html.encoding).toBeUndefined();
      // With the browser the script finds itself, a PDF named like the report, base64-encoded.
      const { TRACKR_CHROME: _pinned, ...unpinned } = process.env;
      const saved = process.env.TRACKR_CHROME;
      delete process.env.TRACKR_CHROME;
      const chrome = findChrome().path;
      if (saved !== undefined) process.env.TRACKR_CHROME = saved;
      if (!chrome) return;
      const run = spawnSync(process.execPath, [script, file], { encoding: "utf8", env: unpinned, timeout: 60_000 });
      const pdf = JSON.parse(run.stdout);
      expect(pdf.ok).toBe(true);
      expect([pdf.mime, pdf.ext, pdf.encoding, pdf.filename]).toEqual(["application/pdf", "pdf", "base64", "Q1 hours.pdf"]);
      expect(Buffer.from(pdf.content, "base64").subarray(0, 5).toString()).toBe("%PDF-");
      expect(pdf.note).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);

  test("the step editor maps report params and flags removed params, missing reports and secrets", () => {
    const params = hoursSpec.params;
    const step: AutomationStep = { kind: "generate_report", reportId: 50, params: { start: "{{input.start}}", gone: "x" }, saveTo: "download" };
    expect(reportParamRows(params, step.params)).toEqual([
      { key: "start", label: "Start", type: "date", defaultValue: "2026-01-01", template: "{{input.start}}", removed: false },
      { key: "gone", label: "gone", type: "text", defaultValue: "", template: "x", removed: true },
    ]);
    const reports = [{ id: 50, name: "Hours", params }];
    const none = { errors: [], warnings: [] };
    expect(reportStepIssues(step, reports, false)).toEqual({ errors: [], warnings: ["the report has no param “gone” any more"] });
    expect(reportStepIssues({ ...step, reportId: 51 }, reports, false)).toEqual({ errors: [], warnings: ["the report it renders was deleted"] });
    expect(reportStepIssues({ kind: "generate_report", saveTo: "download" }, reports, false)).toEqual({ errors: ["choose a report"], warnings: [] });
    expect(reportStepIssues({ ...step, params: { start: "{{secret.key}}" } }, reports, false).errors).toEqual(["report values can't use secrets (the file may be shared)"]);
    expect(reportStepIssues({ ...step, params: {}, saveTo: "item" }, reports, false).errors).toEqual(["no item starts this run; attach the file to a page or keep it for download"]);
    expect(reportStepIssues({ ...step, params: {}, saveTo: "item" }, reports, true)).toEqual(none);
    expect(reportStepIssues({ ...step, params: {}, saveTo: "page" }, reports, true).errors).toEqual(["choose the page to attach the file to"]);
  });

  test("manual report automations prompt for filename only when the step did not preset one", () => {
    const base: Automation = {
      id: 1,
      containerId: 1,
      name: "Generate Report",
      description: "",
      enabled: true,
      trigger: { kind: "manual" },
      inputs: [],
      steps: [{ kind: "generate_report", reportId: 50, saveTo: "download" }],
    };
    expect(needsReportFilename(base)).toBe(true);
    expect(needsInputs(base)).toBe(true);

    const withPreset: Automation = {
      ...base,
      steps: [{ kind: "generate_report", reportId: 50, saveTo: "download", filename: "cool" }],
    };
    expect(needsReportFilename(withPreset)).toBe(false);
    expect(needsInputs(withPreset)).toBe(false);

    const scheduled: Automation = {
      ...base,
      trigger: { kind: "schedule", every: "day", at: "09:00" },
    };
    expect(needsReportFilename(scheduled)).toBe(false);
    expect(needsInputs(scheduled)).toBe(false);
  });

  test("syncReportParamsToInputs wires unwired report params and inputDefaults resolves date tokens", () => {
    const state = toEditorState(blankAutomation());
    state.steps = [toEditStep({ kind: "generate_report", reportId: 50, params: { fixed: "2026-01-01" }, saveTo: "download" })];
    const res = syncReportParamsToInputs(state, 0, [
      { id: "p1", key: "fixed", label: "Fixed", type: "date", defaultValue: "{{month_start}}" },
      { id: "p2", key: "start_date", label: "Start Date", type: "date", defaultValue: "{{month_start}}" },
      { id: "p3", key: "end_date", label: "End Date", type: "date", defaultValue: "{{today}}" },
      { id: "p4", key: "tier", label: "Tier", type: "select", choices: "Pro, Enterprise" },
    ]);
    expect(res).toEqual({ wired: 3, added: 3 });
    expect(state.steps[0]?.params).toEqual({
      fixed: "2026-01-01",
      start_date: "{{input.start_date}}",
      end_date: "{{input.end_date}}",
      tier: "{{input.tier}}",
    });
    expect(state.inputs.map((i) => `${i.id}:${i.type}:${i.choicesText}`)).toEqual([
      "start_date:date:",
      "end_date:date:",
      "tier:select:Pro, Enterprise",
    ]);

    const defaults = inputDefaults({
      inputs: [
        { id: "start_date", label: "Start", type: "date", default: "{{month_start}}" },
        { id: "end_date", label: "End", type: "date", default: "{{today}}" },
      ],
    });
    expect(defaults).toEqual({ start_date: monthStartIso(), end_date: todayIso() });
  });
});
