import {
  isInternalPropKey,
  isTemplateNode,
  type ContainerBlock,
  type PropValue,
  type TrackrNode,
} from "./api";
import {
  type ContainerOutputDef,
  type OutputLayout,
  type OutputPageSize,
  type RenderedOutputDoc,
} from "./integrations";
import { renderStudioDocument, type OutputRuntimeParams } from "./outputStudio";

/* --- Rich Defined Document / File Outputs (PDF, HTML, Markdown, CSV, JSON) --- */

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInlineMarkdownHtml(raw: string): string {
  let s = escapeHtml(raw);
  // Inline code
  s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
  // Bold + italic / bold / italic / strikethrough
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  // Markdown links [label](url)
  s = s.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
  );
  // Wikilinks [[Title]]
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) => {
    return `<span class="wikilink">${alias || target}</span>`;
  });
  return s;
}

export function renderSimpleMarkdownHtml(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      out.push("</ul>");
      inUl = false;
    }
    if (inOl) {
      out.push("</ol>");
      inOl = false;
    }
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      closeLists();
      if (inCode) {
        out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      closeLists();
      continue;
    }

    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      closeLists();
      const lvl = Math.min(heading[1].length + 2, 6);
      out.push(`<h${lvl}>${renderInlineMarkdownHtml(heading[2])}</h${lvl}>`);
      continue;
    }

    if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
      closeLists();
      out.push("<hr />");
      continue;
    }

    const bq = trimmed.match(/^>\s?(.*)$/);
    if (bq) {
      closeLists();
      out.push(`<blockquote>${renderInlineMarkdownHtml(bq[1])}</blockquote>`);
      continue;
    }

    const task = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (task) {
      if (inOl) {
        out.push("</ol>");
        inOl = false;
      }
      if (!inUl) {
        out.push('<ul class="task-list">');
        inUl = true;
      }
      const checked = task[1].toLowerCase() === "x";
      out.push(
        `<li class="task-item"><span class="task-box ${checked ? "done" : ""}">${checked ? "✓" : ""}</span><span>${renderInlineMarkdownHtml(task[2])}</span></li>`,
      );
      continue;
    }

    const ul = trimmed.match(/^[-*]\s+(.+)$/);
    if (ul) {
      if (inOl) {
        out.push("</ol>");
        inOl = false;
      }
      if (!inUl) {
        out.push("<ul>");
        inUl = true;
      }
      out.push(`<li>${renderInlineMarkdownHtml(ul[1])}</li>`);
      continue;
    }

    const ol = trimmed.match(/^\d+\.\s+(.+)$/);
    if (ol) {
      if (inUl) {
        out.push("</ul>");
        inUl = false;
      }
      if (!inOl) {
        out.push("<ol>");
        inOl = true;
      }
      out.push(`<li>${renderInlineMarkdownHtml(ol[1])}</li>`);
      continue;
    }

    closeLists();
    out.push(`<p>${renderInlineMarkdownHtml(trimmed)}</p>`);
  }

  if (inCode) {
    out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }
  closeLists();
  return out.join("\n");
}

export function filterNodesForOutput(
  out: ContainerOutputDef,
  container: TrackrNode,
  allNodes: TrackrNode[],
): TrackrNode[] {
  let items = allNodes.filter(
    (n) => n.parent_id === container.id && n.kind !== "container" && !isTemplateNode(n),
  );
  if (out.sourceCollectionTag?.trim()) {
    const tag = out.sourceCollectionTag.trim();
    items = items.filter((n) => String(n.props._collection ?? "") === tag);
  }
  if (out.filterField?.trim()) {
    const fk = out.filterField.trim();
    const eq = out.filterEquals?.trim().toLowerCase() ?? "";
    items = items.filter((n) => {
      const val = n.props[fk];
      if (val === undefined || val === "") return false;
      if (!eq) return true;
      return String(val).trim().toLowerCase() === eq;
    });
  }
  return items;
}

