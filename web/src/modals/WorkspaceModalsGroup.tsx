import { lazy, Loading, Show } from "solid-js";
import { isBackingList, isSidebarHidden, isTemplateNode, type PageTemplate } from "../api";
import { canEdit } from "../app/access";
import { nodeIconOf } from "../app/workspaceHelpers";
import { isCanvasPageNode } from "../pageView";
import { dispatchPaneEditorCommand, type EditorCommand } from "../editor/editorCommands";
import { formatPageMarkdownForCopy } from "../editor/editorHelpers";
import { checkMergeSourceSafety } from "../editor/noteComposer";
import { planTemplateFieldMerge } from "../editor/templateInsert";
import { hotkeyHint } from "../hotkeys";
import { parseWikilinkRef } from "../markdownHelpers";
import type { PageSettingsTab } from "../PageSettingsView";
import { isCollectionPage } from "../pageView";
import { extractVaultOpenTasks, extractVaultUnresolvedLinks } from "../vaultGraph";
import { THEMES, type ScaleId, type ThemeId } from "../workspacePrefs";
import { useAppModals } from "./appModalsContext";

const CommandPaletteModal = lazy(() => import("../CommandPalette"), {
  export: "CommandPaletteModal",
});
const GlobalSearchModal = lazy(() => import("./GlobalSearchModal"), {
  export: "GlobalSearchModal",
});
const ImportVaultModal = lazy(() => import("./ImportVaultModal"), {
  export: "ImportVaultModal",
});
const ActivityFeedModal = lazy(() => import("./ActivityFeedModal"), {
  export: "ActivityFeedModal",
});
const OpenTasksModal = lazy(() => import("./OpenTasksModal"), {
  export: "OpenTasksModal",
});
const UnresolvedLinksModal = lazy(() => import("./UnresolvedLinksModal"), {
  export: "UnresolvedLinksModal",
});
const ShortcutsModal = lazy(() => import("./ShortcutsModal"), {
  export: "ShortcutsModal",
});
const TrashModal = lazy(() => import("./TrashModal"), {
  export: "TrashModal",
});

