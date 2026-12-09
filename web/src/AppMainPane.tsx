// The main pane's content: the open page, layout canvas, model base view,
// automations, container settings, graph or vault health, or an empty tab.

import { createMemo, lazy, Loading, Show, type Accessor, type Setter } from "solid-js";
import type { ContainerBlock, ModelForm, PropValue, SavedBaseView, TrackrClient, TrackrNode, Workspace } from "./api";
import type { ContainerModalState, CreateModalState, PeekState } from "./app/modalState";
import type { createPageProps } from "./app/pageProps";
import type { NodesUpdate } from "./app/workspaceHelpers";
import type { AutomationsPageProps } from "./AutomationsView";
import { CollectionViews } from "./CollectionViews";
import type { ContainerSettingsTab } from "./ContainerSettingsView";
import { DailyDueStrip } from "./DailyDueStrip";
import { todayIso } from "./dates";
import { EmptyTabView } from "./EmptyTabView";
import { GridCanvas } from "./GridCanvas";
import { ContainerSettingsView, GraphModal, VaultHealthModal } from "./lazyViews";
import { NodePageView, type OpenDisplayMode } from "./NodePageView";
import { isStandaloneHub } from "./pageView";
import { shallowArrayEqual } from "./reactive";
import type { ContainerTab, WorkspaceTab } from "./workspacePrefs";

const AutomationsPage = lazy(() => import("./AutomationsView"), { export: "AutomationsPage" });

