import { For, Show } from "solid-js";
import type { TrackrNode } from "./api";
import { pageIcon } from "./pageView";

export interface EmptyTabViewProps {
  pinnedNodes?: TrackrNode[];
  recentNodes: TrackrNode[];
  rootPages: TrackrNode[];
  nodeIconOf: (node: TrackrNode, fallback: string) => string;
  onOpenNode: (node: TrackrNode, inNewTab?: boolean) => void;
  onOpenQuickOpen: () => void;
  onOpenQuickCapture?: () => void;
  onNewPage: () => void;
  onNewCollectionPage?: () => void;
  onNewCanvasPage?: () => void;
  onOpenPlayground?: () => void;
  onOpenNewPageModal: () => void;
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
        <div class="empty-tab-hero">
          <div class="empty-tab-title">Start writing</div>
          <div class="empty-tab-subtitle">
            Plain Markdown when you want focus. Collections, Models, and Automations when you want structure.
          </div>
        </div>

        <div class="empty-tab-blocks">
          <button
            type="button"
            class="empty-tab-card"
            onClick={() => props.onNewPage()}
          >
            <span class="empty-tab-card-icon">¶</span>
            <span class="empty-tab-card-body">
              <strong>Write a note</strong>
              <span>Blank Markdown page</span>
            </span>
            <span class="kbd">Alt+N</span>
          </button>

          <Show when={props.onNewCollectionPage}>
            <button
              type="button"
              class="empty-tab-card"
              onClick={() => props.onNewCollectionPage?.()}
            >
              <span class="empty-tab-card-icon">⊞</span>
              <span class="empty-tab-card-body">
                <strong>Track a list</strong>
                <span>Table, Board, or Calendar</span>
              </span>
            </button>
          </Show>

          <Show when={props.onNewCanvasPage}>
            <button
              type="button"
              class="empty-tab-card"
              onClick={() => props.onNewCanvasPage?.()}
            >
              <span class="empty-tab-card-icon">◇</span>
              <span class="empty-tab-card-body">
                <strong>Sketch on Canvas</strong>
                <span>Spatial cards &amp; links</span>
              </span>
            </button>
          </Show>

          <Show when={props.onOpenPlayground}>
            <button
              type="button"
              class="empty-tab-card"
              onClick={() => props.onOpenPlayground?.()}
            >
              <span class="empty-tab-card-icon">✦</span>
              <span class="empty-tab-card-body">
                <strong>Try Playground</strong>
                <span>Interactive 4-block guide</span>
              </span>
            </button>
          </Show>
        </div>

        <div class="empty-tab-actions">
          <button
            type="button"
            class="empty-tab-action"
            onClick={() => props.onOpenQuickOpen()}
          >
            <span class="empty-tab-action-label">Open a page or collection</span>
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
            onClick={() => props.onOpenNewPageModal()}
          >
            <span class="empty-tab-action-label">New page, choosing view or template</span>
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
                      {props.nodeIconOf(n, pageIcon(n))}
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
                      {props.nodeIconOf(n, pageIcon(n))}
                    </span>
                    <span class="empty-tab-link-title">{n.title}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show when={props.rootPages.length > 0}>
          <div class="empty-tab-section">
            <div class="empty-tab-section-label">Pages</div>
            <div class="empty-tab-links">
              <For each={props.rootPages.slice(0, 8)}>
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
                      {props.nodeIconOf(c, pageIcon(c))}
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
