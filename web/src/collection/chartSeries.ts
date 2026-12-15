import {
  notionColorForValue,
  type ChartMetric,
  type NotionColor,
  type TrackrNode,
} from "../api";
import { UNASSIGNED_GROUP } from "../collectionEngine";

export interface ChartSegment {
  series: string;
  value: number;
  count: number;
  color: NotionColor;
  nodes: TrackrNode[];
}

export interface ChartBucket {
  label: string;
  value: number;
  stackedTotal: number;
  count: number;
  color: NotionColor;
  nodes: TrackrNode[];
  segments: ChartSegment[];
}

export interface ChartSeriesMeta {
  key: string;
  color: NotionColor;
  total: number;
  count: number;
}

export interface ChartSeriesResult {
  buckets: ChartBucket[];
  series: ChartSeriesMeta[];
  hasSplit: boolean;
  maxStackedVal: number;
  maxSegmentVal: number;
  totalVal: number;
}

function computeMetricValue(
  list: TrackrNode[],
  metric: ChartMetric,
  valueField: string,
  numberOf?: (node: TrackrNode, field: string) => number | undefined,
): number {
  if (metric === "count" || !valueField) return list.length;
  const nums = list
    .map((n) => {
      if (numberOf) {
        const computed = numberOf(n, valueField);
        if (computed !== undefined) return computed;
      }
      // Blank values are skipped rather than counted as 0.
      const raw = n.props[valueField];
      return raw === undefined || raw === null || String(raw).trim() === "" ? NaN : Number(raw);
    })
    .filter((x) => Number.isFinite(x));
  if (nums.length === 0) return 0;
  if (metric === "sum") return nums.reduce((a, b) => a + b, 0);
  if (metric === "avg") return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (metric === "min") return Math.min(...nums);
  if (metric === "max") return Math.max(...nums);
  return list.length;
}

/**
 * Computes chart buckets and optional multi-series segments (`splitBy`) for
 * Bar (stacked/grouped), H-Bar, Line, and Donut charts.
 */
export function buildChartSeries(opts: {
  nodes: TrackrNode[];
  groupBy: string;
  splitBy?: string;
  metric: ChartMetric;
  valueField: string;
  colorMap?: Record<string, NotionColor>;
  splitColorMap?: Record<string, NotionColor>;
  labelOf: (node: TrackrNode, field: string) => string;
  numberOf?: (node: TrackrNode, field: string) => number | undefined;
}): ChartSeriesResult {
  const splitField = (opts.splitBy ?? "").trim();
  const hasSplit = Boolean(splitField && splitField !== opts.groupBy);

  const groupMap = new Map<string, TrackrNode[]>();
  const seriesOrder: string[] = [];
  const seriesSeen = new Set<string>();

  for (const n of opts.nodes) {
    const grp = opts.labelOf(n, opts.groupBy).trim() || UNASSIGNED_GROUP;
    let list = groupMap.get(grp);
    if (!list) {
      list = [];
      groupMap.set(grp, list);
    }
    list.push(n);
    if (hasSplit) {
      const ser = opts.labelOf(n, splitField).trim() || UNASSIGNED_GROUP;
      if (!seriesSeen.has(ser)) {
        seriesSeen.add(ser);
        seriesOrder.push(ser);
      }
    }
  }

  const seriesColorMap = new Map<string, NotionColor>();
  const seriesTotals = new Map<string, { total: number; count: number }>();
  for (const sk of seriesOrder) {
    seriesColorMap.set(sk, notionColorForValue(sk, opts.splitColorMap));
    seriesTotals.set(sk, { total: 0, count: 0 });
  }

  const buckets: ChartBucket[] = [];
  let maxStackedVal = 0;
  let maxSegmentVal = 0;

  for (const [label, list] of groupMap.entries()) {
    const value = computeMetricValue(list, opts.metric, opts.valueField, opts.numberOf);
    const segments: ChartSegment[] = [];

    if (hasSplit) {
      const subMap = new Map<string, TrackrNode[]>();
      for (const n of list) {
        const ser = opts.labelOf(n, splitField).trim() || UNASSIGNED_GROUP;
        let sl = subMap.get(ser);
        if (!sl) {
          sl = [];
          subMap.set(ser, sl);
        }
        sl.push(n);
      }
      for (const sk of seriesOrder) {
        const snodes = subMap.get(sk) ?? [];
        const sval =
          snodes.length > 0
            ? computeMetricValue(snodes, opts.metric, opts.valueField, opts.numberOf)
            : 0;
        const color = seriesColorMap.get(sk) ?? "gray";
        segments.push({ series: sk, value: sval, count: snodes.length, color, nodes: snodes });
        if (sval > maxSegmentVal) maxSegmentVal = sval;
        const st = seriesTotals.get(sk)!;
        st.total += Math.max(0, sval);
        st.count += snodes.length;
      }
    }

    const stackedTotal = hasSplit
      ? segments.reduce((acc, s) => acc + Math.max(0, s.value), 0)
      : Math.max(0, value);
    if (stackedTotal > maxStackedVal) maxStackedVal = stackedTotal;
    if (!hasSplit && value > maxSegmentVal) maxSegmentVal = value;

    buckets.push({
      label,
      value,
      stackedTotal,
      count: list.length,
      color: notionColorForValue(label, opts.colorMap),
      nodes: list,
      segments,
    });
  }

  const series: ChartSeriesMeta[] = seriesOrder.map((key) => {
    const st = seriesTotals.get(key) ?? { total: 0, count: 0 };
    return {
      key,
      color: seriesColorMap.get(key) ?? "gray",
      total: st.total,
      count: st.count,
    };
  });

  const totalVal = buckets.reduce((acc, b) => acc + Math.max(0, b.value), 0);

  return {
    buckets,
    series,
    hasSplit,
    maxStackedVal: maxStackedVal > 0 ? maxStackedVal : 1,
    maxSegmentVal: maxSegmentVal > 0 ? maxSegmentVal : 1,
    totalVal,
  };
}
