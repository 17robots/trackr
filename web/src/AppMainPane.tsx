// The primary pane: the active tab's page (or other tab state) through PaneContent.

import { Show } from "solid-js";
import type { ContainerBlock, TrackrNode } from "./api";
import type { OpenDisplayMode } from "./NodePageView";
import { PaneContent, type PaneContentCtx } from "./PaneContent";
import type { WorkspaceTab } from "./workspacePrefs";

export interface AppMainPaneCtx {
  pane: PaneContentCtx;
  activeTab: () => WorkspaceTab | null;
  patchActiveTab: (patch: Partial<Omit<WorkspaceTab, "id">>) => void;
  openNode: (n: TrackrNode) => void;
  openNodeFromCollection: (
    node: TrackrNode,
    block: ContainerBlock,
    mode: OpenDisplayMode,
    rowOrder?: number[],
  ) => void;
}

// Stands in while no tab is open (connecting, or a vault with no pages): it
// shows no page, so the pane shows the loading or first-page state.
const NO_TAB: WorkspaceTab = {
  id: "",
  containerId: 0,
  containerTab: "layout",
  expandedBlockId: null,
  openNodeId: null,
  browseBaseModel: "",
};

export function AppMainPane(props: { ctx: AppMainPaneCtx }) {
  const ctx = props.ctx;
  return (
    <Show when={ctx.activeTab() ?? NO_TAB}>
      {(tab) => (
        <PaneContent
          ctx={ctx.pane}
          tab={tab}
          split={false}
          patchTab={ctx.patchActiveTab}
          openPage={ctx.openNode}
          openCollectionNode={ctx.openNodeFromCollection}
        />
      )}
    </Show>
  );
}
