// The split view's second pane: whatever its tab shows (a page in any view,
// its settings, the graph, vault health or an empty tab) plus its picker.

import { createMemo, Loading, Show, type Accessor, type Setter } from "solid-js";
import type { ContainerBlock, PropValue, TrackrNode } from "./api";
import type { createPageProps } from "./app/pageProps";
import { isSidebarContainer, type PickerCandidate } from "./app/workspaceHelpers";
import type { ContainerSettingsTab } from "./ContainerSettingsView";
import { EmptyTabView } from "./EmptyTabView";
import { GridCanvas } from "./GridCanvas";
import { ContainerSettingsView, GraphModal, VaultHealthModal } from "./lazyViews";
import { NodePageView } from "./NodePageView";
import { isStandaloneHub, type PageView } from "./pageView";
import { shallowArrayEqual } from "./reactive";
import { SplitPaneShell } from "./SplitPaneShell";
import type { ContainerTab, WorkspaceTab } from "./workspacePrefs";

export interface AppSplitPaneCtx {
  splitTabId: Accessor<string | null>;
  tabs: Accessor<WorkspaceTab[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  canvasBlocksForNode: (nodeId: number) => ContainerBlock[];
  tabDisplayInfo: (t: WorkspaceTab) => { icon: string; title: string; };
  activeTabId: Accessor<string>;
  setSplitTabId: Setter<string | null>;
  setSplitPickerOpen: Setter<boolean>;
  openCollectionInSplit: (blk: ContainerBlock, replaceCurrentSplit?: boolean) => void;
  openNodeInSplit: (n: TrackrNode, replaceCurrentSplit?: boolean) => void;
  setActivePane: Setter<"primary" | "split">;
  activePane: Accessor<"primary" | "split">;
  splitResizing: Accessor<boolean>;
  splitPickerOpen: Accessor<boolean>;
  buildPickerCandidates: (rawQuery: string, includeOpenTabs?: boolean) => PickerCandidate[];
  startSplitResize: (e: PointerEvent) => void;
  setSplitRatio: Setter<number>;
  swapSplitPanes: () => void;
  promoteSplitToMain: () => void;
  closeSplitPane: () => void;
  sharedEmptyTabProps: ReturnType<typeof createPageProps>["sharedEmptyTabProps"];
  openNodeInNewTab: (n: TrackrNode) => void;
  setTabs: Setter<WorkspaceTab[]>;
  rootContainers: Accessor<TrackrNode[]>;
  nonTemplateNodes: Accessor<TrackrNode[]>;
  openNode: (n: TrackrNode) => void;
  allBlocks: Accessor<ContainerBlock[]>;
  handleQuickCreate: (opts: { title: string; kind: "container" | "doc" | "item"; parentId?: number; model?: string; models?: string[]; body_md?: string; props?: Record<string, PropValue>; templateNodeId?: number; }) => Promise<void>;
  sharedSettingsProps: ReturnType<typeof createPageProps>["sharedSettingsProps"];
  patchTabById: (tabId: string, patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  handleDeletePageNode: (node: TrackrNode) => Promise<void>;
  setBrowseBaseModel: (next: string) => void;
  setContainerTab: (next: ContainerTab) => void;
  isLayoutSurface: (n: TrackrNode, sourceBlockId?: number) => boolean;
  sharedCanvasProps: ReturnType<typeof createPageProps>["sharedCanvasProps"];
  handleSwitchView: (node: TrackrNode, target: PageView) => Promise<void>;
  setSettingsSection: Setter<ContainerSettingsTab>;
  openGraphView: (focusNodeId: number | null, opts?: { inNewTab?: boolean; inSplit?: boolean; }) => void;
  sharedPageProps: ReturnType<typeof createPageProps>["sharedPageProps"];
  openWikilink: (targetTitle: string, inNewTab?: boolean) => Promise<void>;
  nodeSettingsId: Accessor<number | null>;
  setNodeSettingsId: Setter<number | null>;
}

export function AppSplitPane(props: { ctx: AppSplitPaneCtx }) {
  const {
    splitTabId, tabs, nodesById, canvasBlocksForNode, tabDisplayInfo, activeTabId, setSplitTabId,
    setSplitPickerOpen, openCollectionInSplit, openNodeInSplit, setActivePane, activePane,
    splitResizing, splitPickerOpen, buildPickerCandidates, startSplitResize, setSplitRatio,
    swapSplitPanes, promoteSplitToMain, closeSplitPane, sharedEmptyTabProps, openNodeInNewTab,
    setTabs, rootContainers, nonTemplateNodes, openNode, allBlocks, handleQuickCreate,
    sharedSettingsProps, patchTabById, handleDeletePageNode, setBrowseBaseModel, setContainerTab,
    isLayoutSurface, sharedCanvasProps, handleSwitchView, setSettingsSection, openGraphView,
    sharedPageProps, openWikilink, nodeSettingsId, setNodeSettingsId,
  } = props.ctx;

  return (
    <Show when={splitTabId() && tabs().find((t) => t.id === splitTabId())}>
      {(() => {
        const sTab = () => tabs().find((t) => t.id === splitTabId())!;
        const sContainer = () => nodesById().get(sTab().containerId) ?? null;
        const sPageNode = () => {
          const oid = sTab().openNodeId;
          return oid !== null ? (nodesById().get(oid) ?? null) : null;
        };
        const sDisplayedNode = () => sPageNode() ?? sContainer();
        const sBlocks = createMemo(
          () => {
            const target = sDisplayedNode();
            return target ? canvasBlocksForNode(target.id) : [];
          },
          { equals: shallowArrayEqual },
        );
        const sInfo = () => tabDisplayInfo(sTab());
        const applySplitCandidate = (cand: PickerCandidate) => {
          if (cand.kind === "tab") {
            if (cand.tab.id !== activeTabId()) setSplitTabId(cand.tab.id);
            setSplitPickerOpen(false);
          } else if (cand.kind === "collection") {
            openCollectionInSplit(cand.block, true);
          } else {
            openNodeInSplit(cand.node, true);
          }
          setActivePane("split");
        };

        return (
          <SplitPaneShell
            icon={sInfo().icon}
            title={sInfo().title}
            active={activePane() === "split"}
            resizing={splitResizing()}
            pickerOpen={splitPickerOpen()}
            getCandidates={(q) => buildPickerCandidates(q, true)}
            onStartResize={startSplitResize}
            onResetRatio={() => setSplitRatio(50)}
            onActivatePane={() => setActivePane("split")}
            onTogglePicker={() => setSplitPickerOpen(!splitPickerOpen())}
            onClosePicker={() => setSplitPickerOpen(false)}
            onSelectCandidate={applySplitCandidate}
            onSwapPanes={swapSplitPanes}
            onPromoteToMain={promoteSplitToMain}
            onCloseSplit={closeSplitPane}
          >
              <Show
                when={sTab().containerTab !== "empty"}
                fallback={
                  <EmptyTabView
                    {...sharedEmptyTabProps()}
                    onOpenNode={(n, inNewTab) => {
                      if (inNewTab) {
                        openNodeInNewTab(n);
                        return;
                      }
                      if (isSidebarContainer(n)) {
                        setTabs(
                          (prev) => prev.map((t) =>
                            t.id === sTab().id
                              ? {
                                  ...t,
                                  containerId: n.id,
                                  containerTab: "layout",
                                  openNodeId: null,
                                  expandedBlockId: null,
                                }
                              : t,
                          ),
                        );
                      } else {
                        setTabs(
                          (prev) => prev.map((t) =>
                            t.id === sTab().id
                              ? {
                                  ...t,
                                  containerId:
                                    n.parent_id ??
                                    (t.containerId > 0 ? t.containerId : rootContainers()[0]?.id ?? n.id),
                                  containerTab: "layout",
                                  openNodeId: n.id,
                                  expandedBlockId: null,
                                }
                              : t,
                          ),
                        );
                      }
                    }}
                    onOpenGraph={() =>
                      setTabs(
                        (prev) => prev.map((t) =>
                          t.id === sTab().id
                            ? { ...t, containerTab: "graph", graphFocusNodeId: null }
                            : t,
                        ),
                      )
                    }
                  />
                }
              >
              <Show
                when={sTab().containerTab !== "graph"}
                fallback={
                  <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading knowledge graph...</span></div>}>
                    <GraphModal
                      allNodes={nonTemplateNodes()}
                      initialFocusNodeId={sTab().graphFocusNodeId ?? null}
                      backLabel="Close split"
                      paneActive={activePane() === "split"}
                      onClose={() => closeSplitPane()}
                      onOpenNode={(n, inNewTab) => {
                        if (inNewTab) openNodeInNewTab(n);
                        else openNode(n);
                      }}
                    />
                  </Loading>
                }
              >
              <Show
                when={sTab().containerTab !== "health"}
                fallback={
                  <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading vault health...</span></div>}>
                    <VaultHealthModal
                      allNodes={nonTemplateNodes()}
                      allBlocks={allBlocks()}
                      backLabel="Close split"
                      paneActive={activePane() === "split"}
                      onClose={() => closeSplitPane()}
                      onOpenNode={(n, inNewTab) => {
                        if (inNewTab) openNodeInNewTab(n);
                        else openNode(n);
                      }}
                      onCreateStub={async ({ title, parentId, props: stubProps }) => {
                        await handleQuickCreate({
                          title,
                          kind: "item",
                          parentId,
                          props: stubProps,
                        });
                      }}
                    />
                  </Loading>
                }
              >
              <Show
                when={nodeSettingsId() === null || nodeSettingsId() !== sDisplayedNode()?.id}
                fallback={
                  <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading page settings...</span></div>}>
                    <ContainerSettingsView
                      {...sharedSettingsProps(() => sDisplayedNode()!)}
                      onOpenAutomations={() => {
                        setNodeSettingsId(null);
                        patchTabById(sTab().id, { containerTab: "automations" });
                      }}
                      onBackToContainer={() => setNodeSettingsId(null)}
                      onDeleteContainer={async () => {
                        const target = sDisplayedNode()!;
                        setNodeSettingsId(null);
                        await handleDeletePageNode(target);
                      }}
                      onBrowseModel={(mName) => {
                        setBrowseBaseModel(mName);
                        setContainerTab("base");
                      }}
                    />
                  </Loading>
                }
              >
              <Show
                when={(() => {
                  const d = sDisplayedNode();
                  return d && !isLayoutSurface(d) ? d : null;
                })()}
                fallback={
                  <Show when={sDisplayedNode()}>
                    {(sc) => (
                      <GridCanvas
                        {...sharedCanvasProps(sc)}
                        blocks={sBlocks()}
                        onChangeView={(v) => {
                          setActivePane("split");
                          void handleSwitchView(sc(), v);
                        }}
                        onDoneTemplate={() => patchTabById(sTab().id, { openNodeId: null })}
                        onOpenContainerSettings={() => {
                          setActivePane("split");
                          setSettingsSection("general");
                          setNodeSettingsId(sc().id);
                        }}
                        onOpenLocalGraph={() => openGraphView(sc().id, { inSplit: true })}
                        paneActive={activePane() === "split"}
                        expandedBlockId={sTab().expandedBlockId}
                        onExpandBlock={(id) => patchTabById(sTab().id, { expandedBlockId: id })}
                        onOpenNode={(n) => {
                          if (isSidebarContainer(n)) {
                            patchTabById(sTab().id, {
                              containerId: n.id,
                              containerTab: "layout",
                              openNodeId: null,
                              expandedBlockId: null,
                            });
                          } else {
                            patchTabById(sTab().id, { containerTab: "layout", openNodeId: n.id });
                          }
                        }}
                        onOpenCollectionNode={(n) => patchTabById(sTab().id, { containerTab: "layout", openNodeId: n.id })}
                      />
                    )}
                  </Show>
                }
              >
                {(spn) => (
                  <NodePageView
                    {...sharedPageProps(spn, () => sTab().expandedBlockId ?? undefined)}
                    paneActive={activePane() === "split"}
                    onSelectSibling={(next) =>
                      setTabs(
                        (prev) => prev.map((t) =>
                          t.id === sTab().id ? { ...t, openNodeId: next.id } : t,
                        ),
                      )
                    }
                    onBack={() => {
                      const cur = spn();
                      const parent =
                        cur.parent_id != null
                          ? (nodesById().get(cur.parent_id) ?? null)
                          : null;
                      const nextId =
                        parent && !isStandaloneHub(parent) ? parent.id : null;
                      setTabs(
                        (prev) => prev.map((t) =>
                          t.id === sTab().id ? { ...t, openNodeId: nextId } : t,
                        ),
                      );
                    }}
                    onOpenNode={(n) => {
                      if (isStandaloneHub(n)) {
                        setTabs(
                          (prev) => prev.map((t) =>
                            t.id === sTab().id
                              ? { ...t, containerId: n.id, openNodeId: null }
                              : t,
                          ),
                        );
                      } else {
                        setTabs(
                          (prev) => prev.map((t) =>
                            t.id === sTab().id ? { ...t, openNodeId: n.id } : t,
                          ),
                        );
                      }
                    }}
                    onOpenWikilink={(t, inNewTab) => void openWikilink(t, inNewTab)}
                    onOpenNodeSettings={(n) => {
                      setActivePane("split");
                      setSettingsSection("general");
                      setNodeSettingsId(n.id);
                    }}
                    onChangeView={(n, v) => {
                      setActivePane("split");
                      void handleSwitchView(n, v);
                    }}
                    expandedDocBlockId={sTab().expandedBlockId ?? null}
                    onExpandDocBlock={(blk) =>
                      setTabs(
                        (prev) => prev.map((t) =>
                          t.id === sTab().id
                            ? { ...t, expandedBlockId: blk ? blk.id : null }
                            : t,
                        ),
                      )
                    }
                    onOpenLocalGraph={(n) => openGraphView(n.id, { inSplit: true })}
                    onDelete={(n) => handleDeletePageNode(n)}
                  />
                )}
              </Show>
              </Show>
              </Show>
              </Show>
              </Show>
          </SplitPaneShell>
        );
      })()}
    </Show>
  );
}
