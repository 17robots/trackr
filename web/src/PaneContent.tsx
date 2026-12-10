// What a pane shows for its tab. The primary pane and the split pane both
// render this, so a page looks and behaves the same in either. A tab shows one
// page; its body follows the page's view (layout and collection pages draw the
// grid, text and canvas pages the page editor). The other tab states are an
// empty tab, the graph, vault health, a page's automations and a model's base.

import { createMemo, lazy, Loading, Match, Show, Switch, type Accessor, type Setter } from "solid-js";
import type { ContainerBlock, ModelForm, PropValue, SavedBaseView, TrackrNode } from "./api";
import type { CreateModalState, PeekState } from "./app/modalState";
import type { createPageProps } from "./app/pageProps";
import type { AutomationsPageProps } from "./AutomationsView";
import { CollectionViews } from "./CollectionViews";
import type { ContainerSettingsTab } from "./ContainerSettingsView";
import { DailyDueStrip } from "./DailyDueStrip";
import { todayIso } from "./dates";
import { EmptyTabView } from "./EmptyTabView";
import { GridCanvas } from "./GridCanvas";
import { ContainerSettingsView, GraphModal, VaultHealthModal } from "./lazyViews";
import { NodePageView, type OpenDisplayMode } from "./NodePageView";
import { isStandaloneHub, type PageView } from "./pageView";
import { shallowArrayEqual } from "./reactive";
import type { WorkspaceTab } from "./workspacePrefs";

const AutomationsPage = lazy(() => import("./AutomationsView"), { export: "AutomationsPage" });

type TabPatch = Partial<Omit<WorkspaceTab, "id">>;

