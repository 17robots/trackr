// Everything App draws over the workspace: the peek card, the modals and
// dialogs, the vim ex line, the toast, and the drop dock shown while dragging.

import "./styles/07-modals.css";
import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import type { PageTemplate, PropValue, TrackrNode } from "./api";
import { exLine } from "./app/keyboard";
import { activeNodeDrag, clearNodeDrag, readDraggedNodeIds } from "./dragTransfer";
import { dispatchPaneEditorCommand } from "./editor/editorCommands";
import {
  applyTemplatePromptValues,
  insertableTemplatesForNode,
  OPEN_INSERT_TEMPLATE_EVENT,
  type OpenInsertTemplateDetail,
} from "./editor/templateInsert";
import { AppModalsContext, type AppModalsCtx, type AppModalsRuntimeCtx } from "./modals/appModalsContext";
import { ConfirmModal } from "./modals/ConfirmModal";
import type { InsertTemplateModalState } from "./modals/InsertTemplateModal";
import { PageModalsGroup } from "./modals/PageModalsGroup";
import { StudioModalsGroup } from "./modals/StudioModalsGroup";
import { WorkspaceModalsGroup } from "./modals/WorkspaceModalsGroup";
import { pageModelFields } from "./PagePropertiesPanel";
import { isCollectionPage } from "./pageView";

export type { AppModalsCtx };

