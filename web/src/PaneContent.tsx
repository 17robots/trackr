// What a pane shows for its tab. The primary pane and the split pane both
// render this, so a page looks and behaves the same in either. A tab shows one
// page, drawn by NodePageView whatever its view. The other tab states are an
// empty tab, the graph, vault health and a page's automations.

import { lazy, Loading, Match, Show, Switch, type Accessor, type Setter } from "solid-js";
import type { Attachment, PageBlock, ModelForm, PropValue, TrackrNode } from "./api";
import type { CreateModalState, PeekState } from "./app/modalState";
import type { createPageProps } from "./app/pageProps";
import type { AutomationsPageProps } from "./AutomationsView";
import type { PageSettingsTab } from "./PageSettingsView";
import { DailyDueStrip } from "./DailyDueStrip";
import { EmptyTabView } from "./EmptyTabView";
import { PageSettingsView, GraphModal, VaultHealthModal } from "./lazyViews";
import { NodePageView, type OpenDisplayMode } from "./NodePageView";
import type { PageView } from "./pageView";
import type { WorkspaceTab } from "./workspacePrefs";

const AutomationsPage = lazy(() => import("./AutomationsView"), { export: "AutomationsPage" });

type TabPatch = Partial<Omit<WorkspaceTab, "id">>;

