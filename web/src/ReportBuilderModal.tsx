import "./styles/08-settings.css";
import "./styles/07-modals-lazy.css";
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import { parseFlatDcf } from "./api";
import { IconX } from "./Icons";
import {
  REPORT_KIND_META,
  type ReportDef,
  type ReportKind,
} from "./reports";
import { executeDocumentReport, renderReportDocument } from "./reportRunner";
import {
  collectReportOmittedBodyIds,
  getNodeBodyFetcher,
  hydrateReportNodes,
  mergeHydratedNodeBodies,
} from "./reportStudio/evaluate";
import {
  buildReportBlueprint,
  discoverSourceDateFields,
  discoverSourceFields,
  evaluateStudioSpec,
  firstUnusedName,
  makeStudioId,
  normalizeReportSpecFilters,
  renameSpecParamKey,
  REPORT_FORMATS,
  resolveDefaultRuntimeParams,
  type ReportBlueprintId,
  type ReportDataSource,
  type ReportDocBlock,
  type ReportDocSpec,
  type ReportParamDef,
  type ReportRuntimeParams,
  type ReportSourceFilterRule,
} from "./reportStudio";
import {
  attachPreviewIframeKeyBridge,
  backdropCloser,
  cloneSpec,
  createCopyFlash,
  isEditableElement,
  newStudioBlock,
  useDialogA11y,
  type StudioEditor,
  type StudioModalProps,
} from "./reportBuilder/studioHelpers";
import { BlocksTab } from "./reportBuilder/BlocksTab";
import { DataSourcesTab, ParamsTab } from "./reportBuilder/DataTab";
import { StyleTab } from "./reportBuilder/StyleTab";
import { ParameterControlsBar } from "./reportBuilder/RunReportModal";

export { RunReportModal } from "./reportBuilder/RunReportModal";

