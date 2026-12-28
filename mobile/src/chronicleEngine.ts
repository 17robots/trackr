import type { TrackrNode } from "./types";
import {
  CHRONICLE_ERA_PALETTE,
  MOBILE_CHRONICLE_TUNING,
  detectDefaultChronicleAxis,
  extractChronicleExcerpt as sharedExtractChronicleExcerpt,
  findNearestCluster as sharedFindNearestCluster,
  formatHistoricalYear,
  formatIsoDatePretty,
  layoutChronicleViewport as sharedLayoutChronicleViewport,
  parseChronicleAxisValue,
  prepareChronicleData as sharedPrepareChronicleData,
  type ChronicleAxisKind,
  type ChronicleCluster as SharedChronicleCluster,
  type ChronicleEraBand,
  type ChronicleItem as SharedChronicleItem,
  type ChronicleLayout as SharedChronicleLayout,
  type ChronicleOrientation,
  type ChronicleScale,
  type ChronicleTick,
  type ParsedChroniclePoint,
  type PrepareChronicleOptions as SharedPrepareChronicleOptions,
  type PreparedChronicleData as SharedPreparedChronicleData,
  type PreparedChronicleEntry as SharedPreparedChronicleEntry,
  type PreparedEraMeta,
  type ViewportLayoutOptions,
} from "../../packages/shared/chronicleEngine";

export {
  CHRONICLE_ERA_PALETTE,
  detectDefaultChronicleAxis,
  formatHistoricalYear,
  formatIsoDatePretty,
  parseChronicleAxisValue,
  type ChronicleAxisKind,
  type ChronicleEraBand,
  type ChronicleOrientation,
  type ChronicleScale,
  type ChronicleTick,
  type ParsedChroniclePoint,
  type PreparedEraMeta,
  type ViewportLayoutOptions,
};

export type PreparedChronicleEntry = SharedPreparedChronicleEntry<TrackrNode>;
export type PreparedChronicleData = SharedPreparedChronicleData<TrackrNode>;
export type ChronicleItem = SharedChronicleItem<TrackrNode>;
export type ChronicleCluster = SharedChronicleCluster<TrackrNode>;
export type ChronicleLayout = SharedChronicleLayout<TrackrNode>;
export type PrepareChronicleOptions = SharedPrepareChronicleOptions<TrackrNode>;

export function extractChronicleExcerpt(
  node: TrackrNode,
  summaryField?: string,
  maxChars = 190,
): string {
  return sharedExtractChronicleExcerpt(node, summaryField, maxChars);
}

export function prepareChronicleData(opts: PrepareChronicleOptions): PreparedChronicleData {
  return sharedPrepareChronicleData<TrackrNode>(opts);
}

export function layoutChronicleViewport(
  data: PreparedChronicleData,
  opts: ViewportLayoutOptions,
): ChronicleLayout {
  return sharedLayoutChronicleViewport<TrackrNode>(data, {
    ...opts,
    tuning: opts.tuning ?? MOBILE_CHRONICLE_TUNING,
  });
}

export function findNearestCluster(
  clusters: ChronicleCluster[],
  targetPx: number,
): ChronicleCluster | null {
  return sharedFindNearestCluster<TrackrNode>(clusters, targetPx);
}