export function AppModals(props: {
  ctx: AppModalsCtx;
  initialInsertTemplate?: OpenInsertTemplateDetail | null;
  onConsumeInitialInsertTemplate?: () => void;
}) {
  const {
    peekNode,
    currentPage,
    formsByModel,
    collectionFieldsForNode,
    pageTemplates,
    owningCollectionsForNode,
    handleQuickPropsChange,
    allBlocks,
    nodesById,
    handleQuickBodyChange,
    showToast,
    toastMsg,
    toastCanUndo,
    undoStack,
    setToastMsg,
    setToastCanUndo,
    performUndo,
    confirmDialog,
    setConfirmDialog,
    extractDockHover,
    setExtractDockHover,
    handleDropNodesToHostPage,
    handleDropNodesOnPage,
    setMoveNodeTarget,
    handleUpdateNodeModels,
  } = props.ctx;

  const [insertTemplateModal, setInsertTemplateModal] = createSignal<InsertTemplateModalState | null>(null);
  const [modelsManagerOpen, setModelsManagerOpen] = createSignal(false);

  const openInsertTemplateFromDetail = (detail: OpenInsertTemplateDetail) => {
    const targetNode = detail.targetNode ?? peekNode() ?? currentPage();
    if (!targetNode) return false;
    const pk = peekNode();
    setInsertTemplateModal({
      targetNode,
      fromPeek: Boolean(pk && pk.id === targetNode.id),
      initialTemplateId: detail.template?.id,
    });
    return true;
  };

  createEffect(
    () => props.initialInsertTemplate ?? null,
    (detail) => {
      if (!detail) return;
      openInsertTemplateFromDetail(detail);
      props.onConsumeInitialInsertTemplate?.();
    },
  );

  if (typeof window !== "undefined") {
    const onOpenInsertTemplate = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenInsertTemplateDetail>).detail;
      if (!detail || detail.handled) return;
      if (!openInsertTemplateFromDetail(detail)) return;
      detail.handled = true;
      ev.preventDefault();
    };
    window.addEventListener(OPEN_INSERT_TEMPLATE_EVENT, onOpenInsertTemplate);
    onCleanup(() => window.removeEventListener(OPEN_INSERT_TEMPLATE_EVENT, onOpenInsertTemplate));
  }

  const schemaFieldNamesForNode = (node: TrackrNode): Set<string> =>
    new Set(pageModelFields(node, formsByModel(), collectionFieldsForNode(node)).map((f) => f.name));

  const insertableTemplatesForTarget = (node: TrackrNode): PageTemplate[] =>
    insertableTemplatesForNode(
      pageTemplates(),
      node,
      owningCollectionsForNode(node).map((b) => b.id),
    );

  async function runInsertTemplate(opts: {
    template: PageTemplate;
    propPatch: Record<string, PropValue>;
    attachModels?: string[];
    targetNode: TrackrNode;
    fromPeek: boolean;
    promptValues?: Record<string, string>;
  }) {
    let liveTarget = opts.targetNode;
    if (opts.attachModels && opts.attachModels.length > 0) {
      const nextModels = Array.from(new Set([...liveTarget.models, ...opts.attachModels]));
      await handleUpdateNodeModels(liveTarget, nextModels);
      liveTarget = nodesById().get(liveTarget.id) ?? { ...liveTarget, models: nextModels };
    }
    const patchKeys = Object.keys(opts.propPatch);
    // Apply property merge before inserting template body/blocks so server
    // prop update and server insert_template never race on the same node.
    if (patchKeys.length > 0) {
      await handleQuickPropsChange(liveTarget, opts.propPatch);
    }
    let effectiveTemplate = opts.template;
    const hasPromptValues = Boolean(opts.promptValues);
    const tplBlocksCount = effectiveTemplate.nodeId
      ? allBlocks().filter((b) => b.container_id === effectiveTemplate.nodeId).length
      : (effectiveTemplate.builtin?.blocks?.length ?? 0);
    if (hasPromptValues) {
      const resolvedBody = applyTemplatePromptValues(
        effectiveTemplate.body_md || "",
        opts.promptValues!,
        { title: opts.targetNode.title },
      );
      if (tplBlocksCount === 0) {
        effectiveTemplate = { ...effectiveTemplate, nodeId: undefined, body_md: resolvedBody };
      } else if (!effectiveTemplate.nodeId) {
        effectiveTemplate = { ...effectiveTemplate, body_md: resolvedBody };
      }
    }
    requestAnimationFrame(() => {
      dispatchPaneEditorCommand("insert:template", opts.fromPeek, { template: effectiveTemplate });
      if (hasPromptValues && effectiveTemplate.nodeId && tplBlocksCount > 0) {
        window.setTimeout(() => {
          const live = nodesById().get(opts.targetNode.id);
          if (!live || !live.body_md.includes("{{")) return;
          const replaced = applyTemplatePromptValues(live.body_md, opts.promptValues!, {
            title: live.title,
          });
          if (replaced !== live.body_md) {
            void handleQuickBodyChange(live, replaced);
          }
        }, 250);
      }
    });
    if (patchKeys.length > 0) {
      showToast(
        `Inserted "${opts.template.name}" & merged ${patchKeys.length} ${patchKeys.length === 1 ? "field" : "fields"}`,
        true,
      );
    } else {
      showToast(`Inserted template "${opts.template.name}"`);
    }
  }

  const runtimeCtx: AppModalsRuntimeCtx = {
    ctx: props.ctx,
    insertTemplateModal,
    setInsertTemplateModal,
    modelsManagerOpen,
    setModelsManagerOpen,
    schemaFieldNamesForNode,
    insertableTemplatesForTarget,
    runInsertTemplate,
  };

  return (
    <AppModalsContext value={runtimeCtx}>
      <PageModalsGroup />
      <StudioModalsGroup />
      <WorkspaceModalsGroup />

      <Show when={exLine() !== null}>
        <div class="vim-ex-line" role="status">
          :{exLine()}
          <span class="vim-ex-caret" />
        </div>
      </Show>

      <Show when={toastMsg()}>
        {(msg) => (
          <div class="toast-pill" role="status" aria-live="polite">
            <span>{msg()}</span>
            <Show when={toastCanUndo() && undoStack().length > 0}>
              <button
                type="button"
                class="toast-undo-btn"
                onClick={() => {
                  setToastMsg("");
                  setToastCanUndo(false);
                  void performUndo();
                }}
              >
                Undo
              </button>
            </Show>
          </div>
        )}
      </Show>

      {/* Floating Drop Dock: appears ONLY while dragging item(s) out of a collection */}
      <Show when={activeNodeDrag()}>
        {(drag) => (
          <div class="drag-extract-dock">
            <span class="drag-extract-label">Moving {drag().label}:</span>
            {/* A text page takes the rows into its text; a collection page as its rows. */}
            <Show when={currentPage() && !isCollectionPage(currentPage()!) ? currentPage() : null}>
              {(page) => (
                <div
                  class={
                    extractDockHover() === "page"
                      ? "drag-extract-zone active"
                      : "drag-extract-zone"
                  }
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                    setExtractDockHover("page");
                  }}
                  onDragLeave={() => {
                    if (extractDockHover() === "page") setExtractDockHover(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const ids = readDraggedNodeIds(e);
                    setExtractDockHover(null);
                    clearNodeDrag();
                    if (ids.length > 0) void handleDropNodesToHostPage(ids, page());
                  }}
                >
                  <span>↗</span>
                  <span>Pop out onto "{page().title}"</span>
                </div>
              )}
            </Show>
            <Show when={currentPage() && isCollectionPage(currentPage()!) ? currentPage() : null}>
              {(cont) => (
                <div
                  class={
                    extractDockHover() === "space"
                      ? "drag-extract-zone active"
                      : "drag-extract-zone"
                  }
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                    setExtractDockHover("space");
                  }}
                  onDragLeave={() => {
                    if (extractDockHover() === "space") setExtractDockHover(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const ids = readDraggedNodeIds(e);
                    setExtractDockHover(null);
                    clearNodeDrag();
                    if (ids.length > 0) void handleDropNodesOnPage(ids, cont().id);
                  }}
                >
                  <span>▣</span>
                  <span>Move to {cont().title}</span>
                </div>
              )}
            </Show>
            <div
              class={
                extractDockHover() === "pick"
                  ? "drag-extract-zone active"
                  : "drag-extract-zone"
              }
              onDragOver={(e) => {
                e.preventDefault();
                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                setExtractDockHover("pick");
              }}
              onDragLeave={() => {
                if (extractDockHover() === "pick") setExtractDockHover(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const ids = readDraggedNodeIds(e);
                setExtractDockHover(null);
                clearNodeDrag();
                const first = ids.length > 0 ? nodesById().get(ids[0]) : undefined;
                if (first) setMoveNodeTarget(first);
              }}
            >
              <span>⇄</span>
              <span>Pick destination…</span>
            </div>
          </div>
        )}
      </Show>

      <Show when={confirmDialog()}>
        {(cd) => (
          <ConfirmModal
            title={cd().title}
            message={cd().message}
            confirmLabel={cd().confirmLabel}
            danger={cd().danger}
            onConfirm={() => {
              const fn = cd().resolve;
              setConfirmDialog(null);
              fn(true);
            }}
            onCancel={() => {
              const fn = cd().resolve;
              setConfirmDialog(null);
              fn(false);
            }}
          />
        )}
      </Show>
    </AppModalsContext>
  );
}
