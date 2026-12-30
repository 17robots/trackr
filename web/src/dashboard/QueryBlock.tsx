import "../styles/05-dashboard-blocks.css";
import { createMemo, createSignal, For, Show } from "solid-js";
import { tagColorForValue, type PageBlock, type TrackrNode } from "../api";
import { currentUser } from "../app/access";
import { pageIcon } from "../pageView";
import { evaluateQueryWidget } from "./dashboardEngine";
import { IconSettings } from "../Icons";

export interface QueryBlockProps {
  block: PageBlock;
  cfg: Record<string, string>;
  allNodes: TrackrNode[];
  allBlocks?: PageBlock[];
  hostNodeId?: number;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onEditBlock: (block: PageBlock) => void;
  onOpenMenu: (block: PageBlock, el: HTMLElement) => void;
  onContextMenu: (block: PageBlock, e: MouseEvent) => void;
}

function shortDate(iso?: string): string {
  if (!iso) return "";
  return iso.slice(0, 10);
}

export function QueryBlock(props: QueryBlockProps) {
  const [liveFilter, setLiveFilter] = createSignal("");
  const res = createMemo(() =>
    evaluateQueryWidget(props.allNodes, props.cfg, liveFilter(), {
      allBlocks: props.allBlocks,
      hostNodeId: props.hostNodeId,
      currentUsername: currentUser()?.username ?? "",
    }),
  );
  const title = () => (props.cfg.title || "Saved Search").trim();

  return (
    <div
      class="dash-query-card"
      onContextMenu={(e) => props.onContextMenu(props.block, e)}
    >
      <div class="dash-query-head">
        <div class="dash-query-head-left">
          <span class="dash-query-glyph">⌕</span>
          <span class="dash-query-heading">{title()}</span>
          <span class="dash-query-badge">{res().totalMatches}</span>
          <Show when={props.cfg.query}>
            <span class="dash-query-chip" title="Saved search query">
              {props.cfg.query}
            </span>
          </Show>
        </div>
        <div class="dash-card-actions" onPointerDown={(e) => e.stopPropagation()}>
          <input
            type="search"
            class="input dash-query-filter"
            value={liveFilter()}
            placeholder="Filter…"
            onInput={(e) => setLiveFilter(e.currentTarget.value)}
          />
          <button
            type="button"
            class="icon-btn"
            title="Configure live query"
            onClick={(e) => {
              e.stopPropagation();
              props.onEditBlock(props.block);
            }}
          >
            <IconSettings size={14} />
          </button>
          <button
            type="button"
            class="icon-btn block-dots-btn"
            title="Block options"
            onClick={(e) => {
              e.stopPropagation();
              props.onOpenMenu(props.block, e.currentTarget);
            }}
          >
            ⋯
          </button>
        </div>
      </div>

      <div class="dash-query-list">
        <Show
          when={res().items.length > 0}
          fallback={
            <div class="muted" style="font-size: 12px; padding: 10px 4px">
              No matching pages across this workspace.
            </div>
          }
        >
          <For each={res().items}>
            {(n) => {
              const statusVal = () => {
                const raw = n.props.status ?? n.props.priority ?? n.props.stage;
                return raw !== undefined && raw !== "" && typeof raw !== "boolean" ? String(raw) : "";
              };
              return (
                <button
                  type="button"
                  class="dash-query-row"
                  onClick={(e) => {
                    if ((e.ctrlKey || e.metaKey) && props.onOpenNodeNewTab) {
                      props.onOpenNodeNewTab(n);
                    } else {
                      props.onOpenNode(n);
                    }
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && props.onOpenNodeNewTab) {
                      e.preventDefault();
                      props.onOpenNodeNewTab(n);
                    }
                  }}
                >
                  <span class="dash-query-ico">{pageIcon(n)}</span>
                  <span class="dash-query-title">{n.title}</span>
                  <Show when={statusVal()}>
                    <span class={`compact-prop-pill npill-${tagColorForValue(statusVal())}`}>
                      {statusVal()}
                    </span>
                  </Show>
                  <span class="dash-query-date">{shortDate(n.updated_at)}</span>
                </button>
              );
            }}
          </For>
        </Show>
      </div>
    </div>
  );
}