/** What both panes share from the app. */
export interface PaneContentCtx {
  sharedEmptyTabProps: ReturnType<typeof createPageProps>["sharedEmptyTabProps"];
  sharedSettingsProps: ReturnType<typeof createPageProps>["sharedSettingsProps"];
  sharedPageProps: ReturnType<typeof createPageProps>["sharedPageProps"];
  openNodeInNewTab: (n: TrackrNode) => void;
  openGraphView: (focusNodeId: number | null, opts?: { inNewTab?: boolean; inSplit?: boolean; }) => void;
  openVaultHealthView: (opts?: { inNewTab?: boolean; inSplit?: boolean; }) => void;
  closeSplitPane: () => void;
  connecting: Accessor<boolean>;
  connected: Accessor<boolean>;
  createFirstPage: () => Promise<void>;
  onCreateLocalVault: () => void;
  onOpenServerConnect: () => void;
  onRetryConnection: () => void;
  nodes: Accessor<TrackrNode[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  nonTemplateNodes: Accessor<TrackrNode[]>;
  allBlocks: Accessor<PageBlock[]>;
  nodeSettingsId: Accessor<number | null>;
  setNodeSettingsId: Setter<number | null>;
  setSettingsSection: Setter<PageSettingsTab>;
  handleDeletePageNode: (node: TrackrNode) => Promise<void>;
  handleSwitchView: (node: TrackrNode, target: PageView) => Promise<void>;
  handleQuickPropChange: (node: TrackrNode, key: string, val: PropValue) => Promise<void>;
  dueTodayNodes: Accessor<TrackrNode[]>;
  splitTabId: Accessor<string | null>;
  activePane: Accessor<"primary" | "split">;
  setActivePane: Setter<"primary" | "split">;
  setPeekState: Setter<PeekState | null>;
  openWikilink: (targetTitle: string, inNewTab?: boolean) => Promise<void>;
  openModelCollection: (name: string) => Promise<void>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  setModalError: Setter<string>;
  setCreateModal: Setter<CreateModalState | null>;
  handleQuickCreate: (opts: { title: string; view?: PageView; parentId?: number; model?: string; models?: string[]; body_md?: string; props?: Record<string, PropValue> }) => Promise<void>;
  handleQuickRename: (node: TrackrNode, nextTitle: string) => Promise<void>;
  handleCopyNodes: (list: TrackrNode[], mode?: "copy" | "cut") => void;
  handlePasteNodes: (opts: { parentId?: number; view?: PageView; model?: string; collectionTag?: string; collectionBlock?: number; defaultProps?: Record<string, PropValue>; overrideProps?: Record<string, PropValue>; }) => Promise<TrackrNode[]>;
  itemClipboard: Accessor<{ mode: "copy" | "cut"; items: TrackrNode[]; } | null>;
  automationPageProps: (containerId: () => number | null) => AutomationsPageProps;
  activeUrl: Accessor<string>;
  handleListAttachments: (nodeId?: number) => Promise<Attachment[]>;
  handleDeleteAttachment: (attachmentId: number) => Promise<boolean>;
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
  openCollectionNode: (
    node: TrackrNode,
    block: PageBlock,
    mode: OpenDisplayMode,
    rowOrder?: number[],
  ) => void;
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
  const focusPane = () => ctx.setActivePane(props.split ? "split" : "primary");
  const openParent = (n: TrackrNode) => {
    const parent = n.parent_id != null ? (ctx.nodesById().get(n.parent_id) ?? null) : null;
    if (parent) props.openPage(parent);
  };
  // 1/2 move any page into a peek over its parent page (not from the split pane).
  const peekOverParent = () => {
    if (props.split) return undefined;
    return (m: OpenDisplayMode) => {
      const target = cur();
      const parent = target.parent_id != null ? ctx.nodesById().get(target.parent_id) : undefined;
      if (!parent) return;
      if (m === "center" || m === "side") {
        props.openPage(parent);
        ctx.setPeekState({ nodeId: target.id, mode: m });
      }
    };
  };
  const openSettings = (n: TrackrNode, section: PageSettingsTab) => {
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
            onClose={() => (props.split ? ctx.closeSplitPane() : props.patchTab({ containerTab: "page" }))}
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
            blobBaseUrl={ctx.activeUrl()}
            onListAllAttachments={() => ctx.handleListAttachments()}
            onDeleteAttachment={ctx.handleDeleteAttachment}
            backLabel={props.split ? "Close split" : (page()?.title ?? "Back")}
            paneActive={paneActive()}
            onClose={() => (props.split ? ctx.closeSplitPane() : props.patchTab({ containerTab: "page" }))}
            onOpenNode={openNodeOrNewTab}
            onOpenInSplit={props.split ? undefined : () => ctx.openVaultHealthView({ inSplit: true })}
            onOpenInNewTab={props.split ? undefined : () => ctx.openVaultHealthView({ inNewTab: true })}
            onCreateStub={async ({ title, parentId, props: stubProps }) => {
              await ctx.handleQuickCreate({ title, parentId, props: stubProps });
            }}
          />
        </Loading>
      </Match>

      <Match when={!page()}>
        <Show when={!ctx.connecting()} fallback={loadingState("Opening vault...")}>
          <Show
            when={ctx.connected()}
            fallback={
              <div class="empty-state empty-state-disconnected">
                <div class="empty-state-title">Not connected to a vault</div>
                <div class="empty-state-desc">
                  Start writing offline in a local browser vault, or connect to a Trackr server.
                </div>
                <div class="empty-state-actions">
                  <button
                    type="button"
                    class="btn primary"
                    onClick={() => ctx.onCreateLocalVault()}
                  >
                    Create Local Vault
                  </button>
                  <button
                    type="button"
                    class="btn"
                    onClick={() => ctx.onOpenServerConnect()}
                  >
                    Connect to Server
                  </button>
                  <button
                    type="button"
                    class="btn"
                    onClick={() => ctx.onRetryConnection()}
                  >
                    Retry Connection
                  </button>
                </div>
                <div class="empty-state-cli-hint muted">
                  Running locally? Start <code>trackr serve</code> in a terminal, then click Retry Connection.
                </div>
              </div>
            }
          >
            <div class="empty-state">
              <div>Create your first page to get started.</div>
              <button class="btn primary edit-only" onClick={() => void ctx.createFirstPage()}>
                + New page
              </button>
            </div>
          </Show>
        </Show>
      </Match>

      <Match when={tab().containerTab === "automations"}>
        <Loading fallback={loadingState("Loading automations...")}>
          <AutomationsPage {...ctx.automationPageProps(() => tab().containerId)} />
        </Loading>
      </Match>

      <Match when={page() !== null && ctx.nodeSettingsId() === page()?.id}>
        <Loading fallback={loadingState("Loading page settings...")}>
          <PageSettingsView
            {...ctx.sharedSettingsProps(cur)}
            onBackToPage={() => ctx.setNodeSettingsId(null)}
            onOpenTemplate={(tpl) => {
              ctx.setNodeSettingsId(null);
              props.openPage(tpl);
            }}
            onOpenAutomations={() => {
              ctx.setNodeSettingsId(null);
              props.patchTab({ containerTab: "automations" });
            }}
            onDeletePage={async () => {
              const target = cur();
              ctx.setNodeSettingsId(null);
              await ctx.handleDeletePageNode(target);
            }}
            onBrowseModel={(mName) => {
              ctx.setNodeSettingsId(null);
              void ctx.openModelCollection(mName);
            }}
          />
        </Loading>
      </Match>

      <Match when={page()}>
        <>
          <Show when={/^\d{4}-\d{2}-\d{2}$/.test(cur().title.trim())}>
            <DailyDueStrip
              dateIso={cur().title.trim()}
              allNodes={ctx.nonTemplateNodes()}
              nodes={ctx.dueTodayNodes()}
              onOpenNode={props.openPage}
              onQuickPropChange={(item, k, v) => void ctx.handleQuickPropChange(item, k, v)}
            />
          </Show>
          <NodePageView
            {...ctx.sharedPageProps(cur)}
            tabId={tab().id}
            paneActive={paneActive()}
            onSelectSibling={props.openPage}
            onChangeDisplayMode={peekOverParent()}
            onBack={() => openParent(cur())}
            onOpenNode={props.openPage}
            onOpenWikilink={(t, inNewTab) => void ctx.openWikilink(t, inNewTab)}
            onChangeView={switchView}
            onOpenNodeSettings={(n) => openSettings(n, "models")}
            expandedDocBlockId={tab().expandedBlockId}
            onExpandDocBlock={(blk) => props.patchTab({ expandedBlockId: blk ? blk.id : null })}
            onOpenCollectionNode={props.openCollectionNode}
            onOpenLocalGraph={(n) => ctx.openGraphView(n.id, props.split ? { inSplit: true } : undefined)}
            onDelete={(n) => ctx.handleDeletePageNode(n)}
          />
        </>
      </Match>
    </Switch>
  );
}
