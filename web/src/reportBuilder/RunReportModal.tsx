// Running a saved report: its params bar and the preview / download modal.
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js";
import { Portal } from "@solidjs/web";
import type { PageBlock, ModelForm, TrackrNode } from "../api";
import { REPORT_KIND_META, type ReportDef } from "../reports";
import { executeDocumentReport, renderReportDocument } from "../reportRunner";
import { IconPencil } from "../Icons";
import {
  distinctValuesForSourceField,
  resolveDefaultRuntimeParams,
  type ReportDocSpec,
  type ReportRuntimeParams,
} from "../reportStudio";
import {
  collectReportOmittedBodyIds,
  getNodeBodyFetcher,
  hydrateReportNodes,
  mergeHydratedNodeBodies,
} from "../reportStudio/evaluate";
import {
  attachPreviewIframeKeyBridge,
  backdropCloser,
  createCopyFlash,
  useDialogA11y,
} from "./studioHelpers";

export function ParameterControlsBar(props: {
  spec: ReportDocSpec;
  values: ReportRuntimeParams;
  container: TrackrNode;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  onChange: (key: string, value: string) => void;
}) {
  return (
    <Show when={props.spec.params.length > 0}>
      <div class="studio-params-bar">
        <For each={props.spec.params}>
          {(p) => {
            const dynamicChoices = () => {
              if (p.type !== "select") return [];
              const out: string[] = [];
              const seen = new Set<string>();
              if (p.sourceField) {
                const src =
                  props.spec.sources.find((s) => s.id === p.sourceId) ?? props.spec.sources[0];
                for (const v of distinctValuesForSourceField(
                  src,
                  p.sourceField,
                  props.container,
                  props.allNodes,
                  props.allBlocks,
                )) {
                  if (!seen.has(v)) {
                    seen.add(v);
                    out.push(v);
                  }
                }
              }
              if (p.choices) {
                for (const c of p.choices.split(",").map((s) => s.trim()).filter(Boolean)) {
                  if (!seen.has(c)) {
                    seen.add(c);
                    out.push(c);
                  }
                }
              }
              return out;
            };
            return (
              <label class="studio-param-field">
                <span>{p.label || p.key}</span>
                <Show
                  when={p.type === "select"}
                  fallback={
                    <input
                      class="input compact"
                      type={p.type === "date" ? "date" : p.type === "number" ? "number" : "text"}
                      step={p.type === "number" ? "any" : undefined}
                      value={props.values[p.key] ?? ""}
                      onInput={(e) => props.onChange(p.key, e.currentTarget.value)}
                    />
                  }
                >
                  <select
                    class="input compact"
                    value={props.values[p.key] ?? ""}
                    onChange={(e) => props.onChange(p.key, e.currentTarget.value)}
                  >
                    <option value="">All</option>
                    <For each={dynamicChoices()}>{(opt) => <option value={opt}>{opt}</option>}</For>
                  </select>
                </Show>
              </label>
            );
          }}
        </For>
      </div>
    </Show>
  );
}