function resolveOutputPropsList(out: ContainerOutputDef, items: TrackrNode[]): string[] {
  if (out.includeProps?.trim()) {
    return out.includeProps
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const keys = new Set<string>();
  for (const n of items) {
    for (const k of Object.keys(n.props)) {
      if (!isInternalPropKey(k)) keys.add(k);
    }
  }
  return Array.from(keys);
}

function interpolateOutputText(
  tpl: string,
  vars: { container: string; output: string; count: number; today: string },
): string {
  return tpl
    .replace(/\{\{\s*container\s*\}\}/gi, vars.container)
    .replace(/\{\{\s*output\s*\}\}/gi, vars.output)
    .replace(/\{\{\s*count\s*\}\}/gi, String(vars.count))
    .replace(/\{\{\s*today\s*\}\}/gi, vars.today);
}

function slugifyOutputName(name: string, fallback: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || fallback;
}

export function renderOutputDocument(
  out: ContainerOutputDef,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks?: ContainerBlock[],
  runtimeParams?: OutputRuntimeParams,
): RenderedOutputDoc {
  if (out.docSpec && out.docSpec.version === 2) {
    return renderStudioDocument(
      out,
      out.docSpec,
      container,
      allNodes,
      allBlocks ?? [],
      runtimeParams,
    );
  }
  const items = filterNodesForOutput(out, container, allNodes);
  const propKeys = resolveOutputPropsList(out, items);
  const includeBody = out.includeBody !== false;
  const layout: OutputLayout = out.layout ?? "table";
  const pageSize: OutputPageSize = out.pageSize === "a4" ? "a4" : "letter";
  const today = new Date().toISOString().slice(0, 10);
  const vars = {
    container: container.title,
    output: out.name,
    count: items.length,
    today,
  };
  const headerText = out.headerText?.trim()
    ? interpolateOutputText(out.headerText.trim(), vars)
    : "";
  const footerText = out.footerText?.trim()
    ? interpolateOutputText(out.footerText.trim(), vars)
    : `Generated from ${container.title} · ${today}`;
  const baseSlug = slugifyOutputName(out.name, slugifyOutputName(container.title, "output"));

  // 1. JSON
  if (out.kind === "json") {
    const content = JSON.stringify(
      {
        output: out.name,
        container: container.title,
        generated_at: new Date().toISOString(),
        header: headerText || undefined,
        count: items.length,
        items: items.map((n) => {
          const picked: Record<string, PropValue> = {};
          for (const k of propKeys) {
            if (n.props[k] !== undefined) picked[k] = n.props[k];
          }
          return {
            id: n.id,
            title: n.title,
            models: n.models,
            props: picked,
            ...(includeBody ? { body_md: n.body_md } : {}),
            updated_at: n.updated_at,
          };
        }),
      },
      null,
      2,
    );
    return {
      content,
      mime: "application/json;charset=utf-8",
      ext: "json",
      filename: `${baseSlug}.json`,
      itemCount: items.length,
    };
  }

  // 2. CSV
  if (out.kind === "csv") {
    const cols = ["title", ...propKeys, ...(includeBody ? ["body_md"] : [])];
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
            const v = n.props[c];
            return esc(v === undefined ? "" : String(v));
          })
          .join(","),
      );
    }
    return {
      content: rows.join("\n"),
      mime: "text/csv;charset=utf-8",
      ext: "csv",
      filename: `${baseSlug}.csv`,
      itemCount: items.length,
    };
  }

  // 3. Markdown
  if (out.kind === "markdown") {
    const parts: string[] = [`# ${out.name || container.title}`];
    if (headerText) parts.push(`\n${headerText}`);
    parts.push(`\n_${container.title} · ${items.length} ${items.length === 1 ? "entry" : "entries"} · ${today}_\n`);

    if (layout === "table") {
      const cols = ["Title", ...propKeys];
      const cell = (v: string) => v.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
      parts.push(`| ${cols.map(cell).join(" | ")} |`);
      parts.push(`| ${cols.map(() => "---").join(" | ")} |`);
      for (const n of items) {
        const vals = [
          n.title,
          ...propKeys.map((k) => {
            const v = n.props[k];
            if (typeof v === "boolean") return v ? "Yes" : "No";
            return v === undefined ? "" : String(v);
          }),
        ];
        parts.push(`| ${vals.map(cell).join(" | ")} |`);
      }
      if (includeBody) {
        const withNotes = items.filter((n) => n.body_md.trim().length > 0);
        if (withNotes.length > 0) {
          parts.push("\n## Notes\n");
          for (const n of withNotes) {
            parts.push(`### ${n.title}\n${n.body_md.trim()}\n`);
          }
        }
      }
    } else {
      for (const n of items) {
        parts.push(`## ${n.title}`);
        const propLines = propKeys
          .filter((k) => n.props[k] !== undefined && n.props[k] !== "")
          .map((k) => {
            const v = n.props[k];
            return `- **${k}:** ${typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)}`;
          });
        if (propLines.length > 0) parts.push(propLines.join("\n"));
        if (includeBody && n.body_md.trim()) parts.push(`\n${n.body_md.trim()}`);
        parts.push("");
      }
    }

    if (footerText) parts.push(`\n---\n_${footerText}_`);
    return {
      content: parts.join("\n"),
      mime: "text/markdown;charset=utf-8",
      ext: "md",
      filename: `${baseSlug}.md`,
      itemCount: items.length,
    };
  }

  // 4. PDF & HTML (Publication-quality print-ready HTML)
  const formatCellHtml = (val: PropValue | undefined): string => {
    if (val === undefined || val === "") return '<span class="empty">—</span>';
    if (typeof val === "boolean") {
      return val ? '<span class="badge yes">✓ Yes</span>' : '<span class="badge">No</span>';
    }
    const s = String(val);
    if (/^https?:\/\//i.test(s)) {
      return `<a href="${escapeHtml(s)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s)}</a>`;
    }
    return escapeHtml(s);
  };

  let bodyHtml = "";
  if (items.length === 0) {
    bodyHtml = `<div class="empty-box">No entries matched this output definition.</div>`;
  } else if (layout === "table") {
    const headCells = [
      "<th>Name</th>",
      ...propKeys.map((k) => `<th>${escapeHtml(k)}</th>`),
    ].join("");
    const rowsHtml = items
      .map((n) => {
        const cells = [
          `<td class="col-title"><strong>${escapeHtml(n.title)}</strong>${
            includeBody && n.body_md.trim()
              ? `<div class="cell-notes">${renderSimpleMarkdownHtml(n.body_md.trim())}</div>`
              : ""
          }</td>`,
          ...propKeys.map((k) => `<td>${formatCellHtml(n.props[k])}</td>`),
        ].join("");
        return `<tr>${cells}</tr>`;
      })
      .join("\n");
    bodyHtml = `<table><thead><tr>${headCells}</tr></thead><tbody>${rowsHtml}</tbody></table>`;
  } else if (layout === "cards") {
    const cardsHtml = items
      .map((n) => {
        const metaItems = propKeys
          .filter((k) => n.props[k] !== undefined && n.props[k] !== "")
          .map(
            (k) =>
              `<div class="card-prop"><span class="prop-k">${escapeHtml(k)}</span><span class="prop-v">${formatCellHtml(n.props[k])}</span></div>`,
          )
          .join("");
        const notes =
          includeBody && n.body_md.trim()
            ? `<div class="card-notes">${renderSimpleMarkdownHtml(n.body_md.trim())}</div>`
            : "";
        return `<article class="card"><h3>${escapeHtml(n.title)}</h3>${
          metaItems ? `<div class="card-props">${metaItems}</div>` : ""
        }${notes}</article>`;
      })
      .join("\n");
    bodyHtml = `<div class="card-grid">${cardsHtml}</div>`;
  } else {
    // Full Document layout
    const sectionsHtml = items
      .map((n) => {
        const metaRows = propKeys
          .filter((k) => n.props[k] !== undefined && n.props[k] !== "")
          .map(
            (k) =>
              `<div class="doc-meta-row"><span class="prop-k">${escapeHtml(k)}</span><span class="prop-v">${formatCellHtml(n.props[k])}</span></div>`,
          )
          .join("");
        const notes =
          includeBody && n.body_md.trim()
            ? `<div class="doc-notes">${renderSimpleMarkdownHtml(n.body_md.trim())}</div>`
            : "";
        return `<section class="doc-entry"><h2>${escapeHtml(n.title)}</h2>${
          metaRows ? `<div class="doc-meta">${metaRows}</div>` : ""
        }${notes}</section>`;
      })
      .join("\n");
    bodyHtml = `<div class="doc-list">${sectionsHtml}</div>`;
  }

  const pageSizeCss = pageSize === "a4" ? "A4" : "letter";
  const filterNote = out.filterField?.trim()
    ? ` · Filter: ${out.filterField.trim()}${out.filterEquals?.trim() ? ` = ${out.filterEquals.trim()}` : ""}`
    : "";

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(out.name || container.title)}</title>
<style>
  @page { size: ${pageSizeCss}; margin: 16mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #18181b;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
    font-size: 12.5px;
    line-height: 1.55;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    max-width: 820px;
    margin: 0 auto;
    padding: 28px 32px;
  }
  @media print {
    .page { max-width: none; padding: 0; }
  }
  header.doc-head {
    padding-bottom: 14px;
    margin-bottom: 20px;
    border-bottom: 1.5px solid #18181b;
  }
  .doc-kicker {
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #71717a;
    margin-bottom: 4px;
  }
  h1 {
    margin: 0;
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.2;
  }
  .doc-subtitle {
    margin-top: 6px;
    color: #3f3f46;
    font-size: 13px;
    white-space: pre-wrap;
  }
  .doc-stats {
    margin-top: 8px;
    font-size: 11px;
    color: #71717a;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  th {
    text-align: left;
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #52525b;
    padding: 8px 10px 8px 0;
    border-bottom: 1px solid #d4d4d8;
    font-weight: 600;
  }
  td {
    padding: 9px 10px 9px 0;
    border-bottom: 1px solid #f4f4f5;
    vertical-align: top;
  }
  tr { break-inside: avoid; }
  .col-title { min-width: 160px; }
  .cell-notes {
    margin-top: 4px;
    color: #52525b;
    font-size: 11.5px;
  }
  .cell-notes p { margin: 2px 0; }
  .empty { color: #a1a1aa; }
  .badge {
    display: inline-block;
    padding: 1px 7px;
    border-radius: 4px;
    background: #f4f4f5;
    color: #3f3f46;
    font-size: 11px;
    font-weight: 500;
  }
  .badge.yes { background: #e4e4e7; color: #18181b; }
  .card-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }
  .card {
    border: 1px solid #e4e4e7;
    border-radius: 8px;
    padding: 12px 14px;
    break-inside: avoid;
  }
  .card h3 {
    margin: 0 0 8px 0;
    font-size: 14px;
    font-weight: 600;
  }
  .card-props {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 8px;
  }
  .card-prop, .doc-meta-row {
    display: flex;
    gap: 10px;
    font-size: 11.5px;
  }
  .prop-k {
    color: #71717a;
    min-width: 90px;
    flex-shrink: 0;
  }
  .prop-v { color: #18181b; word-break: break-word; }
  .card-notes, .doc-notes {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid #f4f4f5;
    color: #27272a;
  }
  .doc-entry {
    padding: 14px 0;
    border-bottom: 1px solid #e4e4e7;
    break-inside: avoid;
  }
  .doc-entry:last-child { border-bottom: none; }
  .doc-entry h2 {
    margin: 0 0 8px 0;
    font-size: 16px;
    font-weight: 650;
  }
  .doc-meta {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 18px;
    margin-bottom: 6px;
  }
  h3, h4, h5, h6 { margin: 8px 0 4px 0; font-weight: 600; }
  p { margin: 4px 0; }
  ul, ol { margin: 4px 0 6px 18px; padding: 0; }
  ul.task-list { list-style: none; margin-left: 0; }
  li.task-item { display: flex; align-items: baseline; gap: 6px; margin: 2px 0; }
  .task-box {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 12px;
    height: 12px;
    border: 1px solid #a1a1aa;
    border-radius: 2px;
    font-size: 9px;
    flex-shrink: 0;
  }
  .task-box.done { background: #18181b; border-color: #18181b; color: #fff; }
  blockquote {
    margin: 6px 0;
    padding: 2px 10px;
    border-left: 2px solid #d4d4d8;
    color: #52525b;
  }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    background: #f4f4f5;
    padding: 1px 4px;
    border-radius: 3px;
  }
  pre {
    background: #f4f4f5;
    padding: 8px 10px;
    border-radius: 5px;
    overflow-x: auto;
    font-size: 11px;
  }
  pre code { background: none; padding: 0; }
  a { color: #18181b; text-decoration: underline; }
  .wikilink { font-weight: 500; text-decoration: underline dotted; }
  .empty-box {
    padding: 24px;
    text-align: center;
    color: #71717a;
    border: 1px dashed #d4d4d8;
    border-radius: 8px;
  }
  footer.doc-foot {
    margin-top: 24px;
    padding-top: 10px;
    border-top: 1px solid #e4e4e7;
    font-size: 11px;
    color: #71717a;
    display: flex;
    justify-content: space-between;
  }
</style>
</head>
<body>
  <div class="page">
    <header class="doc-head">
      <div class="doc-kicker">${escapeHtml(container.title)}</div>
      <h1>${escapeHtml(out.name || container.title)}</h1>
      ${headerText ? `<div class="doc-subtitle">${escapeHtml(headerText)}</div>` : ""}
      <div class="doc-stats">${items.length} ${items.length === 1 ? "entry" : "entries"} · ${escapeHtml(today)}${escapeHtml(filterNote)}</div>
    </header>
    <main>${bodyHtml}</main>
    <footer class="doc-foot">
      <span>${escapeHtml(footerText)}</span>
      <span>Trackr</span>
    </footer>
  </div>
</body>
</html>`;

  return {
    content: html,
    mime: "text/html;charset=utf-8",
    ext: out.kind === "pdf" ? "pdf" : "html",
    filename: `${baseSlug}.${out.kind === "pdf" ? "pdf" : "html"}`,
    itemCount: items.length,
  };
}

export function executeDocumentOutput(
  out: ContainerOutputDef,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks?: ContainerBlock[],
  runtimeParams?: OutputRuntimeParams,
): { ok: boolean; detail: string } {
  const rendered = renderOutputDocument(out, container, allNodes, allBlocks, runtimeParams);

  if (out.kind === "pdf") {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.setAttribute("aria-hidden", "true");
    document.body.appendChild(iframe);

    const win = iframe.contentWindow;
    const doc = iframe.contentDocument;
    if (!win || !doc) {
      iframe.remove();
      return { ok: false, detail: "Browser blocked print frame" };
    }
    doc.open();
    doc.write(rendered.content);
    doc.close();

    const cleanup = () => {
      setTimeout(() => iframe.remove(), 300);
    };
    win.addEventListener("afterprint", cleanup, { once: true });
    // Trigger print after layout paints
    setTimeout(() => {
      win.focus();
      win.print();
    }, 80);
    // Fallback cleanup in case afterprint doesn't fire
    setTimeout(() => {
      if (iframe.isConnected) iframe.remove();
    }, 60_000);

    return {
      ok: true,
      detail: `Opened Print / Save as PDF (${rendered.itemCount} ${rendered.itemCount === 1 ? "entry" : "entries"})`,
    };
  }

  const blob = new Blob([rendered.content], { type: rendered.mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = rendered.filename;
  a.click();
  URL.revokeObjectURL(url);
  return {
    ok: true,
    detail: `Downloaded ${rendered.filename} (${rendered.itemCount} ${rendered.itemCount === 1 ? "entry" : "entries"})`,
  };
}
