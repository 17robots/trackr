// Renders one saved report for the server's generate_report automation step:
//   bun web/scripts/render-report.ts <input.json>
// Prints {ok, filename, mime, ext, content, itemCount} or {ok: false, error}
// as one JSON line on stdout. See src/reportRender.ts and core/report_step.dyn.
import { readFileSync } from "node:fs";
import { renderReportInput, type ReportRenderInput, type ReportRenderOutput } from "../src/reportRender";

function main(): number {
  const path = process.argv[2];
  let out: ReportRenderOutput;
  try {
    if (!path) throw new Error("usage: render-report.ts <input.json>");
    const input = JSON.parse(readFileSync(path, "utf8")) as ReportRenderInput;
    out = renderReportInput(input);
  } catch (e) {
    out = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  process.stdout.write(`${JSON.stringify(out)}\n`);
  return out.ok ? 0 : 1;
}

process.exitCode = main();
