// The split view's second pane: its tab through PaneContent (the same page
// screen as the primary pane), plus the pane's own bar and picker.

import { Show, type Accessor, type Setter } from "solid-js";
import type { PageBlock, TrackrNode } from "./api";
import type { PickerCandidate } from "./app/workspaceHelpers";
import { PaneContent, type PaneContentCtx } from "./PaneContent";
import { SplitPaneShell } from "./SplitPaneShell";
import type { WorkspaceTab } from "./workspacePrefs";

export interface AppSplitPaneCtx {
  pane: PaneContentCtx;
  splitTabId: Accessor<string | null>;
  tabs: Accessor<WorkspaceTab[]>;
  tabDisplayInfo: (t: WorkspaceTab) => { icon: string; title: string; };
  activeTabId: Accessor<string>;
  setSplitTabId: Setter<string | null>;
  setSplitPickerOpen: Setter<boolean>;
  openCollectionInSplit: (blk: PageBlock, replaceCurrentSplit?: boolean) => void;
  openNodeInSplit: (n: TrackrNode, replaceCurrentSplit?: boolean) => void;
  setActivePane: Setter<"primary" | "split">;
  activePane: Accessor<"primary" | "split">;
  splitResizing: Accessor<boolean>;
  splitPickerOpen: Accessor<boolean>;
  buildPickerCandidates: (rawQuery: string, includeOpenTabs?: boolean) => PickerCandidate[];
  startSplitResize: (e: PointerEvent) => void;
  setSplitRatio: Setter<number>;
  splitOrientation: Accessor<"vertical" | "horizontal">;
  toggleSplitOrientation: () => void;
  splitScrollLinked: Accessor<boolean>;
  toggleSplitScrollLinked: () => void;
  swapSplitPanes: () => void;
  promoteSplitToMain: () => void;
  closeSplitPane: () => void;
  patchTabById: (tabId: string, patch: Partial<Omit<WorkspaceTab, "id">>) => void;
}

export function AppSplitPane(props: { ctx: AppSplitPaneCtx }) {
  const {
    pane, splitTabId, tabs, tabDisplayInfo, activeTabId, setSplitTabId, setSplitPickerOpen,
    openCollectionInSplit, openNodeInSplit, setActivePane, activePane, splitResizing,
    splitPickerOpen, buildPickerCandidates, startSplitResize, setSplitRatio, splitOrientation, toggleSplitOrientation, splitScrollLinked, toggleSplitScrollLinked, swapSplitPanes,
    promoteSplitToMain, closeSplitPane, patchTabById,
  } = props.ctx;

  return (
    <Show when={splitTabId() ? tabs().find((t) => t.id === splitTabId()) : undefined}>
      {(sTab) => {
        const openInSplit = (n: TrackrNode) =>
          patchTabById(sTab().id, { containerId: n.id, containerTab: "page", expandedBlockId: null });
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
            splitOrientation={splitOrientation()}
            onToggleOrientation={toggleSplitOrientation}
            scrollLinked={splitScrollLinked()}
            onToggleScrollLinked={toggleSplitScrollLinked}
          >
            <PaneContent
              ctx={pane}
              tab={sTab}
              split
              patchTab={(patch) => patchTabById(sTab().id, patch)}
              openPage={openInSplit}
              openCollectionNode={(n) => openInSplit(n)}
            />
          </SplitPaneShell>
        );
      }}
    </Show>
  );
}