export function RunReportModal(props: {
  output: ReportDef;
  container: TrackrNode;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  /** Model forms, so formula and rollup fields have values. */
  formsByModel?: Record<string, ModelForm>;
  onClose: () => void;
  onEditInStudio?: () => void;
  onDownloadPdf?: (params: ReportRuntimeParams) => Promise<void>;
  onFetchNodeBodies?: (ids: readonly number[]) => Promise<Map<number, string>>;
  onNotify?: (msg: string) => void;
}) {
  const [params, setParams] = createSignal<ReportRuntimeParams>(
    resolveDefaultRuntimeParams(props.output.docSpec),
  );
  const [downloadingPdf, setDownloadingPdf] = createSignal(false);
  const [hydratedBodies, setHydratedBodies] = createSignal<Map<number, string>>(new Map());
  const requestedBodyIds = new Set<number>();
  const { copied, copy } = createCopyFlash();

  const effectiveNodes = createMemo(() => mergeHydratedNodeBodies(props.allNodes, hydratedBodies()));

  const resolveBodyLoader = () => {
    if (props.onFetchNodeBodies) return props.onFetchNodeBodies;
    const fetcher = getNodeBodyFetcher();
    if (fetcher && props.container.workspace_id > 0) {
      return (ids: readonly number[]) => fetcher(props.container.workspace_id, ids);
    }
    return null;
  };

  createEffect(
    () =>
      collectReportOmittedBodyIds(
        props.output.docSpec,
        props.container,
        effectiveNodes(),
        props.allBlocks,
        props.formsByModel,
      ),
    (omittedIds) => {
      const pending = omittedIds.filter((id) => !requestedBodyIds.has(id));
      if (pending.length === 0) return;
      const loader = resolveBodyLoader();
      if (!loader) return;
      for (const id of pending) requestedBodyIds.add(id);
      void loader(pending)
        .then((map) => {
          if (map.size === 0) return;
          setHydratedBodies((prev) => {
            const next = new Map(prev);
            for (const [id, body] of map) next.set(id, body);
            return next;
          });
        })
        .catch(() => {
          for (const id of pending) requestedBodyIds.delete(id);
        });
    },
  );

  const runClientExport = async () => {
    const hydrated = await hydrateReportNodes(
      props.output.docSpec,
      props.container,
      effectiveNodes(),
      props.allBlocks,
      resolveBodyLoader(),
      props.formsByModel,
    );
    const res = executeDocumentReport(
      props.output,
      props.container,
      hydrated,
      props.allBlocks,
      params(),
      props.formsByModel,
    );
    props.onNotify?.(res.detail);
  };

  const rendered = createMemo(() =>
    renderReportDocument(
      props.output,
      props.container,
      effectiveNodes(),
      props.allBlocks,
      params(),
      props.formsByModel,
    ),
  );

  const isHtml = () => props.output.kind === "pdf" || props.output.kind === "html";
  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);

  return (
    <Portal>
    <div class="modal-backdrop" {...backdropCloser(props.onClose)}>
      <div
        ref={dialogRef}
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-label={props.output.name}
        style="max-width: 920px; width: 94vw"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <div class="row" style="gap: 8px">
            <span class="pill accent">
              {REPORT_KIND_META[props.output.kind].icon}{" "}
              {REPORT_KIND_META[props.output.kind].shortLabel}
            </span>
            <h3>{props.output.name}</h3>
            <span class="muted" style="font-size: 12px">
              {rendered().itemCount} {rendered().itemCount === 1 ? "row" : "rows"}
            </span>
          </div>
          <div class="row" style="gap: 6px">
            <Show when={props.onEditInStudio}>
              <button
                type="button"
                class="btn compact"
                onClick={() => {
                  props.onClose();
                  props.onEditInStudio?.();
                }}
              >
                <IconPencil size={12} /> Studio
              </button>
            </Show>
            <button type="button" class="btn compact" onClick={() => void copy(rendered().content)}>
              {copied() ? "✓ Copied" : "Copy"}
            </button>
            <Show
              when={props.output.kind === "pdf" && props.onDownloadPdf}
              fallback={
                <button
                  type="button"
                  class="btn compact primary"
                  onClick={() => void runClientExport()}
                >
                  {props.output.kind === "pdf"
                    ? "↓ Print / Save as PDF"
                    : `↓ Download ${rendered().filename}`}
                </button>
              }
            >
              <>
                <button
                  type="button"
                  class="btn compact"
                  onClick={() => void runClientExport()}
                >
                  Print
                </button>
                <button
                  type="button"
                  class="btn compact primary"
                  disabled={downloadingPdf()}
                  onClick={() => {
                    if (downloadingPdf() || !props.onDownloadPdf) return;
                    setDownloadingPdf(true);
                    void props.onDownloadPdf(params()).finally(() => setDownloadingPdf(false));
                  }}
                >
                  {downloadingPdf() ? "Rendering PDF…" : "↓ Download PDF"}
                </button>
              </>
            </Show>
            <button type="button" class="icon-btn" onClick={props.onClose}>
              ×
            </button>
          </div>
        </div>

        <ParameterControlsBar
          spec={props.output.docSpec}
          values={params()}
          container={props.container}
          allNodes={props.allNodes}
          allBlocks={props.allBlocks}
          onChange={(k, v) => setParams((prev) => ({ ...prev, [k]: v }))}
        />

        <Show
          when={isHtml()}
          fallback={<pre class="csettings-code" style="max-height: 68vh">{rendered().content}</pre>}
        >
          <iframe
            class="report-preview-frame"
            style="height: 68vh"
            title={`Preview ${props.output.name}`}
            sandbox="allow-same-origin"
            srcdoc={rendered().content}
            onLoad={(e) => attachPreviewIframeKeyBridge(e.currentTarget)}
          />
        </Show>
      </div>
    </div>
    </Portal>
  );
}