export function WorkspaceModalsGroup() {
  const {
    ctx,
    setInsertTemplateModal,
    setModelsManagerOpen,
    schemaFieldNamesForNode,
    insertableTemplatesForTarget,
    runInsertTemplate,
  } = useAppModals();

  const {
    peekNode,
    setPeekState,
    openNode,
    openWikilink,
    setSettingsSection,
    setNodeSettingsId,
    openGraphView,
    handleDeletePageNode,
    handleDuplicateNode,
    models,
    allBlocks,
    nodes,
    nodesById,
    workspaceCollections,
    automations,
    showToast,
    globalSearchOpen,
    nonTemplateNodes,
    workspace,
    connected,
    client,
    setGlobalSearchOpen,
    globalSearchInitialQuery,
    setGlobalSearchInitialQuery,
    globalSearchInitialTab,
    setGlobalSearchInitialTab,
    onOpenPropertiesExplorer,
    onTogglePinCurrentTab,
    onOpenCurrentInNewWindow,
    setPendingHeadingTarget,
    openNodeInNewTab,
    paletteMode,
    paletteInitialQuery,
    vimMode,
    toggleVimMode,
    focusedTab,
    openVaultHealthView,
    activityFeedOpen,
    setActivityFeedOpen,
    trashedNodes,
    orphanedNodesList,
    setTrashOpen,
    confirmAndEmptyTrash,
    navJumpBack,
    navJumpForward,
    recentIds,
    pinnedIds,
    tabs,
    currentPage,
    sidebarCollapsed,
    rightSidebarOpen,
    setRightSidebarOpen,
    zenMode,
    setZenMode,
    toggleZenMode,
    theme,
    scale,
    readableLineLength,
    toggleReadableLineLength,
    setPaletteOpen,
    openNodeInSplit,
    openCollectionInCurrentTab,
    openCollectionInNewTab,
    openCollectionInSplit,
    setModalError,
    setModelModal,
    openModelCollection,
    setContainerTab,
    triggerAutomationById,
    openIntakeForm,
    instantCreateDoc,
    instantCreateCanvasDiagram,
    instantCreateItem,
    handleSavePageAsTemplate,
    openAutomationEditor,
    setStudioRequest,
    openAddBlock,
    setSidebarCollapsed,
    shortcutsOpen,
    setShortcutsOpen,
    setAppSettingsSection,
    setAppSettingsOpen,
    openBlankTab,
    activeTab,
    primaryTabs,
    closeTab,
    duplicateTab,
    closeOtherTabs,
    closeTabsToRight,
    canReopenClosedTab,
    handleReopenClosedTab,
    copyNodeDirectLink,
    splitTabId,
    toggleActivePaneFocus,
    swapSplitPanes,
    openBlueprint,
    importModalSource,
    setImportModalSource,
    selectTheme,
    selectScale,
    setNewItemOpen,
    openDailyNote,
    dailyNotesEnabled,
    openWeeklyNote,
    openMonthlyNote,
    openYesterdayDailyNote,
    openTomorrowDailyNote,
    stepDailyNote,
    openRandomNote,
    revealNodeInSidebar,
    toggleSplitView,
    hydrateNodeBody,
    setComposerModal,
    openTasksOpen,
    setOpenTasksOpen,
    unresolvedLinksOpen,
    setUnresolvedLinksOpen,
    createStubNotes,
    createStubFromCursor,
    handleQuickBodyChange,
    handleQuickPropsChange,
    runHistoryGroup,
    setMoveNodeTarget,
    isPinned,
    togglePin,
    handleToggleSidebarHidden,
    setSidebarRenameId,
    setSidebarRenameDraft,
    setNewPageModal,
    newChildPageOnScreen,
    stepTopLevelPage,
    savedSearches,
    saveSearch,
    removeSavedSearch,
    setRawNodes,
    setAllBlocks,
    trashOpen,
    restoreTrashedNode,
    permanentlyDeleteNode,
    permanentlyDeleteNodes,
    trashedBlocks,
    refreshTrashedBlocks,
    restoreTrashedBlock,
    purgeTrashedBlock,
  } = ctx;

  // Opens the in-place settings of the page this tab shows.
  function openCurrentPageSettings(section: PageSettingsTab) {
    const target = currentPage();
    if (!target) return;
    setContainerTab("page");
    setSettingsSection(section);
    setNodeSettingsId(target.id);
  }

  return (
    <>
      <Loading fallback={null}>
        <Show when={globalSearchOpen()}>
          <Loading fallback={null}>
            <GlobalSearchModal
              nodes={nodes()}
              models={models()}
              initialQuery={globalSearchInitialQuery()}
              initialTab={globalSearchInitialTab()}
              savedQueries={savedSearches().map((s) => s.query)}
              onSaveSearch={(q) => saveSearch(q)}
              onRemoveSavedSearch={(q) => {
                const low = q.trim().toLowerCase();
                const hit = savedSearches().find((s) => s.query.trim().toLowerCase() === low);
                if (hit) removeSavedSearch(hit.id);
              }}
              onUpdateBody={(node, nextBody) => handleQuickBodyChange(node, nextBody)}
              onUpdateProps={(node, patch) => handleQuickPropsChange(node, patch)}
              onRunHistoryGroup={runHistoryGroup}
              onToast={(msg) => showToast(msg)}
              onServerSearch={async (q, mode) => {
                const ws = workspace();
                if (!ws || !connected()) return [];
                const res = await client().searchNodes(ws.id, q, 60, mode);
                return res.nodes;
              }}
              onClose={() => {
                setGlobalSearchInitialQuery("");
                setGlobalSearchInitialTab("search");
                setGlobalSearchOpen(false);
              }}
              onOpenNode={(n, headingCtx) => {
                if (headingCtx) {
                  setPendingHeadingTarget({ nodeId: n.id, heading: headingCtx });
                } else {
                  setPendingHeadingTarget(null);
                }
                openNode(n);
              }}
              onOpenNodeNewTab={openNodeInNewTab}
              onOpenNodeInSplit={openNodeInSplit}
              onHydrateNode={hydrateNodeBody}
            />
          </Loading>
        </Show>

        <Show when={paletteMode()}>
          {(pm) => {
            const activePaletteTarget = () => {
              const peek = peekNode();
              if (peek) {
                const isTextPage = !isCanvasPageNode(peek) && !isCollectionPage(peek);
                return { node: peek, fromPeek: true, isPageSurface: true, isTextPage };
              }
              const ft = focusedTab();
              const page = ft
                ? ft.containerId > 0
                  ? (nodesById().get(ft.containerId) ?? null)
                  : null
                : currentPage();
              if (!page) return null;
              const isPageSurface = ft
                ? ft.containerTab === "page" && ft.expandedBlockId === null
                : true;
              const isTextPage = isPageSurface && !isCanvasPageNode(page) && !isCollectionPage(page);
              return { node: page, fromPeek: false, isPageSurface, isTextPage };
            };
            return (
              <Loading fallback={null}>
                <CommandPaletteModal
                  initialMode={pm()}
                  initialQuery={paletteInitialQuery()}
                  vimMode={vimMode()}
                  onToggleVimMode={toggleVimMode}
                  readableLineLength={readableLineLength()}
                  onToggleReadableLineLength={() => {
                    const next = !readableLineLength();
                    toggleReadableLineLength();
                    showToast(next ? "Readable line length on" : "Full width on");
                  }}
                  onOpenGlobalSearch={(q) => {
                    setGlobalSearchInitialQuery(q ?? "");
                    setGlobalSearchInitialTab("search");
                    setGlobalSearchOpen(true);
                  }}
                  onOpenGlobalReplace={() => {
                    setGlobalSearchInitialTab("replace");
                    setGlobalSearchOpen(true);
                  }}
                  onOpenPropertiesExplorer={onOpenPropertiesExplorer}
                  onTogglePinCurrentTab={onTogglePinCurrentTab}
                  currentTabPinned={Boolean(activeTab()?.pinned)}
                  onOpenCurrentInNewWindow={onOpenCurrentInNewWindow}
                  onOpenGraph={() => {
                    openGraphView(null);
                  }}
                  onOpenLocalGraph={(() => {
                    const t = activePaletteTarget();
                    return t
                      ? () => {
                          if (t.fromPeek) setPeekState(null);
                          openGraphView(t.node.id);
                        }
                      : undefined;
                  })()}
                  onOpenLocalGraphInSplit={(() => {
                    const t = activePaletteTarget();
                    return t
                      ? () => {
                          if (t.fromPeek) setPeekState(null);
                          openGraphView(t.node.id, { inSplit: true });
                        }
                      : undefined;
                  })()}
                  onOpenRandomNote={() => {
                    setPeekState(null);
                    openRandomNote();
                  }}
                  onRevealActiveNodeInSidebar={(() => {
                    const t = activePaletteTarget();
                    return t
                      ? () => {
                          if (t.fromPeek) setPeekState(null);
                          revealNodeInSidebar(t.node);
                        }
                      : undefined;
                  })()}
                  onOpenVaultHealth={() => openVaultHealthView()}
                  onOpenActivityFeed={() => setActivityFeedOpen(true)}
                  trashCount={trashedNodes().length + orphanedNodesList().length + trashedBlocks().length}
                  onOpenTrash={() => setTrashOpen(true)}
                  onEmptyTrash={() => void confirmAndEmptyTrash()}
                  onNavBack={navJumpBack}
                  onNavForward={navJumpForward}
                  recentIds={recentIds()}
                  pinnedIds={pinnedIds()}
                  openNodeIds={tabs()
                    .map((t) => t.containerId)
                    .filter((id) => id > 0)}
                  nodes={nodes()}
                  collections={workspaceCollections()}
                  models={models()}
                  automations={automations()}
                  hasActivePage={currentPage() !== null}
                  canAddDocBlocks={
                    currentPage() !== null &&
                    !isCollectionPage(currentPage()!) &&
                    !isCanvasPageNode(currentPage()!)
                  }
                  sidebarCollapsed={sidebarCollapsed()}
                  rightSidebarOpen={rightSidebarOpen()}
                  themes={THEMES}
                  activeTheme={theme()}
                  activeScale={scale()}
                  onSaveSearch={(q) => saveSearch(q)}
                  onSearchServer={async (q) => {
                    const ws = workspace();
                    if (!ws) return [];
                    const res = await client().searchNodes(ws.id, q, 25, "hybrid");
                    return res.nodes ?? [];
                  }}
                  onClose={() => setPaletteOpen(false)}
                  onOpenNode={openNode}
                  onOpenNodeNewTab={openNodeInNewTab}
                  onOpenNodeInSplit={(n) => openNodeInSplit(n, false)}
                  onOpenNodeAtHeading={(n, heading, mode) => {
                    const t = activePaletteTarget();
                    if (mode === "newTab") {
                      openNodeInNewTab(n);
                      setPendingHeadingTarget({ nodeId: n.id, heading });
                      return;
                    }
                    if (mode === "split") {
                      openNodeInSplit(n, false);
                      setPendingHeadingTarget({ nodeId: n.id, heading });
                      return;
                    }
                    if (t && t.isTextPage && t.node.id === n.id) {
                      requestAnimationFrame(() => {
                        dispatchPaneEditorCommand("jump:heading", t.fromPeek, { heading });
                      });
                      return;
                    }
                    openNode(n);
                    setPendingHeadingTarget({ nodeId: n.id, heading });
                  }}
                  activeNode={(() => {
                    const t = activePaletteTarget();
                    return t?.isTextPage ? t.node : null;
                  })()}
                  pageTemplates={(() => {
                    const t = activePaletteTarget();
                    if (!t?.isTextPage || isTemplateNode(t.node)) return [];
                    return insertableTemplatesForTarget(t.node);
                  })()}
                  openTasksCount={() => extractVaultOpenTasks(nodes()).length}
                  onOpenTasksModal={() => setOpenTasksOpen(true)}
                  unresolvedLinksCount={() => extractVaultUnresolvedLinks(nodes()).length}
                  onOpenUnresolvedLinksModal={() => setUnresolvedLinksOpen(true)}
                  onCreateStubFromCursor={(() => {
                    if (!canEdit()) return undefined;
                    const t = activePaletteTarget();
                    if (!t?.isTextPage) return undefined;
                    return () => {
                      requestAnimationFrame(() => {
                        void createStubFromCursor(t.node, t.fromPeek);
                      });
                    };
                  })()}
                  onOpenInsertTemplate={(() => {
                    if (!canEdit()) return undefined;
                    const t = activePaletteTarget();
                    if (!t?.isTextPage || isTemplateNode(t.node)) return undefined;
                    return () => {
                      setInsertTemplateModal({ targetNode: t.node, fromPeek: t.fromPeek });
                    };
                  })()}
                  onInsertTemplate={(() => {
                    if (!canEdit()) return undefined;
                    const t = activePaletteTarget();
                    if (!t?.isTextPage || isTemplateNode(t.node)) return undefined;
                    return (tpl: PageTemplate) => {
                      const plan = planTemplateFieldMerge(tpl, t.node, schemaFieldNamesForNode(t.node));
                      if (plan.matchingBlank.length > 0 || plan.adHocNew.length > 0) {
                        setInsertTemplateModal({
                          targetNode: t.node,
                          fromPeek: t.fromPeek,
                          initialTemplateId: tpl.id,
                        });
                        return;
                      }
                      void runInsertTemplate({
                        template: tpl,
                        propPatch: {},
                        targetNode: t.node,
                        fromPeek: t.fromPeek,
                      });
                    };
                  })()}
                  onExtractActiveNode={(() => {
                    if (!canEdit()) return undefined;
                    const t = activePaletteTarget();
                    if (!t?.isTextPage) return undefined;
                    return () => {
                      requestAnimationFrame(() => {
                        const res = dispatchPaneEditorCommand("composer:extract", t.fromPeek);
                        if (res.extractPlan) {
                          setComposerModal({
                            mode: "extract",
                            sourceNode: t.node,
                            plan: res.extractPlan,
                            fromPeek: t.fromPeek,
                          });
                        } else {
                          showToast(
                            res.message ?? "Select text or place the cursor under a heading to extract",
                          );
                        }
                      });
                    };
                  })()}
                  onMergeActiveNode={(() => {
                    if (!canEdit()) return undefined;
                    const t = activePaletteTarget();
                    if (!t?.isTextPage || isBackingList(t.node)) return undefined;
                    return () => {
                      const safety = checkMergeSourceSafety(t.node, nonTemplateNodes(), allBlocks());
                      if (!safety.ok) {
                        showToast(safety.reason, false, 4500);
                        return;
                      }
                      setComposerModal({
                        mode: "merge",
                        sourceNode: t.node,
                        fromPeek: t.fromPeek,
                      });
                    };
                  })()}
                  onOpenCollection={openCollectionInCurrentTab}
                  onOpenCollectionNewTab={openCollectionInNewTab}
                  onOpenCollectionInSplit={(blk) => openCollectionInSplit(blk, false)}
                  onEditModel={(m) => {
                    setModalError("");
                    setModelModal({ open: true, initial: m });
                  }}
                  onOpenModelBase={(mName) => void openModelCollection(mName)}
                  onGoToModels={() => setModelsManagerOpen(true)}
                  activeNodeModels={activePaletteTarget()?.node.models ?? currentPage()?.models ?? []}
                  onToggleActiveNodeModel={(() => {
                    if (!canEdit()) return undefined;
                    const target = activePaletteTarget()?.node ?? currentPage();
                    if (!target) return undefined;
                    return (modelName: string) => {
                      const has = target.models.includes(modelName);
                      const next = has
                        ? target.models.filter((m) => m !== modelName)
                        : [...target.models, modelName];
                      void ctx.handleUpdateNodeModels(target, next);
                    };
                  })()}
                  onOpenAutomations={() => setContainerTab("automations")}
                  onRunAutomation={(a) => triggerAutomationById(a.id)}
                  onOpenIntakeForm={openIntakeForm}
                  onInstantNewDoc={(title, openMode) => void instantCreateDoc(title, undefined, openMode)}
                  onInstantNewCanvas={(title, openMode) =>
                    void instantCreateCanvasDiagram(title, undefined, openMode)
                  }
                  onInstantNewItem={(title) => void instantCreateItem(title)}
                  onNewChildPage={newChildPageOnScreen}
                  onNewPage={() => {
                    setModalError("");
                    const cur = currentPage();
                    setNewPageModal({ parentId: cur?.id ?? null, parentLabel: cur?.title ?? "" });
                  }}
                  onNewPageFromTemplate={() => {
                    setModalError("");
                    const cur = currentPage();
                    setNewPageModal({
                      parentId: cur?.id ?? null,
                      parentLabel: cur?.title ?? "",
                      fromTemplate: true,
                    });
                  }}
                  onOpenPageSettings={currentPage() ? () => openCurrentPageSettings("general") : undefined}
                  onStepTopLevelPage={stepTopLevelPage}
                  onSaveAsTemplate={() => {
                    const cur = currentPage();
                    if (cur) void handleSavePageAsTemplate(cur);
                  }}
                  onNewModel={(initialName) => {
                    setModalError("");
                    setModelModal({ open: true, initial: null, initialName });
                  }}
                  onNewAutomation={() => openAutomationEditor(null)}
                  onNewReport={() => {
                    // A blank report in the Studio of this container's Reports section.
                    if (!currentPage()) {
                      showToast("Open a page first: reports belong to one");
                      return;
                    }
                    setStudioRequest("new");
                    openCurrentPageSettings("reports");
                  }}
                  onAddBlockKind={(k, scope) => {
                    setContainerTab("page");
                    // The page on screen takes the block; a canvas page has no text for one.
                    const cur = currentPage();
                    openAddBlock(k, {
                      ...(cur && !isCanvasPageNode(cur) ? { hostId: cur.id } : {}),
                      ...(scope ? { scope } : {}),
                    });
                  }}
                  onToggleSidebar={() => {
                    if (zenMode()) {
                      setZenMode(false);
                      setSidebarCollapsed(false);
                    } else {
                      setSidebarCollapsed(!sidebarCollapsed());
                    }
                  }}
                  onToggleRightSidebar={() => {
                    if (zenMode()) {
                      setZenMode(false);
                      setRightSidebarOpen(true);
                    } else {
                      setRightSidebarOpen(!rightSidebarOpen());
                    }
                  }}
                  zenMode={zenMode()}
                  onToggleZenMode={() => {
                    const next = !zenMode();
                    toggleZenMode();
                    showToast(next ? `Focus Mode on (${hotkeyHint("zenMode")} to exit)` : "Focus Mode off");
                  }}
                  onOpenShortcuts={() => setShortcutsOpen(true)}
                  onOpenSettings={() => {
                    setAppSettingsSection("general");
                    setAppSettingsOpen(true);
                  }}
                  onNewBlankTab={openBlankTab}
                  onCloseActiveTab={() => {
                    const curTab = activeTab();
                    if (curTab) closeTab(curTab.id);
                  }}
                  onDuplicateCurrentTab={(() => {
                    const curTab = activeTab();
                    return curTab ? () => duplicateTab(curTab.id) : undefined;
                  })()}
                  onCloseOtherTabs={(() => {
                    const curTab = activeTab();
                    return curTab && primaryTabs().length > 1
                      ? () => closeOtherTabs(curTab.id)
                      : undefined;
                  })()}
                  onCloseTabsToRight={(() => {
                    const curTab = activeTab();
                    const prim = primaryTabs();
                    const idx = curTab ? prim.findIndex((t) => t.id === curTab.id) : -1;
                    return curTab && idx >= 0 && idx < prim.length - 1
                      ? () => closeTabsToRight(curTab.id)
                      : undefined;
                  })()}
                  onSwapSplitPanes={splitTabId() ? swapSplitPanes : undefined}
                  onReopenClosedTab={canReopenClosedTab() ? handleReopenClosedTab : undefined}
                  onCopyActivePageLink={(() => {
                    const ft = focusedTab();
                    const nid = ft && ft.containerId > 0 ? ft.containerId : null;
                    return nid !== null ? () => copyNodeDirectLink(nid) : undefined;
                  })()}
                  onToggleFocusSplitPane={splitTabId() ? toggleActivePaneFocus : undefined}
                  onExportBlueprint={() => void openBlueprint()}
                  onOpenImport={(src) => setImportModalSource(src)}
                  onSelectTheme={(id) => selectTheme(id as ThemeId)}
                  onSelectScale={(id) => selectScale(id as ScaleId)}
                  onOpenNewItem={() => setNewItemOpen(true)}
                  onOpenDailyNote={dailyNotesEnabled?.() === false ? undefined : () => void openDailyNote()}
                  onOpenWeeklyNote={dailyNotesEnabled?.() === false ? undefined : () => void openWeeklyNote()}
                  onOpenMonthlyNote={dailyNotesEnabled?.() === false ? undefined : () => void openMonthlyNote()}
                  onOpenYesterdayDailyNote={
                    dailyNotesEnabled?.() === false ? undefined : () => void openYesterdayDailyNote()
                  }
                  onOpenTomorrowDailyNote={
                    dailyNotesEnabled?.() === false ? undefined : () => void openTomorrowDailyNote()
                  }
                  onStepDailyNote={
                    dailyNotesEnabled?.() === false ? undefined : (dir) => void stepDailyNote(dir)
                  }
                  onRunEditorCommand={(() => {
                    const t = activePaletteTarget();
                    if (!t?.isTextPage) return undefined;
                    return (cmd: EditorCommand) => {
                      requestAnimationFrame(() => {
                        const res = dispatchPaneEditorCommand(cmd, t.fromPeek);
                        if (cmd === "link:follow-split" && res.linkHit?.kind === "wikilink") {
                          const ref = parseWikilinkRef(res.linkHit.target);
                          const targetLower = ref.page.toLowerCase();
                          const hit = nonTemplateNodes().find(
                            (n) => (n.title || "").trim().toLowerCase() === targetLower,
                          );
                          if (hit) {
                            openNodeInSplit(hit, false);
                            if (ref.heading) setPendingHeadingTarget({ nodeId: hit.id, heading: ref.heading });
                          } else {
                            openWikilink(res.linkHit.target, true);
                          }
                          return;
                        }
                        if (res.message) showToast(res.message);
                      });
                    };
                  })()}
                  onRunPageCommand={(() => {
                    const t = activePaletteTarget();
                    if (!t) return undefined;
                    return (cmd: EditorCommand) => {
                      requestAnimationFrame(() => {
                        const res = dispatchPaneEditorCommand(cmd, t.fromPeek);
                        if (res.message) showToast(res.message);
                      });
                    };
                  })()}
                  canInsertDateTime={(() => {
                    const t = activePaletteTarget();
                    return Boolean(canEdit() && t?.isTextPage);
                  })()}
                  canOpenPageHistory={(() => {
                    const t = activePaletteTarget();
                    return Boolean(t && !t.fromPeek && t.isTextPage);
                  })()}
                  canToggleOutline={(() => {
                    const t = activePaletteTarget();
                    return Boolean(t && !t.fromPeek && t.isTextPage);
                  })()}
                  canToggleWidth={(() => {
                    const t = activePaletteTarget();
                    return Boolean(t && !isCanvasPageNode(t.node));
                  })()}
                  canAddProperty={(() => {
                    const t = activePaletteTarget();
                    return Boolean(canEdit() && t);
                  })()}
                  onCopyActiveWikilink={(() => {
                    const t = activePaletteTarget();
                    if (!t) return undefined;
                    const title = (t.node.title || "Untitled").trim();
                    return () => {
                      const link = `[[${title}]]`;
                      void navigator.clipboard?.writeText(link).then(
                        () => showToast(`Copied ${link}`),
                        () => showToast("Could not access clipboard"),
                      );
                    };
                  })()}
                  onCopyActiveMarkdown={(() => {
                    const t = activePaletteTarget();
                    if (!t?.isTextPage) return undefined;
                    const node = t.node;
                    return () => {
                      const md = formatPageMarkdownForCopy(node);
                      void navigator.clipboard?.writeText(md).then(
                        () => showToast(`Copied Markdown for "${node.title || "Untitled"}"`),
                        () => showToast("Could not access clipboard"),
                      );
                    };
                  })()}
                  onToggleSplitView={() => toggleSplitView()}
                  activeNodeTitle={activePaletteTarget()?.node.title}
                  activeNodePinned={(() => {
                    const t = activePaletteTarget();
                    return t ? isPinned(t.node.id) : false;
                  })()}
                  activeNodeHidden={(() => {
                    const t = activePaletteTarget();
                    return t ? isSidebarHidden(t.node) : false;
                  })()}
                  onMoveActiveNode={(() => {
                    const t = activePaletteTarget();
                    return t ? () => setMoveNodeTarget(t.node) : undefined;
                  })()}
                  onRenameActiveNode={(() => {
                    if (!canEdit()) return undefined;
                    const t = activePaletteTarget();
                    if (!t) return undefined;
                    return () => {
                      requestAnimationFrame(() => {
                        const input = t.fromPeek
                          ? document.querySelector<HTMLInputElement>(".peek-backdrop .page-title-input")
                          : (document.querySelector<HTMLInputElement>(
                              ".canvas-primary-pane.pane-active .page-title-input, .canvas-split-pane.pane-active .page-title-input",
                            ) ?? document.querySelector<HTMLInputElement>(".page-title-input"));
                        if (input && input.isConnected) {
                          input.focus();
                          input.select();
                        } else {
                          setSidebarRenameId(t.node.id);
                          setSidebarRenameDraft(t.node.title);
                        }
                      });
                    };
                  })()}
                  onDuplicateActiveNode={(() => {
                    if (!canEdit()) return undefined;
                    const t = activePaletteTarget();
                    return t ? () => void handleDuplicateNode(t.node) : undefined;
                  })()}
                  onTogglePinActiveNode={(() => {
                    const t = activePaletteTarget();
                    return t ? () => togglePin(t.node.id, t.node.title) : undefined;
                  })()}
                  onToggleHideActiveNode={(() => {
                    if (!canEdit()) return undefined;
                    const t = activePaletteTarget();
                    return t ? () => handleToggleSidebarHidden(t.node) : undefined;
                  })()}
                  onDeleteActiveNode={(() => {
                    if (!canEdit()) return undefined;
                    const t = activePaletteTarget();
                    if (!t) return undefined;
                    return () => {
                      if (t.fromPeek) setPeekState(null);
                      void handleDeletePageNode(t.node);
                    };
                  })()}
                />
              </Loading>
            );
          }}
        </Show>

        <Show when={shortcutsOpen()}>
          <ShortcutsModal onClose={() => setShortcutsOpen(false)} />
        </Show>

        <Show when={importModalSource() && workspace()}>
          {(ws) => (
            <Loading fallback={null}>
              <ImportVaultModal
                initialSource={importModalSource()!}
                client={client()}
                workspaceId={ws().id}
                currentPage={currentPage() ?? null}
                onClose={() => setImportModalSource(null)}
                onCompleted={async (createdPageId, summary) => {
                  const ws = workspace();
                  if (!ws) return;
                  const [nodesRes, blocksRes] = await Promise.all([
                    client().listNodes(ws.id),
                    client().listAllBlocks(ws.id),
                  ]);
                  setRawNodes(nodesRes.nodes);
                  setAllBlocks(blocksRes.blocks);
                  if (createdPageId !== null) {
                    const target = nodesRes.nodes.find((n) => n.id === createdPageId);
                    if (target) openNode(target);
                  }
                  showToast(summary);
                }}
              />
            </Loading>
          )}
        </Show>

        <Show when={trashOpen()}>
          <TrashModal
            trashedNodes={trashedNodes()}
            orphanedNodes={orphanedNodesList()}
            allNodes={nodes()}
            nodeIconOf={nodeIconOf}
            onClose={() => setTrashOpen(false)}
            onEmptyTrash={() => void confirmAndEmptyTrash()}
            onRestoreNode={(item) => void restoreTrashedNode(item)}
            onPermanentlyDeleteNode={(item) => void permanentlyDeleteNode(item)}
            onPermanentlyDeleteOrphans={(list) => void permanentlyDeleteNodes(list)}
            trashedBlocks={trashedBlocks()}
            onOpen={() => void refreshTrashedBlocks()}
            onRestoreBlock={(b) => void restoreTrashedBlock(b)}
            onPermanentlyDeleteBlock={(b) => void purgeTrashedBlock(b)}
          />
        </Show>

        <Show when={openTasksOpen()}>
          <Loading fallback={null}>
            <OpenTasksModal
              nodes={nodes()}
              onClose={() => setOpenTasksOpen(false)}
              onOpenNode={(n, heading) => {
                openNode(n);
                if (heading) setPendingHeadingTarget({ nodeId: n.id, heading });
              }}
              onOpenNodeNewTab={openNodeInNewTab}
              onToggleTask={(node, nextBody) => void handleQuickBodyChange(node, nextBody)}
            />
          </Loading>
        </Show>

        <Show when={unresolvedLinksOpen()}>
          <Loading fallback={null}>
            <UnresolvedLinksModal
              nodes={nodes()}
              allBlocks={allBlocks()}
              activeNode={
                peekNode() ??
                (focusedTab()?.containerId
                  ? (nodesById().get(focusedTab()!.containerId) ?? null)
                  : null) ??
                currentPage()
              }
              onClose={() => setUnresolvedLinksOpen(false)}
              onOpenNode={openNode}
              onOpenNodeNewTab={openNodeInNewTab}
              onCreateStubs={(items) => createStubNotes(items)}
            />
          </Loading>
        </Show>
      </Loading>

      <Show when={activityFeedOpen() && workspace()}>
        {(ws) => (
          <Loading>
            <ActivityFeedModal
              workspaceName={ws().name}
              nodesById={nodesById()}
              loadEvents={async () => (await client().listRecentEvents(ws().id, 120)).events ?? []}
              onOpenNode={(n) => openNode(n)}
              onClose={() => setActivityFeedOpen(false)}
            />
          </Loading>
        )}
      </Show>
    </>
  );
}
