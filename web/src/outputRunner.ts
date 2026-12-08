import type { ContainerBlock, TrackrNode } from "./api";
import { renderStudioDocument, specForOutput, type OutputRuntimeParams } from "./outputStudio";
import type { ContainerOutputDef, RenderedOutputDoc } from "./reports";

/* --- Running a report: render it, then print (PDF) or download the file --- */

/** Renders a report with the Studio; older v1 reports render through their converted spec. */
export function renderOutputDocument(
  out: ContainerOutputDef,
  container: TrackrNode,
  allNodes: TrackrNode[],
  allBlocks?: ContainerBlock[],
  runtimeParams?: OutputRuntimeParams,
): RenderedOutputDoc {
  return renderStudioDocument(out, specForOutput(out, container, allNodes), container, allNodes, allBlocks ?? [], runtimeParams);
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
