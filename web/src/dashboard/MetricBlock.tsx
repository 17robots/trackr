import { createMemo, createSignal, For, Show } from "solid-js";
import type { PageBlock, TrackrNode } from "../api";
import { pageIcon } from "../pageView";
import { evaluateMetricWidget } from "./dashboardEngine";
import { IconSettings } from "../Icons";

export interface MetricBlockProps {
  block: PageBlock;
  cfg: Record<string, string>;
  allNodes: TrackrNode[];
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onEditBlock: (block: PageBlock) => void;
  onOpenMenu: (block: PageBlock, el: HTMLElement) => void;
  onContextMenu: (block: PageBlock, e: MouseEvent) => void;
}

export function MetricBlock(props: MetricBlockProps) {
  const [drillOpen, setDrillOpen] = createSignal(false);
  const res = createMemo(() => evaluateMetricWidget(props.allNodes, props.cfg));
  const accent = () => props.cfg.accent || "accent";
  const label = () => (props.cfg.title || "KPI Metric").trim();
  const scopeLabel = () => {
    const parts: string[] = [];
    if (props.cfg.model) parts.push(`❖ ${props.cfg.model}`);
    else if (props.cfg.collection_tag) parts.push(props.cfg.collection_tag);
    if (props.cfg.filter_field) {
      parts.push(
        props.cfg.filter_value
          ? `${props.cfg.filter_field} ${props.cfg.filter_op || "="} ${props.cfg.filter_value}`
          : `${props.cfg.filter_field} ${props.cfg.filter_op || ""}`.trim(),
      );
    }
    return parts.join(" · ") || "All pages";
  };

  return (
    <div
      class={`dash-kpi-card dash-accent-${accent()}`}
      onContextMenu={(e) => props.onContextMenu(props.block, e)}
    >
      <div class="dash-kpi-top">
        <span class="dash-kpi-title">{label()}</span>
        <div class="dash-card-actions" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            class="icon-btn"
            title="Configure KPI metric"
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

      <button
        type="button"
        class="dash-kpi-value-btn"
        title="Click to inspect matching pages"
        onClick={() => setDrillOpen(!drillOpen())}
      >
        <span class="dash-kpi-value">{res().formatted}</span>
        <Show when={props.cfg.subtitle}>
          <span class="dash-kpi-sub">{props.cfg.subtitle}</span>
        </Show>
      </button>

      <Show when={res().percent !== null}>
        <div class="dash-kpi-bar">
          <div class="dash-kpi-bar-fill" style={{ width: `${res().percent ?? 0}%` }} />
        </div>
      </Show>

      <div class="dash-kpi-foot">
        <span class="dash-kpi-scope">{scopeLabel()}</span>
        <span class="dash-kpi-count">
          {res().count} {res().count === 1 ? "page" : "pages"}
        </span>
      </div>

      <Show when={drillOpen()}>
        <div class="dash-kpi-drill" onPointerDown={(e) => e.stopPropagation()}>
          <Show
            when={res().items.length > 0}
            fallback={<div class="muted" style="font-size: 11.5px; padding: 4px 2px">No matching pages</div>}
          >
            <For each={res().items.slice(0, 12)}>
              {(n) => (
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
                >
                  <span class="dash-query-ico">{pageIcon(n)}</span>
                  <span class="dash-query-title">{n.title}</span>
                </button>
              )}
            </For>
          </Show>
        </div>
      </Show>
    </div>
  );
}
