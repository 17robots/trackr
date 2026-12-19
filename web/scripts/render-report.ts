// Renders one saved report for the server's generate_report automation step:
//   bun web/scripts/render-report.ts <input.json>
// Prints {ok, kind, filename, mime, ext, content, encoding?, note?, itemCount}
// or {ok: false, error} as one JSON line on stdout. See src/reportRender.ts and
// core/report_step.dyn.
//
// A PDF report renders as print-ready HTML; this script prints that page to a
// real PDF with headless Chrome or Chromium (see findChrome) and returns it
// base64-encoded. With no browser found, the HTML page is returned instead,
// with a note saying so.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderReportInput, reportFilename, type ReportRenderInput, type ReportRenderOutput } from "../src/reportRender";
import { REPORT_STRICT_CSP } from "../src/reportStudio/renderHtml";

const PrintTimeoutMs = 45_000;

const CSP_META_RE = /<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/i;

/** Ensures server-side headless PDF rendering blocks scripts and external/file fetches. */
export function enforceStrictPdfCsp(html: string): string {
  const strictMeta = `<meta http-equiv="Content-Security-Policy" content="${REPORT_STRICT_CSP}" />`;
  if (CSP_META_RE.test(html)) {
    return html.replace(CSP_META_RE, strictMeta);
  }
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>\n${strictMeta}`);
  }
  return `${strictMeta}\n${html}`;
}

function isProgram(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * The browser that prints PDFs: TRACKR_CHROME (used as is), else
 * chrome-headless-shell, chromium, chromium-browser, google-chrome,
 * google-chrome-stable or chrome on PATH, else Playwright's headless shell or
 * Chromium under ~/.cache/ms-playwright. The headless shell comes first there
 * because Playwright's full Chromium can hang on --print-to-pdf.
 */
export function findChrome(): { path: string; problem: string } {
  const pinned = process.env.TRACKR_CHROME?.trim();
  if (pinned) {
    return isProgram(pinned) ? { path: pinned, problem: "" } : { path: "", problem: `TRACKR_CHROME (${pinned}) is not a program` };
  }
  const names = ["chrome-headless-shell", "chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome"];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = join(dir, name);
      if (isProgram(candidate)) return { path: candidate, problem: "" };
    }
  }
  const playwright = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(playwright)) {
    const builds = readdirSync(playwright);
    const kinds: Array<[string, string[]]> = [
      ["chromium_headless_shell-", ["chrome-headless-shell-linux64/chrome-headless-shell", "chrome-linux/headless_shell", "chrome-headless-shell-mac-arm64/chrome-headless-shell", "chrome-headless-shell-mac-x64/chrome-headless-shell"]],
      ["chromium-", ["chrome-linux64/chrome", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium"]],
    ];
    for (const [prefix, subs] of kinds) {
      for (const d of builds.filter((b) => b.startsWith(prefix)).sort().reverse()) {
        for (const sub of subs) {
          const candidate = join(playwright, d, sub);
          if (isProgram(candidate)) return { path: candidate, problem: "" };
        }
      }
    }
  }
  return { path: "", problem: "no Chrome or Chromium was found (set TRACKR_CHROME to one)" };
}

/** Prints an HTML page to PDF bytes with headless Chrome, or explains why it could not. */
function printToPdf(chrome: string, html: string): { pdf: Buffer | null; problem: string } {
  const dir = mkdtempSync(join(tmpdir(), "trackr-pdf-"));
  try {
    const page = join(dir, "report.html");
    const out = join(dir, "report.pdf");
    writeFileSync(page, enforceStrictPdfCsp(html));
    const run = spawnSync(
      chrome,
      [
        "--headless=new",
        ...(process.env.CI ? ["--no-sandbox"] : []),
        "--disable-gpu",
        "--disable-javascript",
        "--block-new-web-contents",
        "--disable-background-networking",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        `--user-data-dir=${join(dir, "profile")}`,
        // The report draws its own header, footer and page numbers (@page in reportStudio.ts).
        "--no-pdf-header-footer",
        "--print-to-pdf-no-header",
        `--print-to-pdf=${out}`,
        `file://${page}`,
      ],
      { timeout: PrintTimeoutMs, stdio: ["ignore", "ignore", "pipe"] },
    );
    if (run.error) return { pdf: null, problem: `could not run ${chrome}: ${run.error.message}` };
    if (!existsSync(out)) {
      const detail = String(run.stderr ?? "").trim().split("\n").filter(Boolean).pop() ?? `exit code ${run.status}`;
      return { pdf: null, problem: `the browser did not print the page (${detail})` };
    }
    return { pdf: readFileSync(out), problem: "" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A rendered PDF report as a real PDF file, or its HTML page with a note when it can't be printed. */
function printPdfReport(input: ReportRenderInput, out: Extract<ReportRenderOutput, { ok: true }>): ReportRenderOutput {
  const chrome = findChrome();
  const printed = chrome.path ? printToPdf(chrome.path, out.content) : { pdf: null, problem: chrome.problem };
  if (!printed.pdf) {
    return { ...out, note: `made the print-ready HTML page instead of a PDF: ${printed.problem}` };
  }
  const ownName = out.filename.replace(/\.html$/i, "") + ".pdf";
  return {
    ...out,
    filename: input.filename?.trim() ? reportFilename(input.filename, { filename: ownName, ext: "pdf" }) : ownName,
    mime: "application/pdf",
    ext: "pdf",
    content: printed.pdf.toString("base64"),
    encoding: "base64",
  };
}

function main(): number {
  const path = process.argv[2];
  let out: ReportRenderOutput;
  try {
    if (!path) throw new Error("usage: render-report.ts <input.json>");
    const input = JSON.parse(readFileSync(path, "utf8")) as ReportRenderInput;
    out = renderReportInput(input);
    if (out.ok && out.kind === "pdf") out = printPdfReport(input, out);
  } catch (e) {
    out = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  process.stdout.write(`${JSON.stringify(out)}\n`);
  return out.ok ? 0 : 1;
}

const isMain =
  typeof import.meta.main === "boolean"
    ? import.meta.main
    : Boolean(process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]));
if (isMain) process.exitCode = main();
