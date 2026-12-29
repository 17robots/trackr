import { lazy, Loading, Show } from "solid-js";
import {
  descendantIdSet,
  isCanvasBlock,
  isSidebarHidden,
  parseFlatDcf,
  templatesInContext,
  type TrackrNode,
} from "../api";
import { isCanvasPageNode } from "../pageView";
import { isCollectionPage, type PageView } from "../pageView";
import { useAppModals } from "./appModalsContext";
import { backdropCloser, useDialogA11y } from "./backdropCloser";

const PageContextMenu = lazy(() => import("./PageContextMenu"), {
  export: "PageContextMenu",
});
const PagePeek = lazy(() => import("../PagePeek"), {
  export: "PagePeek",
});
const NewItemModal = lazy(() => import("./NewItemModal"), {
  export: "NewItemModal",
});
const MovePageModal = lazy(() => import("./MovePageModal"), {
  export: "MovePageModal",
});
const NoteComposerModal = lazy(() => import("./NoteComposerModal"), {
  export: "NoteComposerModal",
});
const InsertTemplateModal = lazy(() => import("./InsertTemplateModal"), {
  export: "InsertTemplateModal",
});
const MoveParentModal = lazy(() => import("./MoveParentModal"), {
  export: "MoveParentModal",
});
const NewPageModal = lazy(() => import("./NewPageModal"), {
  export: "NewPageModal",
});
const CreateNodeModal = lazy(() => import("./CreateNodeModal"), {
  export: "CreateNodeModal",
});

