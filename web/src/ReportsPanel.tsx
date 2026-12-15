import { createEffect, createSignal, For, lazy, Loading, onSettled, Show } from "solid-js";
import type { PageBlock, ModelForm, TrackrNode } from "./api";
import { ReportStudioModal, RunReportModal } from "./ReportBuilderModal";
import { executeDocumentReport } from "./reportRunner";
import type { ReportBlueprintId, ReportDocSpec } from "./reportStudio";
import { REPORT_KIND_META, type ReportDef, type ReportKind } from "./reports";

const QuickReportWizard = lazy(() => import("./reportBuilder/QuickReportWizard"), {
  export: "QuickReportWizard",
});

const STARTERS: { id: ReportBlueprintId; icon: string; label: string; hint: string }[] = [
  { id: "invoice", icon: "▣", label: "Invoice", hint: "Line items with totals and tax" },
  { id: "timesheet", icon: "⊞", label: "Work log", hint: "Entries between two dates" },
  { id: "report", icon: "Σ", label: "Summary", hint: "Key numbers and a table" },
];

/** Reports: saved documents built from this container's items, run on demand. */
export function ReportsPanel(props: {
  container: TrackrNode;
  reports: ReportDef[];
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  formsByModel: Record<string, ModelForm>;
  onSave: (def: Omit<ReportDef, "id" | "containerId">, existingId?: number) => Promise<void>;
  onDelete: (out: ReportDef) => Promise<void>;
  onNotify?: (msg: string) => void;
  /** A report id to open in the Studio (e.g. from a run window elsewhere), or "new" for a blank one; cleared via onStudioOpened. */
  openStudioFor?: number | "new" | null;
  onStudioOpened?: () => void;
}) {
  const [studio, setStudio] = createSignal<{
    initial: ReportDef | null;
    blueprint?: ReportBlueprintId;
    draft?: { name: string; kind: ReportKind; spec: ReportDocSpec };
  } | null>(null);
  const [quickWizardOpen, setQuickWizardOpen] = createSignal(false);
  const [running, setRunning] = createSignal<ReportDef | null>(null);
  const [confirmDelete, setConfirmDelete] = createSignal<number | null>(null);

  createEffect(
    () => props.openStudioFor ?? null,
    (id) => {
      if (id === null) return;
      if (id === "new") {
        setStudio({ initial: null, blueprint: "blank" });
      } else {
        const report = props.reports.find((r) => r.id === id);
        if (report) setStudio({ initial: report });
      }
      props.onStudioOpened?.();
    },
  );

  onSettled(() => {
    // The Studio handles its own Escape (it may have unsaved edits); this only closes the preview.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || studio()) return;
      if (running()) setRunning(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function describe(out: ReportDef): string {
    const spec = out.docSpec;
    const parts = [REPORT_KIND_META[out.kind].label];
    const sources = spec.sources.map((s) => s.name).filter(Boolean);
    if (sources.length) parts.push(`from ${sources.join(", ")}`);
    if (spec.params.length) parts.push(`asks for ${spec.params.map((p) => p.label || p.key).join(", ")}`);
    return parts.join(" · ");
  }

  function run(out: ReportDef) {
    if (out.docSpec.params.length > 0) {
      setRunning(out);
      return;
    }
    const res = executeDocumentReport(out, props.container, props.allNodes, props.allBlocks, undefined, props.formsByModel);
    props.onNotify?.(res.detail);
  }

  return (
    <div class="csettings-stack">
      <div class="muted" style="font-size: 13px">
        A report turns the pages in this page into a printable page or a CSV, Markdown or JSON file (invoices, work logs,
        digests). Reports run when you click them; to send data somewhere automatically, use Automations.
      </div>

      <div class="reports-starters">
        <button type="button" class="btn compact primary" onClick={() => setQuickWizardOpen(true)}>
          + Quick report
        </button>
        <button type="button" class="btn compact" onClick={() => setStudio({ initial: null, blueprint: "blank" })}>
          Studio
        </button>
        <span class="muted">or start from</span>
        <For each={STARTERS}>
          {(s) => (
            <button type="button" class="preset-pill" title={s.hint} onClick={() => setStudio({ initial: null, blueprint: s.id })}>
              {s.icon} {s.label}
            </button>
          )}
        </For>
      </div>

      <Show when={props.reports.length > 0} fallback={<div class="empty-state muted">No reports yet. Make one with + New report, or start from a template above.</div>}>
        <div class="reports-list">
          <For each={props.reports}>
            {(out) => (
              <div class="reports-row">
                <span class="reports-icon">{REPORT_KIND_META[out.kind].icon}</span>
                <div class="reports-text">
                  <strong>{out.name}</strong>
                  <span class="muted">{describe(out)}</span>
                </div>
                <div class="row" style="gap: 6px">
                  <button type="button" class="btn compact primary" onClick={() => run(out)}>
                    {out.kind === "pdf" ? "Print / PDF" : `↓ ${REPORT_KIND_META[out.kind].shortLabel}`}
                  </button>
                  <button type="button" class="btn compact" onClick={() => setRunning(out)}>
                    Preview
                  </button>
                  <button type="button" class="btn compact" onClick={() => setStudio({ initial: out })}>
                    Edit
                  </button>
                  <Show
                    when={confirmDelete() === out.id}
                    fallback={
                      <button type="button" class="btn compact" onClick={() => setConfirmDelete(out.id)}>
                        Delete
                      </button>
                    }
                  >
                    <button
                      type="button"
                      class="btn compact danger"
                      onBlur={() => setConfirmDelete(null)}
                      onClick={() => {
                        setConfirmDelete(null);
                        void props.onDelete(out);
                      }}
                    >
                      Confirm delete
                    </button>
                  </Show>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Show when={quickWizardOpen()}>
        <Loading fallback={null}>
          <QuickReportWizard
            container={props.container}
            allBlocks={props.allBlocks}
            allNodes={props.allNodes}
            formsByModel={props.formsByModel}
            onClose={() => setQuickWizardOpen(false)}
            onSave={(def) => props.onSave(def)}
            onCustomizeInStudio={(draft) => {
              setQuickWizardOpen(false);
              setStudio({ initial: null, draft });
            }}
            onNotify={props.onNotify}
          />
        </Loading>
      </Show>

      <Show when={studio()}>
        {(st) => (
          <ReportStudioModal
            initial={st().initial}
            initialBlueprint={st().blueprint}
            initialDraft={st().draft}
            container={props.container}
            allBlocks={props.allBlocks}
            allNodes={props.allNodes}
            formsByModel={props.formsByModel}
            onClose={() => setStudio(null)}
            onSave={props.onSave}
            onNotify={props.onNotify}
          />
        )}
      </Show>

      <Show when={running()}>
        {(out) => (
          <RunReportModal
            output={out()}
            container={props.container}
            allNodes={props.allNodes}
            allBlocks={props.allBlocks}
            formsByModel={props.formsByModel}
            onClose={() => setRunning(null)}
            onEditInStudio={() => setStudio({ initial: out() })}
            onNotify={props.onNotify}
          />
        )}
      </Show>
    </div>
  );
}
