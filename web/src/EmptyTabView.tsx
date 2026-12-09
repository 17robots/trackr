import { For, Show } from "solid-js";
import type { TrackrNode } from "./api";
import { isCollectionPage } from "./pageView";

export interface EmptyTabViewProps {
  pinnedNodes?: TrackrNode[];
  recentNodes: TrackrNode[];
  rootContainers: TrackrNode[];
  nodeIconOf: (node: TrackrNode, fallback: string) => string;
  onOpenNode: (node: TrackrNode, inNewTab?: boolean) => void;
  onOpenQuickOpen: () => void;
  onOpenQuickCapture?: () => void;
  onNewPage: () => void;
  onNewContainer: () => void;
  onOpenDailyNote: () => void;
  onOpenGraph: () => void;
}

export function EmptyTabView(props: EmptyTabViewProps) {
  const handleNodeClick = (n: TrackrNode, e: MouseEvent) => {
    props.onOpenNode(n, e.metaKey || e.ctrlKey);
  };

  return (
    <div class="empty-tab-view">
      <div class="empty-tab-inner">
        <div class="empty-tab-title">No page open</div>

        <div class="empty-tab-actions">
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onOpenQuickOpen()}
          >
            <span class="empty-tab-action-label">Open a page, hub, or base</span>
            <span class="kbd">⌘O</span>
          </button>
          <Show when={props.onOpenQuickCapture}>
            <button
              type="button"
              class="empty-tab-action"
              onClick={() => props.onOpenQuickCapture?.()}
            >
              <span class="empty-tab-action-label">Quick capture or use template</span>
              <span class="kbd">⌘J</span>
            </button>
          </Show>
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onNewPage()}
          >
            <span class="empty-tab-action-label">Create new page</span>
            <span class="kbd">Alt+N</span>
          </button>
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onNewContainer()}
          >
            <span class="empty-tab-action-label">Create new layout hub</span>
            <span class="kbd">C</span>
          </button>
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onOpenDailyNote()}
          >
            <span class="empty-tab-action-label">Today's daily note</span>
            <span class="kbd">Alt+D</span>
          </button>
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onOpenGraph()}
          >
            <span class="empty-tab-action-label">Open knowledge graph</span>
            <span class="kbd">⌘⇧G</span>
          </button>
        </div>

        <Show when={(props.pinnedNodes ?? []).length > 0}>
          <div class="empty-tab-section">
            <div class="empty-tab-section-label">Pinned</div>
            <div class="empty-tab-links">
              <For each={(props.pinnedNodes ?? []).slice(0, 6)}>
                {(n) => (
                  <button
                    type="button"
                    class="empty-tab-link"
                    onClick={(e) => handleNodeClick(n, e)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenNode(n, true);
                      }
                    }}
                  >
                    <span class="empty-tab-link-icon">
                      {props.nodeIconOf(n, n.kind === "container" ? "▣" : "¶")}
                    </span>
                    <span class="empty-tab-link-title">{n.title}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={props.recentNodes.length > 0}>
          <div class="empty-tab-section">
            <div class="empty-tab-section-label">Recent</div>
            <div class="empty-tab-links">
              <For each={props.recentNodes.slice(0, 6)}>
                {(n) => (
                  <button
                    type="button"
                    class="empty-tab-link"
                    onClick={(e) => handleNodeClick(n, e)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenNode(n, true);
                      }
                    }}
                  >
                    <span class="empty-tab-link-icon">
                      {props.nodeIconOf(n, n.kind === "container" ? "▣" : "¶")}
                    </span>
                    <span class="empty-tab-link-title">{n.title}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={props.rootContainers.length > 0}>
          <div class="empty-tab-section">
            <div class="empty-tab-section-label">Pages & Hubs</div>
            <div class="empty-tab-links">
              <For each={props.rootContainers.slice(0, 8)}>
                {(c) => (
                  <button
                    type="button"
                    class="empty-tab-link"
                    onClick={(e) => handleNodeClick(c, e)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        props.onOpenNode(c, true);
                      }
                    }}
                  >
                    <span class="empty-tab-link-icon">
                      {props.nodeIconOf(c, isCollectionPage(c) ? "⊞" : "▣")}
                    </span>
                    <span class="empty-tab-link-title">{c.title}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