export function PageModalsGroup() {
  const {
    ctx,
    insertTemplateModal,
    setInsertTemplateModal,
    schemaFieldNamesForNode,
    insertableTemplatesForTarget,
    runInsertTemplate,
  } = useAppModals();

  const {
    peekState,
    peekNode,
    setPeekState,
    effectiveFullWidthForNode,
    sharedPageProps,
    handleChangePeekMode,
    setPendingPageEdit,
    openNode,
    openWikilink,
    setSettingsSection,
    setNodeSettingsId,
    handleSwitchView,
    openGraphView,
    handleDeletePageNode,
    newPageModal,
    models,
    modalError,
    setNewPageModal,
    submitNewPageModal,
    createModal,
    allBlocks,
    handleSetCollectionDefaultTemplate,
    formsByModel,
    nodes,
    setCreateModal,
    submitCreateNodeModal,
    pageTemplates,
    nonTemplateNodes,
    workspace,
    focusedTab,
    currentPageId,
    askConfirm,
    newItemOpen,
    newItemPrefill,
    setNewItemPrefill,
    setNewItemOpen,
    treePages,
    allCollectionTargets,
    expandedBlockId,
    handleNewItemSubmit,
    moveNodeTarget,
    setMoveNodeTarget,
    owningCollectionsForNode,
    handleAssignNodeToCollection,
    movePageUnder,
    moveParentTarget,
    setMoveParentTarget,
    rawNodes,
    ownedLocalItemsForBlock,
    handleMoveCollectionBlock,
    pageMenu,
    setPageMenu,
    isPinned,
    openInNewTab,
    openNodeInSplit,
    togglePin,
    handleToggleSidebarHidden,
    setModalError,
    setExpanded,
    setSidebarRenameId,
    setSidebarRenameDraft,
    composerModal,
    setComposerModal,
    handleExtractToPage,
    handleMergeIntoPage,
  } = ctx;

  // A collection's title, for labelling its row templates in a template picker.
  const collectionTitle = (id: number): string => {
    const blk = allBlocks().find((b) => b.id === id);
    return blk ? parseFlatDcf(blk.config_dcf).title || "a collection" : "a collection";
  };

  const peekView = (n: TrackrNode): PageView => {
    if (isCanvasPageNode(n)) return "canvas";
    if (isCollectionPage(n)) return "collection";
    return "text";
  };

  // Every page a page can move under: not itself, its own child pages or a template.
  const moveTargetPages = (node: TrackrNode): TrackrNode[] => {
    const own = descendantIdSet(node.id, rawNodes());
    return nonTemplateNodes()
      .filter((n) => !own.has(n.id))
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  };

  return (
    <>
      {/* Center Peek (Card Modal) & Side Peek (Drawer) Overlay */}
      <Show when={peekState() && peekNode()}>
        {(() => {
          let peekPanelRef: HTMLDivElement | undefined;
          useDialogA11y(() => peekPanelRef, { restoreFocus: false });
          return (
            <div
              class={peekState()!.mode === "side" ? "peek-backdrop side" : "peek-backdrop center"}
              {...backdropCloser(() => setPeekState(null))}
            >
              <div
                tabindex={-1}
                role="dialog"
                aria-modal="true"
                aria-label={peekNode()?.title || "Page peek"}
                ref={(el) => {
                  peekPanelRef = el;
                  queueMicrotask(() => {
                    if (el.isConnected && !el.contains(document.activeElement)) {
                      el.focus({ preventScroll: true });
                    }
                  });
                }}
                class={[
                  "peek-panel",
                  peekState()!.mode === "side" ? "side" : "center",
                  effectiveFullWidthForNode(peekNode(), peekState()?.sourceBlockId)
                    ? "full-width"
                    : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={(e) => e.stopPropagation()}
              >
                <Loading fallback={null}>
                  <PagePeek
                    {...sharedPageProps(
                      () => peekNode()!,
                      () => peekState()!.sourceBlockId,
                      () => peekState()!.rowOrder,
                    )}
                    view={peekView(peekNode()!)}
                    mode={peekState()!.mode}
                    onChangeMode={handleChangePeekMode}
                    onOpenFull={(edit) => {
                      const target = peekNode();
                      if (edit && target) setPendingPageEdit({ nodeId: target.id, how: edit });
                      handleChangePeekMode("full");
                    }}
                    onClose={() => setPeekState(null)}
                    onSelectSibling={(next) => {
                      setPeekState((ps) => (ps ? { ...ps, nodeId: next.id } : null));
                    }}
                    onOpenNode={(n) => {
                      setPeekState(null);
                      openNode(n);
                    }}
                    onOpenWikilink={(t, inNewTab) => {
                      if (!inNewTab) setPeekState(null);
                      void openWikilink(t, inNewTab);
                    }}
                    onOpenNodeSettings={(n) => {
                      setPeekState(null);
                      openNode(n);
                      setSettingsSection("models");
                      setNodeSettingsId(n.id);
                    }}
                    onChangeView={(n, v) => void handleSwitchView(n, v)}
                    onOpenLocalGraph={(n) => {
                      setPeekState(null);
                      openGraphView(n.id);
                    }}
                    onDelete={async (n) => {
                      setPeekState(null);
                      await handleDeletePageNode(n);
                    }}
                  />
                </Loading>
              </div>
            </div>
          );
        })()}
      </Show>

      <Loading fallback={null}>
        <Show when={newPageModal()}>
          {(cm) => (
            <NewPageModal
              parentLabel={cm().parentId === null ? null : cm().parentLabel}
              fromTemplate={cm().fromTemplate}
              models={models()}
              pageTemplates={pageTemplates()}
              collectionTitle={collectionTitle}
              error={modalError()}
              onClose={() => setNewPageModal(null)}
              onSubmit={(title, choice) => submitNewPageModal(cm, title, choice)}
            />
          )}
        </Show>

        <Show when={createModal()}>
          {(cm) => {
            const templates = () => templatesInContext(pageTemplates(), cm().collectionBlockId ?? null);
            const tplBlockCounts = () => {
              const out: Record<number, number> = {};
              const tpls = templates();
              if (tpls.length === 0) return out;
              const nodeIds = new Set(tpls.map((t) => t.nodeId).filter((id): id is number => Boolean(id)));
              if (nodeIds.size === 0) return out;
              for (const b of allBlocks()) {
                if (nodeIds.has(b.container_id) && isCanvasBlock(b)) {
                  out[b.container_id] = (out[b.container_id] ?? 0) + 1;
                }
              }
              return out;
            };
            return (
              <CreateNodeModal
                collectionModel={cm().collectionModel}
                collectionFields={cm().collectionFields}
                extraFields={cm().extraFields}
                initialProps={cm().initialProps}
                itemTemplates={templates()}
                collectionBlockId={cm().collectionBlockId ?? null}
                collectionTitle={collectionTitle}
                defaultTemplateId={cm().defaultTemplateId}
                startBlank={cm().startBlank}
                initialView={cm().initialView}
                templateBlockCounts={tplBlockCounts()}
                onSetDefaultTemplate={
                  cm().collectionBlockId
                    ? (nextId) => void handleSetCollectionDefaultTemplate(cm().collectionBlockId!, nextId)
                    : undefined
                }
                parentLabel={cm().parentLabel}
                formsByModel={formsByModel()}
                allNodes={nodes()}
                error={modalError()}
                askConfirm={askConfirm}
                onClose={() => setCreateModal(null)}
                onSubmit={(data, opts) => submitCreateNodeModal(cm, data, opts)}
              />
            );
          }}
        </Show>

        <Show when={newItemOpen()}>
          <Loading fallback={null}>
            <NewItemModal
              pages={treePages()}
              collections={allCollectionTargets()}
              workspaceName={workspace()?.name}
              defaultPageId={focusedTab()?.containerId ?? currentPageId()}
              defaultCollectionBlockId={
                expandedBlockId() &&
                allBlocks().some((b) => b.id === expandedBlockId() && b.kind === "collection")
                  ? expandedBlockId()
                  : null
              }
              isPinned={isPinned}
              initialTitle={newItemPrefill()?.title}
              initialBody={newItemPrefill()?.body}
              onClose={() => {
                setNewItemPrefill(null);
                setNewItemOpen(false);
              }}
              onCreate={(opts) => handleNewItemSubmit({ ...opts, openAfter: true })}
            />
          </Loading>
        </Show>

        <Show when={moveNodeTarget()}>
          {(target) => (
            <Loading fallback={null}>
              <MovePageModal
                node={target()}
                pages={moveTargetPages(target())}
                collections={allCollectionTargets()}
                currentCollectionBlockIds={owningCollectionsForNode(target()).map((b) => b.id)}
                templatesNodeId={ctx.templatesNodeId()}
                onMoveToTemplates={async () => {
                  const fid = await ctx.ensureTemplatesFolder();
                  if (!fid) return;
                  const folderNode = ctx.nodesById().get(fid);
                  if (folderNode) await movePageUnder(target(), folderNode);
                }}
                onClose={() => setMoveNodeTarget(null)}
                onSelectCollection={(col) => handleAssignNodeToCollection(target(), col)}
                onSelectPage={(page) => movePageUnder(target(), page)}
              />
            </Loading>
          )}
        </Show>

        <Show when={moveParentTarget()}>
          {(target) => {
            const info = () => {
              const t = target();
              const cfg = parseFlatDcf(t.block.config_dcf);
              const owned = ownedLocalItemsForBlock(t.block);
              const excluded = new Set<number>(owned.map((n) => n.id));
              return {
                subjectTitle: cfg.title || cfg.model || "Collection",
                subtitle:
                  owned.length > 0
                    ? `${owned.length} ${owned.length === 1 ? "item" : "items"} will move with this collection.`
                    : "Move this collection block to any page or document.",
                currentParentId: t.block.container_id,
                excludedIds: excluded,
                onSelectParent: async (pid: number) => {
                  await handleMoveCollectionBlock(t.block, pid);
                },
              };
            };
            return (
              <Loading fallback={null}>
                <MoveParentModal
                  subjectTitle={info().subjectTitle}
                  subtitle={info().subtitle}
                  currentParentId={info().currentParentId}
                  excludedIds={info().excludedIds}
                  allNodes={nodes()}
                  onClose={() => setMoveParentTarget(null)}
                  onSelectParent={info().onSelectParent}
                />
              </Loading>
            );
          }}
        </Show>

        <Show when={pageMenu()}>
          {(pm) => (
            <Loading fallback={null}>
              <PageContextMenu
                page={pm().page}
                left={pm().left}
                top={pm().top}
                pinned={isPinned(pm().page.id)}
                hidden={isSidebarHidden(pm().page)}
                onClose={() => setPageMenu(null)}
                onOpenNewTab={(p) => {
                  setPageMenu(null);
                  openInNewTab({ containerId: p.id });
                }}
                onOpenSplitView={(p) => {
                  setPageMenu(null);
                  openNodeInSplit(p);
                }}
                onTogglePin={(p) => {
                  setPageMenu(null);
                  togglePin(p.id, p.title);
                }}
                onToggleHidden={(p) => {
                  setPageMenu(null);
                  handleToggleSidebarHidden(p);
                }}
                onNewChildPage={(p) => {
                  setPageMenu(null);
                  setModalError("");
                  setExpanded((prev) => ({ ...prev, [p.id]: true }));
                  setNewPageModal({ parentId: p.id, parentLabel: p.title });
                }}
                onRename={(p) => {
                  setPageMenu(null);
                  setSidebarRenameId(p.id);
                  setSidebarRenameDraft(p.title);
                }}
                onOpenSettings={(p) => {
                  setPageMenu(null);
                  openNode(p);
                  setSettingsSection("general");
                  setNodeSettingsId(p.id);
                }}
                onMove={(p) => {
                  setPageMenu(null);
                  setMoveNodeTarget(p);
                }}
                onDelete={(p) => {
                  setPageMenu(null);
                  void handleDeletePageNode(p);
                }}
              />
            </Loading>
          )}
        </Show>

        <Show when={insertTemplateModal()}>
          {(st) => (
            <Loading fallback={null}>
              <InsertTemplateModal
                state={st()}
                templates={insertableTemplatesForTarget(st().targetNode)}
                schemaFieldNames={schemaFieldNamesForNode(st().targetNode)}
                formsByModel={ctx.formsByModel()}
                allBlocks={allBlocks()}
                onClose={() => setInsertTemplateModal(null)}
                onConfirm={runInsertTemplate}
              />
            </Loading>
          )}
        </Show>

        <Show when={composerModal()}>
          {(st) => (
            <Loading fallback={null}>
              <NoteComposerModal
                state={st()}
                allNodes={nonTemplateNodes()}
                onClose={() => setComposerModal(null)}
                onExtract={handleExtractToPage}
                onMerge={handleMergeIntoPage}
              />
            </Loading>
          )}
        </Show>
      </Loading>
    </>
  );
}
