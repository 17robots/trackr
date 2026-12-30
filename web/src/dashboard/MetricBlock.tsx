import "../styles/05-dashboard-blocks.css";
import { createMemo, createSignal, For, Show } from "solid-js";
import type { PageBlock, TrackrNode } from "../api";
import { currentUser } from "../app/access";
import { pageIcon } from "../pageView";
import { evaluateMetricWidget } from "./dashboardEngine";
import { IconSettings } from "../Icons";

export interface MetricBlockProps {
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

export function MetricBlock(props: MetricBlockProps) {
  const [drillOpen, setDrillOpen] = createSignal(false);
  const [showAllDrill, setShowAllDrill] = createSignal(false);
  const res = createMemo(() =>
    evaluateMetricWidget(props.allNodes, props.cfg, {
      allBlocks: props.allBlocks,
      hostNodeId: props.hostNodeId,
      currentUsername: currentUser()?.username ?? "",
    }),
  );
  const accent = () => props.cfg.accent || "accent";
  const label = () => (props.cfg.title || "Summary").trim();
  const sparklinePath = createMemo(() => {
    const tr = res().trend;
    if (!tr || tr.points.length < 2) return null;
    const vals = tr.points.map((p) => p.value);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || 1;
    const w = 120;
    const h = 28;
    const padY = 3;
    const coords = vals.map((v, i) => {
      const x = (i / (vals.length - 1)) * w;
      const y = h - padY - ((v - min) / span) * (h - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return {
      line: `M ${coords.join(" L ")}`,
      area: `M 0,${h} L ${coords.join(" L ")} L ${w},${h} Z`,
      window: tr.window,
      delta: tr.delta,
      deltaPct: tr.deltaPct,
    };
  });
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
            title="Configure summary block"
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
        <div class="dash-kpi-value-row">
          <span class="dash-kpi-value">{res().formatted}</span>
          <Show when={res().targetFormatted}>
            <span class="dash-kpi-target">
              / {res().targetFormatted} ({res().percent ?? 0}%)
            </span>
          </Show>
          <Show when={sparklinePath()}>
            {(sp) => (
              <span
                class={`dash-kpi-delta ${sp().delta > 0 ? "is-up" : sp().delta < 0 ? "is-down" : ""}`}
                title={`Compared with previous ${sp().window} window`}
              >
                {sp().delta > 0 ? "▲" : sp().delta < 0 ? "▼" : "•"}{" "}
                {sp().deltaPct !== null ? `${Math.abs(sp().deltaPct!)}%` : Math.abs(sp().delta)}
              </span>
            )}
          </Show>
        </div>
        <Show when={props.cfg.subtitle}>
          <span class="dash-kpi-sub">{props.cfg.subtitle}</span>
        </Show>
      </button>

      <Show when={sparklinePath()}>
        {(sp) => (
          <div class="dash-kpi-sparkline" title={`Trend over last ${sp().window}`}>
            <svg viewBox="0 0 120 28" preserveAspectRatio="none" width="100%" height="28">
              <path d={sp().area} class="dash-spark-area" />
              <path d={sp().line} class="dash-spark-line" />
            </svg>
          </div>
        )}
      </Show>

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
            <For each={showAllDrill() ? res().items : res().items.slice(0, 12)}>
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
            <Show when={res().items.length > 12}>
              <button
                type="button"
                class="dash-query-row muted"
                style="justify-content: center; font-size: 11.5px"
                onClick={() => setShowAllDrill((v) => !v)}
              >
                {showAllDrill()
                  ? "Show fewer"
                  : `+${res().items.length - 12} more`}
              </button>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
}