export interface AppMainPaneCtx {
  containerTab: () => ContainerTab;
  sharedEmptyTabProps: ReturnType<typeof createPageProps>["sharedEmptyTabProps"];
  openNodeInNewTab: (n: TrackrNode) => void;
  openNode: (n: TrackrNode) => void;
  openGraphView: (focusNodeId: number | null, opts?: { inNewTab?: boolean; inSplit?: boolean; }) => void;
  activeContainer: Accessor<TrackrNode | null>;
  connecting: Accessor<boolean>;
  connected: Accessor<boolean>;
  setModalError: Setter<string>;
  setContainerModal: Setter<ContainerModalState | null>;
  workspace: Accessor<Workspace | null>;
  openNodeId: () => number | null;
  nodes: Accessor<TrackrNode[]>;
  nodeSettingsId: Accessor<number | null>;
  isLayoutSurface: (n: TrackrNode, sourceBlockId?: number) => boolean;
  sharedSettingsProps: ReturnType<typeof createPageProps>["sharedSettingsProps"];
  setNodeSettingsId: Setter<number | null>;
  setContainerTab: (next: ContainerTab) => void;
  handleDeletePageNode: (node: TrackrNode) => Promise<void>;
  setOpenNodeId: (next: number | null) => void;
  setBrowseBaseModel: (next: string) => void;
  dueTodayNodes: Accessor<TrackrNode[]>;
  handleQuickPropChange: (node: TrackrNode, key: string, val: PropValue) => Promise<void>;
  sharedPageProps: ReturnType<typeof createPageProps>["sharedPageProps"];
  splitTabId: Accessor<string | null>;
  activePane: Accessor<"primary" | "split">;
  setPeekState: Setter<PeekState | null>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  openWikilink: (targetTitle: string, inNewTab?: boolean) => Promise<void>;
  handleSwitchSurface: (node: TrackrNode, target: "doc" | "grid") => Promise<void>;
  setSettingsSection: Setter<ContainerSettingsTab>;
  activeTab: () => WorkspaceTab | null;
  patchActiveTab: (patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  sharedCanvasProps: ReturnType<typeof createPageProps>["sharedCanvasProps"];
  canvasBlocksForNode: (nodeId: number) => ContainerBlock[];
  expandedBlockId: () => number | null;
  setExpandedBlockId: (next: number | null) => void;
  openNodeFromCollection: (node: TrackrNode, block: ContainerBlock, mode: OpenDisplayMode) => void;
  slashMenuTrigger: Accessor<number>;
  browseBaseModel: () => string;
  globalBaseViews: Accessor<Record<string, { views: SavedBaseView[]; activeId: string; }>>;
  setGlobalBaseViews: Setter<Record<string, { views: SavedBaseView[]; activeId: string; }>>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  setCreateModal: Setter<CreateModalState | null>;
  handleQuickCreate: (opts: { title: string; kind: "container" | "doc" | "item"; parentId?: number; model?: string; models?: string[]; body_md?: string; props?: Record<string, PropValue>; templateNodeId?: number; }) => Promise<void>;
  handleQuickRename: (node: TrackrNode, nextTitle: string) => Promise<void>;
  handleCopyNodes: (list: TrackrNode[], mode?: "copy" | "cut") => void;
  handlePasteNodes: (opts: { parentId?: number; kind?: "container" | "doc" | "item"; model?: string; collectionTag?: string; defaultProps?: Record<string, PropValue>; overrideProps?: Record<string, PropValue>; }) => Promise<TrackrNode[]>;
  itemClipboard: Accessor<{ mode: "copy" | "cut"; items: TrackrNode[]; } | null>;
  automationPageProps: (containerId: () => number | null) => AutomationsPageProps;
  activeContainerId: () => number | null;
  blocks: Accessor<ContainerBlock[]>;
  client: () => TrackrClient;
  setNodes: (next: NodesUpdate) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  deleteContainer: (target: TrackrNode) => Promise<void>;
  nonTemplateNodes: Accessor<TrackrNode[]>;
  closeGraphView: () => void;
  allBlocks: Accessor<ContainerBlock[]>;
  closeVaultHealthView: () => void;
  openVaultHealthView: (opts?: { inNewTab?: boolean; inSplit?: boolean; }) => void;
}

export function AppMainPane(props: { ctx: AppMainPaneCtx }) {
  const {
    containerTab, sharedEmptyTabProps, openNodeInNewTab, openNode, openGraphView, activeContainer,
    connecting, connected, setModalError, setContainerModal, workspace, openNodeId, nodes,
    nodeSettingsId, isLayoutSurface, sharedSettingsProps, setNodeSettingsId, setContainerTab,
    handleDeletePageNode, setOpenNodeId, setBrowseBaseModel, dueTodayNodes, handleQuickPropChange,
    sharedPageProps, splitTabId, activePane, setPeekState, nodesById, openWikilink,
    handleSwitchSurface, setSettingsSection, activeTab, patchActiveTab, sharedCanvasProps,
    canvasBlocksForNode, expandedBlockId, setExpandedBlockId, openNodeFromCollection,
    slashMenuTrigger, browseBaseModel, globalBaseViews, setGlobalBaseViews, formsByModel,
    setCreateModal, handleQuickCreate, handleQuickRename, handleCopyNodes, handlePasteNodes,
    itemClipboard, automationPageProps, activeContainerId, blocks, client, setNodes, showToast,
    deleteContainer, nonTemplateNodes, closeGraphView, allBlocks, closeVaultHealthView,
    openVaultHealthView,
  } = props.ctx;

  return (
    <Show
      when={containerTab() !== "empty"}
      fallback={
        <EmptyTabView
          {...sharedEmptyTabProps()}
          onOpenNode={(n, inNewTab) => {
            if (inNewTab) openNodeInNewTab(n);
            else openNode(n);
          }}
          onOpenGraph={() => openGraphView(null)}
        />
      }
    >
    <Show
      when={activeContainer()}
      fallback={
        <Show
          when={!connecting()}
          fallback={
            <div class="loading-state">
              <div class="loading-dot" />
              <span class="muted">Opening vault...</span>
            </div>
          }
        >
          <div class="empty-state">
            <div>
              {connected()
                ? "Create your first container using the Explorer or press C."
                : "Not connected to a Trackr server yet — start `trackr serve` or pick a vault in the bottom-left switcher."}
            </div>
            <Show when={connected()}>
              <button
                class="btn primary"
                onClick={() => {
                  setModalError("");
                  setContainerModal({
                    parentId: null,
                    parentLabel: workspace()?.name ?? "Workspace",
                  });
                }}
              >
                + New Container
              </button>
            </Show>
          </div>
        </Show>
      }
    >
      {(cur) => {
        const openedPageNode = () => {
          const oid = openNodeId();
          return oid !== null ? (nodes().find((n) => n.id === oid) ?? null) : null;
        };
        const displayedNode = () => openedPageNode() ?? cur();
        const showContainerTabs = () =>
          containerTab() === "graph" ||
          containerTab() === "health" ||
          (!openedPageNode() && containerTab() !== "layout");
        const showLayoutCanvas = () =>
          !showContainerTabs() &&
          nodeSettingsId() !== displayedNode().id &&
          isLayoutSurface(displayedNode());
        return (
        <Show
          when={showContainerTabs() || showLayoutCanvas()}
          fallback={
            <Show
              when={nodeSettingsId() !== displayedNode().id}
              fallback={
                <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading hub settings...</span></div>}>
                  <ContainerSettingsView
                    {...sharedSettingsProps(displayedNode)}
                    onBackToContainer={() => setNodeSettingsId(null)}
                    onOpenAutomations={() => {
                      setNodeSettingsId(null);
                      setContainerTab("automations");
                    }}
                    onDeleteContainer={async () => {
                      const target = displayedNode();
                      setNodeSettingsId(null);
                      await handleDeletePageNode(target);
                    }}
                    onBrowseModel={(mName) => {
                      setNodeSettingsId(null);
                      setOpenNodeId(null);
                      setBrowseBaseModel(mName);
                      setContainerTab("base");
                    }}
                  />
                </Loading>
              }
            >
            <>
              {/* Daily Note "Due Today" Live Strip */}
              <Show
                when={
                  displayedNode().title.trim() === todayIso() &&
                  dueTodayNodes().length > 0
                }
              >
                <DailyDueStrip
                  nodes={dueTodayNodes()}
                  onOpenNode={openNode}
                  onQuickPropChange={(item, k, v) => void handleQuickPropChange(item, k, v)}
                />
              </Show>
              <NodePageView
                {...sharedPageProps(displayedNode)}
                paneActive={splitTabId() ? activePane() === "primary" : true}
                onSelectSibling={(next) => openNode(next)}
                onChangeDisplayMode={(m) => {
                  const target = displayedNode();
                  if (isStandaloneHub(target)) return;
                  if (m === "center" || m === "side") {
                    setOpenNodeId(null);
                    setPeekState({ nodeId: target.id, mode: m });
                  }
                }}
                onBack={() => {
                  const target = displayedNode();
                  const parent =
                    target.parent_id != null
                      ? (nodesById().get(target.parent_id) ?? null)
                      : null;
                  if (isStandaloneHub(target)) {
                    if (parent) openNode(parent);
                    return;
                  }
                  if (parent && !isStandaloneHub(parent)) {
                    setOpenNodeId(parent.id);
                  } else {
                    setOpenNodeId(null);
                  }
                }}
                onOpenNode={openNode}
                onOpenWikilink={(t, inNewTab) => void openWikilink(t, inNewTab)}
                onSwitchToLayout={(n) => void handleSwitchSurface(n, "grid")}
                onOpenNodeSettings={(n) => {
                  setSettingsSection("models");
                  setNodeSettingsId(n.id);
                }}
                expandedDocBlockId={activeTab()?.expandedBlockId ?? null}
                onExpandDocBlock={(blk) =>
                  patchActiveTab({ expandedBlockId: blk ? blk.id : null })
                }
                onOpenLocalGraph={(n) => openGraphView(n.id)}
                onDelete={(n) => handleDeletePageNode(n)}
              />
            </>
            </Show>
          }
        >
        <>
          {/* TAB 1: LAYOUT CANVAS (works on ANY node — Containers, Spaces, or Pages in Layout view!) */}
          <Show when={showLayoutCanvas()}>
            <GridCanvas
              {...sharedCanvasProps(displayedNode)}
              blocks={canvasBlocksForNode(displayedNode().id)}
              onSwitchToPage={() => void handleSwitchSurface(displayedNode(), "doc")}
              onDoneTemplate={() => {
                const target = displayedNode();
                if (openNodeId() === target.id) {
                  setOpenNodeId(null);
                } else if (target.parent_id !== null) {
                  const parent = nodesById().get(target.parent_id);
                  if (parent) openNode(parent);
                }
              }}
              onOpenContainerSettings={() => {
                const target = displayedNode();
                setSettingsSection("general");
                if (openedPageNode()) {
                  setNodeSettingsId(target.id);
                } else {
                  setContainerTab("settings");
                }
              }}
              onOpenLocalGraph={() => openGraphView(displayedNode().id)}
              paneActive={splitTabId() ? activePane() === "primary" : true}
              expandedBlockId={expandedBlockId()}
              onExpandBlock={(id) => setExpandedBlockId(id)}
              onOpenNode={openNode}
              onOpenCollectionNode={openNodeFromCollection}
              slashMenuTrigger={slashMenuTrigger()}
            />
          </Show>

          {/* GLOBAL BASE VIEW (opened from a Model card) */}
          <Show when={containerTab() === "base"}>
            {(() => {
              const baseState = () => {
                const m = browseBaseModel();
                return (
                  globalBaseViews()[m] ?? {
                    views: [
                      {
                        id: "default",
                        name: "Table",
                        type: "table" as const,
                        filters: [],
                        sortField: "title",
                        sortDir: "asc" as const,
                      },
                    ],
                    activeId: "default",
                  }
                );
              };
              const baseNodes = createMemo(
                () => nodes().filter((n) => n.models.includes(browseBaseModel())),
                { equals: shallowArrayEqual },
              );
              return (
                <div class="global-base-card">
                  <CollectionViews
                    nodes={baseNodes()}
                    allNodes={nodes()}
                    views={baseState().views}
                    activeViewId={baseState().activeId}
                    onChangeViews={(nextViews, nextActiveId) =>
                      setGlobalBaseViews((prev) => ({
                        ...prev,
                        [browseBaseModel()]: { views: nextViews, activeId: nextActiveId },
                      }))
                    }
                    modelForm={formsByModel()[browseBaseModel()]}
                    formsByModel={formsByModel()}
                    headerLeft={
                      <div class="row" style="gap: 8px">
                        <button
                          type="button"
                          class="ghost-tool"
                          onClick={() => {
                            setSettingsSection("models");
                            setContainerTab("settings");
                          }}
                        >
                          ← Models
                        </button>
                        <strong style="font-size: 13px">{browseBaseModel()}</strong>
                        <span class="subtle-tag">global</span>
                      </div>
                    }
                    addLabel={browseBaseModel()}
                    onAddNew={(extraProps) => {
                      setModalError("");
                      setCreateModal({
                        parentId: cur().id,
                        parentLabel: cur().title,
                        defaultKind: "item",
                        collectionModel: browseBaseModel(),
                        initialProps: extraProps,
                      });
                    }}
                    onQuickCreate={(title, initialProps, extra) =>
                      handleQuickCreate({
                        title,
                        kind: "item",
                        model: browseBaseModel(),
                        models: extra?.models?.length ? [...new Set([browseBaseModel(), ...extra.models])] : undefined,
                        body_md: extra?.body_md,
                        props: initialProps,
                      })
                    }
                    onQuickRename={(n, t) => void handleQuickRename(n, t)}
                    onDeleteNode={(n) => void handleDeletePageNode(n)}
                    onCopyNodes={handleCopyNodes}
                    onPasteNodes={(overrideProps) =>
                      handlePasteNodes({
                        parentId: cur().id,
                        kind: "item",
                        model: browseBaseModel(),
                        overrideProps,
                      })
                    }
                    copiedItemCount={itemClipboard()?.items.length ?? 0}
                    onOpenNode={openNode}
                    onOpenNodeNewTab={openNodeInNewTab}
                    onOpenWikilink={(t, inNewTab) => void openWikilink(t, inNewTab)}
                    onQuickPropChange={handleQuickPropChange}
                    keyboardActive={containerTab() === "base" && browseBaseModel() !== null}
                  />
                </div>
              );
            })()}
          </Show>

          {/* TAB 3: AUTOMATIONS (server-run: trigger -> steps; history; secrets) */}
          <Show when={containerTab() === "automations"}>
            <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading automations...</span></div>}>
            <AutomationsPage {...automationPageProps(activeContainerId)} />
            </Loading>
          </Show>

          {/* TAB 4: CONTAINER SETTINGS HUB (General, Models, Import, Reports) */}
          <Show when={containerTab() === "settings"}>
            <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading settings...</span></div>}>
            <ContainerSettingsView
              {...sharedSettingsProps(cur)}
              onBackToContainer={() => setContainerTab("layout")}
              onOpenAutomations={() => setContainerTab("automations")}
              canvasBlocks={blocks()}
              onRenameContainer={async (nextTitle) => {
                const ws = workspace();
                if (!ws) return;
                const updated = await client().updateNode(ws.id, cur().id, {
                  title: nextTitle,
                });
                setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
                showToast(`Renamed to "${nextTitle}"`);
              }}
              onDeleteContainer={() => deleteContainer(cur())}
              onBrowseModel={(mName) => {
                setBrowseBaseModel(mName);
                setContainerTab("base");
              }}
            />
            </Loading>
          </Show>

          {/* TAB 5: FULL-PANE KNOWLEDGE GRAPH VIEW (Workspace or Local Graph) */}
          <Show when={containerTab() === "graph"}>
            <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading knowledge graph...</span></div>}>
              <GraphModal
                allNodes={nonTemplateNodes()}
                initialFocusNodeId={activeTab()?.graphFocusNodeId ?? null}
                backLabel={displayedNode().title}
                paneActive={splitTabId() ? activePane() === "primary" : true}
                onClose={closeGraphView}
                onOpenNode={(n, inNewTab) => {
                  if (inNewTab) openNodeInNewTab(n);
                  else openNode(n);
                }}
                onOpenInSplit={(fid) => openGraphView(fid, { inSplit: true })}
                onOpenInNewTab={(fid) => openGraphView(fid, { inNewTab: true })}
              />
            </Loading>
          </Show>

          {/* TAB 6: FULL-PANE VAULT HEALTH VIEW */}
          <Show when={containerTab() === "health"}>
            <Loading fallback={<div class="loading-state"><div class="loading-dot" /><span class="muted">Loading vault health...</span></div>}>
              <VaultHealthModal
                allNodes={nonTemplateNodes()}
                allBlocks={allBlocks()}
                backLabel={displayedNode().title}
                paneActive={splitTabId() ? activePane() === "primary" : true}
                onClose={closeVaultHealthView}
                onOpenNode={(n, inNewTab) => {
                  if (inNewTab) openNodeInNewTab(n);
                  else openNode(n);
                }}
                onOpenInSplit={() => openVaultHealthView({ inSplit: true })}
                onOpenInNewTab={() => openVaultHealthView({ inNewTab: true })}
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
          </Show>
        </>
        </Show>
        );
      }}
    </Show>
    </Show>
  );
}