/** What both panes share from the app. */
export interface PaneContentCtx {
  sharedEmptyTabProps: ReturnType<typeof createPageProps>["sharedEmptyTabProps"];
  sharedSettingsProps: ReturnType<typeof createPageProps>["sharedSettingsProps"];
  sharedPageProps: ReturnType<typeof createPageProps>["sharedPageProps"];
  sharedCanvasProps: ReturnType<typeof createPageProps>["sharedCanvasProps"];
  openNodeInNewTab: (n: TrackrNode) => void;
  openGraphView: (focusNodeId: number | null, opts?: { inNewTab?: boolean; inSplit?: boolean; }) => void;
  openVaultHealthView: (opts?: { inNewTab?: boolean; inSplit?: boolean; }) => void;
  closeSplitPane: () => void;
  connecting: Accessor<boolean>;
  connected: Accessor<boolean>;
  createFirstPage: () => Promise<void>;
  nodes: Accessor<TrackrNode[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  nonTemplateNodes: Accessor<TrackrNode[]>;
  allBlocks: Accessor<ContainerBlock[]>;
  nodeSettingsId: Accessor<number | null>;
  setNodeSettingsId: Setter<number | null>;
  setSettingsSection: Setter<ContainerSettingsTab>;
  isLayoutSurface: (n: TrackrNode, sourceBlockId?: number) => boolean;
  canvasBlocksForNode: (nodeId: number) => ContainerBlock[];
  handleDeletePageNode: (node: TrackrNode) => Promise<void>;
  handleSwitchView: (node: TrackrNode, target: PageView) => Promise<void>;
  handleQuickPropChange: (node: TrackrNode, key: string, val: PropValue) => Promise<void>;
  dueTodayNodes: Accessor<TrackrNode[]>;
  splitTabId: Accessor<string | null>;
  activePane: Accessor<"primary" | "split">;
  setActivePane: Setter<"primary" | "split">;
  setPeekState: Setter<PeekState | null>;
  openWikilink: (targetTitle: string, inNewTab?: boolean) => Promise<void>;
  slashMenuTrigger: Accessor<number>;
  globalBaseViews: Accessor<Record<string, { views: SavedBaseView[]; activeId: string; }>>;
  setGlobalBaseViews: Setter<Record<string, { views: SavedBaseView[]; activeId: string; }>>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  setModalError: Setter<string>;
  setCreateModal: Setter<CreateModalState | null>;
  handleQuickCreate: (opts: { title: string; kind: "container" | "doc" | "item"; parentId?: number; model?: string; models?: string[]; body_md?: string; props?: Record<string, PropValue>; templateNodeId?: number; }) => Promise<void>;
  handleQuickRename: (node: TrackrNode, nextTitle: string) => Promise<void>;
  handleCopyNodes: (list: TrackrNode[], mode?: "copy" | "cut") => void;
  handlePasteNodes: (opts: { parentId?: number; kind?: "container" | "doc" | "item"; model?: string; collectionTag?: string; defaultProps?: Record<string, PropValue>; overrideProps?: Record<string, PropValue>; }) => Promise<TrackrNode[]>;
  itemClipboard: Accessor<{ mode: "copy" | "cut"; items: TrackrNode[]; } | null>;
  automationPageProps: (containerId: () => number | null) => AutomationsPageProps;
}

export interface PaneContentProps {
  ctx: PaneContentCtx;
  /** The tab this pane shows. */
  tab: () => WorkspaceTab;
  /** This is the split pane rather than the primary one. */
  split: boolean;
  patchTab: (patch: TabPatch) => void;
  /** Shows a page in this pane. */
  openPage: (n: TrackrNode) => void;
  /** Opens a row of a collection on this pane's page (in a peek or in full). */
  openCollectionNode: (node: TrackrNode, block: ContainerBlock, mode: OpenDisplayMode) => void;
}

const loadingState = (label: string) => (
  <div class="loading-state"><div class="loading-dot" /><span class="muted">{label}</span></div>
);

export function PaneContent(props: PaneContentProps) {
  const ctx = props.ctx;
  const tab = () => props.tab();
  const page = () => ctx.nodesById().get(tab().containerId) ?? null;
  // The page for the views below. A Match's own accessor throws once its match is gone,
  // and callbacks and drafts still run while a view is torn down, so this keeps the
  // last page shown instead.
  let lastPage: TrackrNode | null = null;
  const cur = (): TrackrNode => {
    const p = page();
    if (p) lastPage = p;
    return (p ?? lastPage) as TrackrNode;
  };
  const paneActive = () => {
    if (props.split) return ctx.activePane() === "split";
    return ctx.splitTabId() ? ctx.activePane() === "primary" : true;
  };
  // Layout and collection pages draw the grid; text and canvas pages the page editor.
  const showsGrid = () => {
    const p = page();
    return p !== null && ctx.isLayoutSurface(p);
  };
  const focusPane = () => ctx.setActivePane(props.split ? "split" : "primary");
  const openParent = (n: TrackrNode) => {
    const parent = n.parent_id != null ? (ctx.nodesById().get(n.parent_id) ?? null) : null;
    if (parent) props.openPage(parent);
  };
  const openSettings = (n: TrackrNode, section: ContainerSettingsTab) => {
    focusPane();
    ctx.setSettingsSection(section);
    ctx.setNodeSettingsId(n.id);
  };
  const switchView = (n: TrackrNode, v: PageView) => {
    focusPane();
    void ctx.handleSwitchView(n, v);
  };
  const openNodeOrNewTab = (n: TrackrNode, inNewTab?: boolean) => {
    if (inNewTab) ctx.openNodeInNewTab(n);
    else props.openPage(n);
  };
  const layoutBlocks = createMemo(() => ctx.canvasBlocksForNode(cur()?.id ?? 0), { equals: shallowArrayEqual });

  return (
    <Switch>
      <Match when={tab().containerTab === "empty"}>
        <EmptyTabView
          {...ctx.sharedEmptyTabProps()}
          onOpenNode={openNodeOrNewTab}
          onOpenGraph={() => props.patchTab({ containerTab: "graph", graphFocusNodeId: null, expandedBlockId: null })}
        />
      </Match>

      <Match when={tab().containerTab === "graph"}>
        <Loading fallback={loadingState("Loading knowledge graph...")}>
          <GraphModal
            allNodes={ctx.nonTemplateNodes()}
            initialFocusNodeId={tab().graphFocusNodeId ?? null}
            backLabel={props.split ? "Close split" : (page()?.title ?? "Back")}
            paneActive={paneActive()}
            onClose={() => (props.split ? ctx.closeSplitPane() : props.patchTab({ containerTab: "layout" }))}
            onOpenNode={openNodeOrNewTab}
            onOpenInSplit={props.split ? undefined : (fid) => ctx.openGraphView(fid, { inSplit: true })}
            onOpenInNewTab={props.split ? undefined : (fid) => ctx.openGraphView(fid, { inNewTab: true })}
          />
        </Loading>
      </Match>

      <Match when={tab().containerTab === "health"}>
        <Loading fallback={loadingState("Loading vault health...")}>
          <VaultHealthModal
            allNodes={ctx.nonTemplateNodes()}
            allBlocks={ctx.allBlocks()}
            backLabel={props.split ? "Close split" : (page()?.title ?? "Back")}
            paneActive={paneActive()}
            onClose={() => (props.split ? ctx.closeSplitPane() : props.patchTab({ containerTab: "layout" }))}
            onOpenNode={openNodeOrNewTab}
            onOpenInSplit={props.split ? undefined : () => ctx.openVaultHealthView({ inSplit: true })}
            onOpenInNewTab={props.split ? undefined : () => ctx.openVaultHealthView({ inNewTab: true })}
            onCreateStub={async ({ title, parentId, props: stubProps }) => {
              await ctx.handleQuickCreate({ title, kind: "item", parentId, props: stubProps });
            }}
          />
        </Loading>
      </Match>

      <Match when={!page()}>
        <Show when={!ctx.connecting()} fallback={loadingState("Opening vault...")}>
          <div class="empty-state">
            <div>
              {ctx.connected()
                ? "Create your first page to get started."
                : "Not connected to a Trackr server yet — start `trackr serve` or pick a vault in the bottom-left switcher."}
            </div>
            <Show when={ctx.connected()}>
              <button class="btn primary" onClick={() => void ctx.createFirstPage()}>
                + New page
              </button>
            </Show>
          </div>
        </Show>
      </Match>

      <Match when={tab().containerTab === "automations"}>
        <Loading fallback={loadingState("Loading automations...")}>
          <AutomationsPage {...ctx.automationPageProps(() => tab().containerId)} />
        </Loading>
      </Match>

      <Match when={tab().containerTab === "base"}>
        <ModelBase ctx={ctx} cur={cur} tab={tab} paneActive={paneActive} patchTab={props.patchTab} openPage={props.openPage} />
      </Match>

      <Match when={page() !== null && ctx.nodeSettingsId() === page()?.id}>
        <Loading fallback={loadingState("Loading page settings...")}>
          <ContainerSettingsView
            {...ctx.sharedSettingsProps(cur)}
            onBackToContainer={() => ctx.setNodeSettingsId(null)}
            onOpenAutomations={() => {
              ctx.setNodeSettingsId(null);
              props.patchTab({ containerTab: "automations" });
            }}
            onDeleteContainer={async () => {
              const target = cur();
              ctx.setNodeSettingsId(null);
              await ctx.handleDeletePageNode(target);
            }}
            onBrowseModel={(mName) => {
              ctx.setNodeSettingsId(null);
              props.patchTab({ browseBaseModel: mName, containerTab: "base" });
            }}
          />
        </Loading>
      </Match>

      <Match when={showsGrid()}>
        <GridCanvas
          {...ctx.sharedCanvasProps(cur)}
          blocks={layoutBlocks()}
          onChangeView={(v) => switchView(cur(), v)}
          onDoneTemplate={() => openParent(cur())}
          onOpenContainerSettings={() => openSettings(cur(), "general")}
          onOpenLocalGraph={() => ctx.openGraphView(cur().id, props.split ? { inSplit: true } : undefined)}
          paneActive={paneActive()}
          expandedBlockId={tab().expandedBlockId}
          onExpandBlock={(id) => props.patchTab({ expandedBlockId: id })}
          onOpenNode={props.openPage}
          onOpenCollectionNode={props.openCollectionNode}
          slashMenuTrigger={ctx.slashMenuTrigger()}
        />
      </Match>

      <Match when={page()}>
        <>
          <Show when={cur().title.trim() === todayIso() && ctx.dueTodayNodes().length > 0}>
            <DailyDueStrip
              nodes={ctx.dueTodayNodes()}
              onOpenNode={props.openPage}
              onQuickPropChange={(item, k, v) => void ctx.handleQuickPropChange(item, k, v)}
            />
          </Show>
          <NodePageView
            {...ctx.sharedPageProps(cur)}
            paneActive={paneActive()}
            onSelectSibling={props.openPage}
            onChangeDisplayMode={
              props.split
                ? undefined
                : (m) => {
                    // A page moves into a peek over its parent page.
                    const target = cur();
                    const parent = target.parent_id != null ? ctx.nodesById().get(target.parent_id) : undefined;
                    if (isStandaloneHub(target) || !parent) return;
                    if (m === "center" || m === "side") {
                      props.openPage(parent);
                      ctx.setPeekState({ nodeId: target.id, mode: m });
                    }
                  }
            }
            onBack={() => openParent(cur())}
            onOpenNode={props.openPage}
            onOpenWikilink={(t, inNewTab) => void ctx.openWikilink(t, inNewTab)}
            onChangeView={switchView}
            onOpenNodeSettings={(n) => openSettings(n, "models")}
            expandedDocBlockId={tab().expandedBlockId}
            onExpandDocBlock={(blk) => props.patchTab({ expandedBlockId: blk ? blk.id : null })}
            onOpenLocalGraph={(n) => ctx.openGraphView(n.id, props.split ? { inSplit: true } : undefined)}
            onDelete={(n) => ctx.handleDeletePageNode(n)}
          />
        </>
      </Match>
    </Switch>
  );
}

// Every page with a model, across the vault (opened from a Model card).
function ModelBase(props: {
  ctx: PaneContentCtx;
  cur: () => TrackrNode;
  tab: () => WorkspaceTab;
  paneActive: () => boolean;
  patchTab: (patch: TabPatch) => void;
  openPage: (n: TrackrNode) => void;
}) {
  const ctx = props.ctx;
  const model = () => props.tab().browseBaseModel;
  const baseState = () =>
    ctx.globalBaseViews()[model()] ?? {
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
    };
  const baseNodes = createMemo(
    () => ctx.nodes().filter((n) => n.models.includes(model())),
    { equals: shallowArrayEqual },
  );
  return (
    <div class="global-base-card">
      <CollectionViews
        nodes={baseNodes()}
        allNodes={ctx.nodes()}
        views={baseState().views}
        activeViewId={baseState().activeId}
        onChangeViews={(nextViews, nextActiveId) =>
          ctx.setGlobalBaseViews((prev) => ({
            ...prev,
            [model()]: { views: nextViews, activeId: nextActiveId },
          }))
        }
        modelForm={ctx.formsByModel()[model()]}
        formsByModel={ctx.formsByModel()}
        headerLeft={
          <div class="row" style="gap: 8px">
            <button
              type="button"
              class="ghost-tool"
              onClick={() => {
                ctx.setSettingsSection("models");
                props.patchTab({ containerTab: "layout" });
                ctx.setNodeSettingsId(props.cur().id);
              }}
            >
              ← Models
            </button>
            <strong style="font-size: 13px">{model()}</strong>
            <span class="subtle-tag">global</span>
          </div>
        }
        addLabel={model()}
        onAddNew={(extraProps) => {
          ctx.setModalError("");
          ctx.setCreateModal({
            parentId: props.cur().id,
            parentLabel: props.cur().title,
            defaultKind: "item",
            collectionModel: model(),
            initialProps: extraProps,
          });
        }}
        onQuickCreate={(title, initialProps, extra) =>
          ctx.handleQuickCreate({
            title,
            kind: "item",
            model: model(),
            models: extra?.models?.length ? [...new Set([model(), ...extra.models])] : undefined,
            body_md: extra?.body_md,
            props: initialProps,
          })
        }
        onQuickRename={(n, t) => void ctx.handleQuickRename(n, t)}
        onDeleteNode={(n) => void ctx.handleDeletePageNode(n)}
        onCopyNodes={ctx.handleCopyNodes}
        onPasteNodes={(overrideProps) =>
          ctx.handlePasteNodes({
            parentId: props.cur().id,
            kind: "item",
            model: model(),
            overrideProps,
          })
        }
        copiedItemCount={ctx.itemClipboard()?.items.length ?? 0}
        onOpenNode={props.openPage}
        onOpenNodeNewTab={ctx.openNodeInNewTab}
        onOpenWikilink={(t, inNewTab) => void ctx.openWikilink(t, inNewTab)}
        onQuickPropChange={ctx.handleQuickPropChange}
        keyboardActive={props.paneActive()}
      />
    </div>
  );
}