/** The Report Studio: a side-by-side report editor and live preview. */
export function ReportStudioModal(props: StudioModalProps) {
  const starter = props.initial
    ? { name: props.initial.name, spec: normalizeReportSpecFilters(cloneSpec(props.initial.docSpec)) }
    : props.initialDraft
      ? { name: props.initialDraft.name, spec: normalizeReportSpecFilters(cloneSpec(props.initialDraft.spec)) }
      : buildReportBlueprint(
          props.initialBlueprint ?? "invoice",
          props.container,
          props.allBlocks,
          props.allNodes,
          props.formsByModel,
        );

  const initialName = props.initial?.name || props.initialDraft?.name || starter.name;
  const initialKind: ReportKind =
    props.initial && REPORT_FORMATS.includes(props.initial.kind)
      ? props.initial.kind
      : props.initialDraft && REPORT_FORMATS.includes(props.initialDraft.kind)
        ? props.initialDraft.kind
        : "pdf";
  // What was last saved (or opened); closing with anything else asks first.
  const savedSnapshot = JSON.stringify({ name: initialName, kind: initialKind, spec: starter.spec });
  const [name, setName] = createSignal(initialName);
  const [kind, setKind] = createSignal<ReportKind>(initialKind);
  const [spec, setSpec] = createSignal<ReportDocSpec>(starter.spec);
  const [runtimeParams, setRuntimeParams] = createSignal<ReportRuntimeParams>(
    resolveDefaultRuntimeParams(starter.spec),
  );
  const [tab, setTab] = createSignal<"blocks" | "data" | "params" | "style">("blocks");
  const [mobilePane, setMobilePane] = createSignal<"edit" | "preview">("edit");
  const [expandedBlockId, setExpandedBlockId] = createSignal<string>(
    starter.spec.blocks.find((b) => b.kind === "table")?.id ?? starter.spec.blocks[0]?.id ?? "",
  );
  const [saving, setSaving] = createSignal(false);
  const [saveError, setSaveError] = createSignal("");
  const [hydratedBodies, setHydratedBodies] = createSignal<Map<number, string>>(new Map());
  const requestedBodyIds = new Set<number>();
  const { copied, copy } = createCopyFlash();
  const [confirmClose, setConfirmClose] = createSignal(false);
  let modalEl: HTMLDivElement | undefined;
  useDialogA11y(() => modalEl);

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
    () => collectReportOmittedBodyIds(spec(), props.container, effectiveNodes(), props.allBlocks, props.formsByModel),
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

  const isDirty = () => JSON.stringify({ name: name(), kind: kind(), spec: spec() }) !== savedSnapshot;

  function requestClose() {
    if (saving()) return;
    if (isDirty()) setConfirmClose(true);
    else props.onClose();
  }

  // Escape in a field only leaves the field; elsewhere it closes (asking first when there are unsaved edits).
  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      if (confirmClose()) {
        setConfirmClose(false);
        return;
      }
      const active = document.activeElement;
      if (isEditableElement(active) && modalEl?.contains(active)) {
        active.blur();
        return;
      }
      requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const availableCollections = createMemo(() =>
    props.allBlocks
      .filter((b) => b.kind === "collection")
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        const host = props.allNodes.find((n) => n.id === b.container_id);
        return {
          block: b,
          tag: (cfg.collection_tag || "").trim(),
          title: cfg.title || "Collection",
          pageTitle: host?.title ?? "Page",
          isLocal: b.container_id === props.container.id,
        };
      })
      .sort((a, b) => (a.isLocal === b.isLocal ? a.title.localeCompare(b.title) : a.isLocal ? -1 : 1)),
  );

  const draftReportDef = createMemo((): ReportDef => ({
    id: props.initial?.id ?? 0,
    containerId: props.container.id,
    name: name().trim() || "Untitled report",
    kind: kind(),
    docSpec: spec(),
  }));

  const evaluated = createMemo(() =>
    evaluateStudioSpec(
      spec(),
      name().trim() || "Untitled report",
      props.container,
      effectiveNodes(),
      props.allBlocks,
      runtimeParams(),
      props.formsByModel,
    ),
  );

  const rendered = createMemo(() =>
    renderReportDocument(
      draftReportDef(),
      props.container,
      effectiveNodes(),
      props.allBlocks,
      runtimeParams(),
      props.formsByModel,
    ),
  );

  function updateSpec(mut: (prev: ReportDocSpec) => ReportDocSpec) {
    setSpec((prev) => mut(prev));
  }

  function applyBlueprint(bp: ReportBlueprintId) {
    const built = buildReportBlueprint(
      bp,
      props.container,
      props.allBlocks,
      props.allNodes,
      props.formsByModel,
    );
    if (!props.initial) setName(built.name);
    setSpec(built.spec);
    setRuntimeParams(resolveDefaultRuntimeParams(built.spec));
    setExpandedBlockId(
      built.spec.blocks.find((b) => b.kind === "table")?.id ?? built.spec.blocks[0]?.id ?? "",
    );
  }

  function patchBlock(blockId: string, updater: (b: ReportDocBlock) => ReportDocBlock) {
    updateSpec((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b) => (b.id === blockId ? updater(b) : b)),
    }));
  }

  function moveBlock(blockId: string, dir: -1 | 1) {
    updateSpec((prev) => {
      const list = [...prev.blocks];
      const idx = list.findIndex((b) => b.id === blockId);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= list.length) return prev;
      const [moved] = list.splice(idx, 1);
      list.splice(target, 0, moved);
      return { ...prev, blocks: list };
    });
  }

  function removeBlock(blockId: string) {
    updateSpec((prev) => ({
      ...prev,
      blocks: prev.blocks.filter((b) => b.id !== blockId),
    }));
  }

  function addBlock(blockKind: ReportDocBlock["kind"]) {
    const created = newStudioBlock(blockKind, spec(), (src) =>
      discoverSourceFields(src, props.container, props.allNodes, props.allBlocks, props.formsByModel),
    );
    updateSpec((prev) => ({ ...prev, blocks: [...prev.blocks, created] }));
    setExpandedBlockId(created.id);
  }

  function addDataSource() {
    const firstCol = availableCollections()[0];
    const src: ReportDataSource = {
      id: makeStudioId("src"),
      name: firstUnusedName("table", spec().sources.map((s) => s.name)),
      collectionBlockId: firstCol?.block.id,
      collectionTag: firstCol?.tag || undefined,
      sortDir: "asc",
    };
    updateSpec((prev) => ({ ...prev, sources: [...prev.sources, src] }));
  }

  function patchSource(srcId: string, patch: Partial<ReportDataSource>) {
    updateSpec((prev) => ({
      ...prev,
      sources: prev.sources.map((s) => (s.id === srcId ? { ...s, ...patch } : s)),
    }));
  }

  function removeSource(srcId: string) {
    if (spec().sources.length <= 1) return;
    updateSpec((prev) => ({
      ...prev,
      sources: prev.sources.filter((s) => s.id !== srcId),
    }));
  }

  function addParam() {
    const key = firstUnusedName("param_", spec().params.map((p) => p.key));
    const p: ReportParamDef = {
      id: makeStudioId("p"),
      key,
      label: `Parameter ${key.slice("param_".length)}`,
      type: "text",
      defaultValue: "",
    };
    updateSpec((prev) => ({ ...prev, params: [...prev.params, p] }));
    setRuntimeParams((prev) => ({ ...prev, [key]: "" }));
  }

  function patchParam(paramId: string, patch: Partial<ReportParamDef>) {
    const oldParam = spec().params.find((p) => p.id === paramId);
    updateSpec((prev) => {
      const withParams = {
        ...prev,
        params: prev.params.map((p) => (p.id === paramId ? { ...p, ...patch } : p)),
      };
      if (oldParam && patch.key !== undefined && patch.key !== oldParam.key) {
        return renameSpecParamKey(withParams, oldParam.key, patch.key);
      }
      return withParams;
    });
    if (oldParam && patch.key !== undefined && patch.key !== oldParam.key) {
      const oldKey = oldParam.key;
      const newKey = patch.key;
      setRuntimeParams((prev) => {
        const next = { ...prev };
        next[newKey] = next[oldKey] ?? "";
        delete next[oldKey];
        return next;
      });
    }
    // A new default shows in the preview right away.
    if (oldParam && patch.defaultValue !== undefined) {
      const key = patch.key ?? oldParam.key;
      const resolved = resolveDefaultRuntimeParams({ ...spec(), params: [{ ...oldParam, ...patch }] })[key] ?? "";
      setRuntimeParams((prev) => ({ ...prev, [key]: resolved }));
    }
  }

  function removeParam(paramId: string) {
    updateSpec((prev) => ({
      ...prev,
      params: prev.params.filter((p) => p.id !== paramId),
    }));
  }

  async function handleSave() {
    if (saving()) return;
    setSaveError("");
    setSaving(true);
    try {
      await props.onSave(
        {
          name: name().trim() || "Untitled report",
          kind: kind(),
          docSpec: spec(),
        },
        props.initial?.id,
      );
      props.onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save report.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRunNow() {
    const hydrated = await hydrateReportNodes(
      spec(),
      props.container,
      effectiveNodes(),
      props.allBlocks,
      resolveBodyLoader(),
      props.formsByModel,
    );
    const res = executeDocumentReport(
      draftReportDef(),
      props.container,
      hydrated,
      props.allBlocks,
      runtimeParams(),
      props.formsByModel,
    );
    props.onNotify?.(res.detail);
  }

  const isHtmlPreview = () => kind() === "pdf" || kind() === "html";

  const studio: StudioEditor = {
    modal: props,
    spec,
    evaluated,
    availableCollections,
    expandedBlockId,
    setExpandedBlockId,
    updateSpec,
    addBlock,
    patchBlock,
    moveBlock,
    removeBlock,
    addDataSource,
    patchSource,
    removeSource,
    addParam,
    patchParam,
    removeParam,
  };

  return (
    <Portal>
    <div class="modal-backdrop studio-modal-backdrop" {...backdropCloser(requestClose)}>
      <div
        class="modal studio-modal"
        ref={modalEl}
        role="dialog"
        aria-modal="true"
        aria-label={name() || "Report Studio"}
        onClick={(e) => e.stopPropagation()}
      >
        <Show when={confirmClose()}>
          <div
            class="studio-confirm-close row"
            role="alertdialog"
            style="gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--border); background: var(--subtle-bg)"
          >
            <span style="flex: 1">This report has unsaved changes. Close without saving?</span>
            <button type="button" class="btn compact" onClick={() => setConfirmClose(false)}>
              Keep editing
            </button>
            <button type="button" class="btn compact danger" onClick={() => props.onClose()}>
              Discard changes
            </button>
          </div>
        </Show>
        {/* Top Studio Toolbar */}
        <div class="studio-topbar">
          <div class="row studio-topbar-main" style="gap: 8px; flex: 1; min-width: 0">
            <button
              type="button"
              class="btn compact studio-mobile-close-btn"
              onClick={requestClose}
            >
              <IconX size={13} /> Close
            </button>
            <span class="pill accent studio-kind-badge">
              {REPORT_KIND_META[kind()].icon} {REPORT_KIND_META[kind()].shortLabel}
            </span>
            <input
              class="input compact studio-name-input"
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
              placeholder="Report name (e.g. Customer invoice)"
            />
            <div class="segmented studio-format-desktop">
              <For each={REPORT_FORMATS}>
                {(k) => (
                  <button
                    type="button"
                    class={kind() === k ? "active" : ""}
                    onClick={() => setKind(k)}
                  >
                    {REPORT_KIND_META[k].shortLabel}
                  </button>
                )}
              </For>
            </div>
            <div class="row studio-mobile-top-actions" style="gap: 4px; flex-shrink: 0">
              <button
                type="button"
                class="btn compact primary"
                disabled={saving()}
                onClick={() => void handleSave()}
              >
                {saving() ? "Saving…" : "Save"}
              </button>
            </div>
          </div>

          <div class="row studio-topbar-tools" style="gap: 6px; flex-shrink: 0">
            <div class="segmented studio-format-mobile">
              <For each={REPORT_FORMATS}>
                {(k) => (
                  <button
                    type="button"
                    class={kind() === k ? "active" : ""}
                    onClick={() => setKind(k)}
                  >
                    {REPORT_KIND_META[k].shortLabel}
                  </button>
                )}
              </For>
            </div>
            <div class="row studio-bp-strip" style="gap: 4px">
              <span class="muted" style="font-size: 11px">Starter:</span>
              <button type="button" class="ghost-pill" onClick={() => applyBlueprint("invoice")}>
                Invoice
              </button>
              <button type="button" class="ghost-pill" onClick={() => applyBlueprint("timesheet")}>
                Work Log
              </button>
              <button type="button" class="ghost-pill" onClick={() => applyBlueprint("report")}>
                Report
              </button>
              <button type="button" class="ghost-pill" onClick={() => applyBlueprint("blank")}>
                Blank
              </button>
            </div>
            <button type="button" class="btn compact" onClick={() => void handleRunNow()}>
              {kind() === "pdf" ? "↓ Print / PDF" : `↓ ${REPORT_KIND_META[kind()].shortLabel}`}
            </button>
            <button
              type="button"
              class="btn compact primary studio-desktop-save"
              disabled={saving()}
              onClick={() => void handleSave()}
            >
              {saving() ? "Saving…" : "Save report"}
            </button>
            <button type="button" class="icon-btn studio-desktop-close" title="Close" onClick={requestClose}>
              ×
            </button>
          </div>
        </div>

        <Show when={saveError()}>
          <div
            class="error-banner"
            role="alert"
            style="margin: 8px 12px 0; display: flex; align-items: center; justify-content: space-between; gap: 8px"
          >
            <span>{saveError()}</span>
            <button type="button" class="icon-btn" aria-label="Dismiss save error" onClick={() => setSaveError("")}>
              ×
            </button>
          </div>
        </Show>

        {/* Mobile Edit / Live Preview Switcher (hidden on desktop side-by-side layout) */}
        <div class="studio-mobile-pane-switch">
          <div class="segmented" style="width: 100%; display: grid; grid-template-columns: 1fr 1fr">
            <button
              type="button"
              class={mobilePane() === "edit" ? "active" : ""}
              onClick={() => setMobilePane("edit")}
            >
              Edit ({spec().blocks.length})
            </button>
            <button
              type="button"
              class={mobilePane() === "preview" ? "active" : ""}
              onClick={() => setMobilePane("preview")}
            >
              Preview · {rendered().itemCount} {rendered().itemCount === 1 ? "row" : "rows"}
            </button>
          </div>
        </div>

        {/* 2-Pane Studio Body: Left Controls | Right Live Preview */}
        <div class="studio-body" data-mobile-pane={mobilePane()}>
          {/* LEFT BUILDER PANE */}
          <div class="studio-sidebar">
            <div class="segmented studio-tabs">
              <button
                type="button"
                class={tab() === "blocks" ? "active" : ""}
                onClick={() => setTab("blocks")}
              >
                Blocks ({spec().blocks.length})
              </button>
              <button
                type="button"
                class={tab() === "data" ? "active" : ""}
                onClick={() => setTab("data")}
              >
                Data ({spec().sources.length})
              </button>
              <button
                type="button"
                class={tab() === "params" ? "active" : ""}
                onClick={() => setTab("params")}
              >
                Params ({spec().params.length})
              </button>
              <button
                type="button"
                class={tab() === "style" ? "active" : ""}
                onClick={() => setTab("style")}
              >
                Format
              </button>
            </div>

            <div class="studio-sidebar-scroll">
              <Show when={tab() === "blocks"}>
                <BlocksTab studio={studio} />
              </Show>
              <Show when={tab() === "data"}>
                <DataSourcesTab studio={studio} />
              </Show>
              <Show when={tab() === "params"}>
                <ParamsTab studio={studio} />
              </Show>
              <Show when={tab() === "style"}>
                <StyleTab studio={studio} />
              </Show>
            </div>
          </div>

          {/* RIGHT LIVE PREVIEW PANE */}
          <div class="studio-preview-pane">
            <ParameterControlsBar
              spec={spec()}
              values={runtimeParams()}
              container={props.container}
              allNodes={props.allNodes}
              allBlocks={props.allBlocks}
              onChange={(k, v) => setRuntimeParams((prev) => ({ ...prev, [k]: v }))}
            />

            {(() => {
              const unboundDateHint = () => {
                const dateParams = spec().params.filter((p) => p.type === "date" && p.key.trim());
                if (dateParams.length === 0) return null;
                const startP =
                  dateParams.find((p) => /start|from/i.test(p.key)) ?? dateParams[0];
                const endP =
                  dateParams.find((p) => p.key !== startP.key && /end|to/i.test(p.key)) ??
                  dateParams.find((p) => p.key !== startP.key);
                for (const s of spec().sources) {
                  if (s.dateField?.trim()) continue;
                  const dateFlds = discoverSourceDateFields(
                    s,
                    props.container,
                    props.allNodes,
                    props.allBlocks,
                    props.formsByModel,
                  );
                  const usedInRules = (s.filterRules ?? []).some(
                    (r) =>
                      (r.param && (r.param === startP.key || (endP && r.param === endP.key))) ||
                      dateFlds.has(r.field) ||
                      /date|due/i.test(r.field),
                  );
                  const script = s.filterScript ?? "";
                  const usedInScript =
                    Boolean(script.trim()) &&
                    (script.includes(startP.key) || (endP ? script.includes(endP.key) : false));
                  if (usedInRules || usedInScript) continue;
                  const flds = discoverSourceFields(
                    s,
                    props.container,
                    props.allNodes,
                    props.allBlocks,
                    props.formsByModel,
                  );
                  const candidate =
                    flds.find((f) => /^date$/i.test(f)) ??
                    flds.find((f) => dateFlds.has(f) && f !== "updated_at" && f !== "created_at") ??
                    flds.find((f) => /date|due/i.test(f));
                  if (candidate) {
                    return {
                      source: s,
                      field: candidate,
                      startKey: startP.key,
                      endKey: endP?.key,
                    };
                  }
                }
                return null;
              };
              return (
                <Show when={unboundDateHint()}>
                  {(hint) => (
                    <div class="studio-date-bind-hint">
                      <span>
                        Date params aren't filtering <strong>{hint().source.name}</strong> yet.
                      </span>
                      <button
                        type="button"
                        class="btn compact"
                        onClick={() =>
                          updateSpec((prev) => ({
                            ...prev,
                            sources: prev.sources.map((s) => {
                              if (s.id !== hint().source.id) return s;
                              const added: ReportSourceFilterRule[] = [
                                {
                                  id: makeStudioId("rf"),
                                  field: hint().field,
                                  op: "gte",
                                  param: hint().startKey,
                                },
                              ];
                              if (hint().endKey) {
                                added.push({
                                  id: makeStudioId("rf"),
                                  field: hint().field,
                                  op: "lte",
                                  param: hint().endKey,
                                });
                              }
                              return {
                                ...s,
                                filterRules: [...(s.filterRules ?? []), ...added],
                              };
                            }),
                          }))
                        }
                      >
                        Filter by {hint().field}
                      </button>
                    </div>
                  )}
                </Show>
              );
            })()}

            <div class="studio-preview-bar">
              <span class="muted" style="font-size: 11.5px">
                Live preview · {kind() === "pdf" ? "prints as PDF" : rendered().filename} · {rendered().itemCount}{" "}
                {rendered().itemCount === 1 ? "row" : "rows"}
              </span>
              <div class="row" style="gap: 6px">
                <button type="button" class="btn compact" onClick={() => void copy(rendered().content)}>
                  {copied() ? "✓ Copied" : "Copy Source"}
                </button>
              </div>
            </div>

            <div class="studio-preview-stage">
              <Show
                when={isHtmlPreview()}
                fallback={<pre class="studio-code-preview">{rendered().content}</pre>}
              >
                <iframe
                  class="studio-iframe"
                  title="Live Report Preview"
                  sandbox="allow-same-origin"
                  srcdoc={rendered().content}
                  onLoad={(e) => attachPreviewIframeKeyBridge(e.currentTarget)}
                />
              </Show>
            </div>
          </div>
        </div>
      </div>
    </div>
    </Portal>
  );
}
