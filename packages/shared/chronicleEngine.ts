// Pure Chronicle timeline axis parser, multi-era layout engine, tick generator,
// and cluster binary search shared between web and mobile.

export interface ChronicleNode {
  id: number;
  title: string;
  body_md: string;
  updated_at: string;
  props?: Record<string, unknown>;
}

export type ChronicleAxisKind = "date" | "year" | "fantasy_era" | "number" | "ordinal";
export type ChronicleOrientation = "horizontal" | "vertical";
export type ChronicleScale = "proportional" | "even";

export interface ParsedChroniclePoint {
  kind: ChronicleAxisKind;
  /** Numeric coordinate within its era (ms for date, signed number for year/number/fantasy_era, index for ordinal). */
  value: number;
  /** Era bucket rank for multi-era fantasy strings like "1E 201", "Third Age 3019", "Act 2, Scene 4". */
  eraRank?: number;
  /** Human-readable era label extracted from a fantasy string (e.g. "4E", "Third Age", "Act 2"). */
  eraLabel?: string;
  /** Prefix word for pure prefixed numbers (e.g. "Session", "Day", "Chapter", "Year"). */
  prefix?: string;
  /** Clean display label derived from the raw value. */
  displayLabel: string;
}

export interface PreparedChronicleEntry<TNode extends ChronicleNode = ChronicleNode> {
  node: TNode;
  coord: number;
  /** Pixel offset from startPad at zoom = 1.0 (for horizontal & vertical base scales). */
  baseOffsetH: number;
  baseOffsetV: number;
  dateLabel: string;
  rawAxisStr: string;
  era: string;
  index: number;
  hasAxisValue: boolean;
}

export interface PreparedEraMeta {
  rank: number;
  min: number;
  max: number;
  label: string;
  offset: number;
}

export interface PreparedChronicleData<TNode extends ChronicleNode = ChronicleNode> {
  axisKind: ChronicleAxisKind;
  axisPrefix: string;
  effectiveScale: ChronicleScale;
  entries: PreparedChronicleEntry<TNode>[];
  unscheduled: TNode[];
  minCoord: number;
  maxCoord: number;
  /** Base pixels per coordinate unit at zoom = 1.0 (for horizontal / vertical). */
  basePxPerUnitH: number;
  basePxPerUnitV: number;
  eraMetas: PreparedEraMeta[];
  summaryField?: string;
}

export interface ChronicleItem<TNode extends ChronicleNode = ChronicleNode> {
  node: TNode;
  /** Normalized numeric coordinate along the axis (post multi-era offset). */
  coord: number;
  /** Display text shown on the date/axis pill. */
  dateLabel: string;
  /** Raw unformatted axis text. */
  rawAxisStr: string;
  /** Era label (from explicit eraField or parsed fantasy era). */
  era: string;
  /** Plain-text documentary blurb (computed lazily for active item when using viewport layout). */
  excerpt: string;
  /** Pixel position along the spine at current zoom (including startPad). */
  px: number;
  /** Sort order index (0..N-1). */
  index: number;
  /** Whether this item had a parseable axis value (vs unscheduled/fallback). */
  hasAxisValue: boolean;
}

export interface ChronicleCluster<TNode extends ChronicleNode = ChronicleNode> {
  id: string;
  items: ChronicleItem<TNode>[];
  /** Center pixel coordinate along the spine (including startPad). */
  px: number;
  /** Branch side: up/down in horizontal, left/right in vertical. */
  side: "a" | "b";
  /** Date/axis range label shown on the spine pill. */
  label: string;
  /** Primary era of the cluster. */
  era: string;
}

export interface ChronicleTick {
  px: number;
  label: string;
  major: boolean;
}

export interface ChronicleEraBand {
  label: string;
  startPx: number;
  endPx: number;
  colorIndex: number;
}

export interface ChronicleLayout<TNode extends ChronicleNode = ChronicleNode> {
  axisKind: ChronicleAxisKind;
  axisPrefix: string;
  items: ChronicleItem<TNode>[];
  clusters: ChronicleCluster<TNode>[];
  ticks: ChronicleTick[];
  eraBands: ChronicleEraBand[];
  /** Total scrollable track length in CSS pixels (includes startPad + endPad). */
  trackLength: number;
  /** Leading padding in CSS pixels before the first item/tick. */
  startPad: number;
  /** Base pixels per coordinate unit at current zoom. */
  pxPerUnit: number;
  /** Normalized coordinate bounds. */
  minCoord: number;
  maxCoord: number;
  /** Items lacking an axis value (placed in unscheduled tray). */
  unscheduled: TNode[];
}

export interface ChronicleViewportTuning {
  minZoom: number;
  maxZoom: number;
  minStartPad: number;
  startPadRatio: number;
  minGapH: number;
  minGapV: number;
  minMajorH: number;
  minMajorV: number;
  maxTicks: number;
  maxEraTicks: number;
}

export const DEFAULT_CHRONICLE_TUNING: ChronicleViewportTuning = {
  minZoom: 0.15,
  maxZoom: 25,
  minStartPad: 200,
  startPadRatio: 0.5,
  minGapH: 96,
  minGapV: 74,
  minMajorH: 90,
  minMajorV: 72,
  maxTicks: 240,
  maxEraTicks: 180,
};

export const MOBILE_CHRONICLE_TUNING: ChronicleViewportTuning = {
  minZoom: 0.2,
  maxZoom: 20,
  minStartPad: 150,
  startPadRatio: 0.48,
  minGapH: 104,
  minGapV: 88,
  minMajorH: 92,
  minMajorV: 76,
  maxTicks: 180,
  maxEraTicks: 160,
};

export const CHRONICLE_ERA_PALETTE = [
  "#7aa2e3",
  "#4dab7a",
  "#d9a45c",
  "#a78bfa",
  "#d884ac",
  "#5eb5c9",
  "#d98a5b",
  "#8db96b",
];

const ORDINAL_WORDS: Record<string, number> = {
  zero: 0,
  zeroth: 0,
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
};

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const MS_PER_DAY = 86_400_000;

export function formatIsoDatePretty(
  ms: number,
  precision: "day" | "month" | "year" = "day",
): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getUTCFullYear();
  const m = SHORT_MONTHS[d.getUTCMonth()];
  const day = d.getUTCDate();
  if (precision === "year") return String(y);
  if (precision === "month") return `${m} ${y}`;
  return `${m} ${day}, ${y}`;
}

export function formatHistoricalYear(year: number): string {
  const rounded = Math.round(year);
  if (rounded < 0) return `${Math.abs(rounded)} BCE`;
  return String(rounded);
}

/**
 * Pick a smart default Chronicle axis field when the view hasn't saved one explicitly.
 */
export function detectDefaultChronicleAxis(
  availableFields: string[],
  primaryDateField: string,
): string {
  const patterns = [
    /^year$/i,
    /^wy$/i,
    /^era_date$/i,
    /^era_year$/i,
    /^timeline$/i,
    /^date$/i,
    /^when$/i,
    /^time$/i,
    /^start/i,
    /^session$/i,
    /^chapter$/i,
    /^order$/i,
  ];
  for (const re of patterns) {
    const hit = availableFields.find((f) => re.test(f));
    if (hit) return hit;
  }
  return primaryDateField || "";
}

/**
 * Parse a date, historical year (BCE/CE), fantasy multi-era string ("4E 201", "Third Age 3019",
 * "Age 2, Year 14", "Act 2 · Scene 4"), prefixed number ("Session 12", "Day 4"), or raw number.
 * Returns null if the string cannot be parsed numerically.
 */
export function parseChronicleAxisValue(raw: unknown): ParsedChroniclePoint | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    return { kind: "number", value: raw, displayLabel: String(raw) };
  }
  if (typeof raw === "boolean") return null;

  const s = String(raw).trim();
  if (!s) return null;

  // 1. ISO date: YYYY-MM-DD (with optional time or range start) or YYYY-MM
  const isoDay = s.match(
    /^(-?\d{1,6})-(\d{1,2})-(\d{1,2})(?:[T\s].*|(?:\s*(?:\.\.|to|–|—)\s*.*))?$/,
  );
  if (isoDay) {
    const y = Number(isoDay[1]);
    const mo = Number(isoDay[2]);
    const da = Number(isoDay[3]);
    if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
      const d = new Date(Date.UTC(y, mo - 1, da));
      if (y >= 0 && y < 100) d.setUTCFullYear(y);
      return {
        kind: "date",
        value: d.getTime(),
        displayLabel: formatIsoDatePretty(d.getTime(), "day"),
      };
    }
  }
  const isoMonth = s.match(/^(-?\d{1,6})-(\d{1,2})$/);
  if (isoMonth) {
    const y = Number(isoMonth[1]);
    const mo = Number(isoMonth[2]);
    if (mo >= 1 && mo <= 12) {
      const d = new Date(Date.UTC(y, mo - 1, 1));
      if (y >= 0 && y < 100) d.setUTCFullYear(y);
      return {
        kind: "date",
        value: d.getTime(),
        displayLabel: formatIsoDatePretty(d.getTime(), "month"),
      };
    }
  }

  // 2. Slash date: YYYY/MM/DD
  const slashDay = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (slashDay) {
    const ms = Date.UTC(Number(slashDay[1]), Number(slashDay[2]) - 1, Number(slashDay[3]));
    return { kind: "date", value: ms, displayLabel: formatIsoDatePretty(ms, "day") };
  }

  // 3. Historical BCE / BC / CE / AD year
  const bceMatch = s.match(/^(\d+(?:\.\d+)?)\s*(BCE|BC|B\.C\.E\.|B\.C\.|CE|AD|C\.E\.|A\.D\.)$/i);
  if (bceMatch) {
    const num = Number(bceMatch[1]);
    const suffix = bceMatch[2].toUpperCase().replace(/\./g, "");
    return { kind: "year", value: suffix.startsWith("B") ? -num : num, displayLabel: s };
  }
  const adPrefix = s.match(/^(AD|CE|A\.D\.|C\.E\.)\s*(\d+(?:\.\d+)?)$/i);
  if (adPrefix) {
    return { kind: "year", value: Number(adPrefix[2]), displayLabel: s };
  }

  // 4. Compact fantasy era: "1E 450", "4E 201", "3A 3019"
  const compactEra = s.match(/^(\d{1,2})([EAea])[\s\-.,:]+(-?\d+(?:\.\d+)?)$/);
  if (compactEra) {
    const eraRank = Number(compactEra[1]);
    return {
      kind: "fantasy_era",
      eraRank,
      eraLabel: `${eraRank}${compactEra[2].toUpperCase()}`,
      value: Number(compactEra[3]),
      displayLabel: s,
    };
  }

  // 5. Named/numbered fantasy era: "Third Age 3019", "Age 2, Year 14", "Act 2 · Scene 4"
  const wordEra = s.match(
    /^(zero|zeroth|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|[ivx]+)\s+(age|era|epoch|cycle|act|book|part|arc)[\s,\-·:]+(?:(?:year|yr|y|day|scene|chapter|ch)\.?\s*)?(-?\d+(?:\.\d+)?)$/i,
  );
  if (wordEra) {
    const rank = ORDINAL_WORDS[wordEra[1].toLowerCase()];
    if (rank !== undefined) {
      const eraLabel = `${wordEra[1][0].toUpperCase()}${wordEra[1].slice(1)} ${wordEra[2][0].toUpperCase()}${wordEra[2].slice(1)}`;
      return {
        kind: "fantasy_era",
        eraRank: rank,
        eraLabel,
        value: Number(wordEra[3]),
        displayLabel: s,
      };
    }
  }
  const numEra = s.match(
    /^(age|era|epoch|cycle|act|book|part|arc|season)\s*(\d+)[\s,\-·:]+(?:(?:year|yr|y|day|scene|chapter|ch|ep|episode)\.?\s*)?(-?\d+(?:\.\d+)?)$/i,
  );
  if (numEra) {
    const eraRank = Number(numEra[2]);
    const eraWord = numEra[1][0].toUpperCase() + numEra[1].slice(1).toLowerCase();
    return {
      kind: "fantasy_era",
      eraRank,
      eraLabel: `${eraWord} ${eraRank}`,
      value: Number(numEra[3]),
      displayLabel: s,
    };
  }

  // 6. Plain signed number
  if (/^-?\d+(?:\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (Number.isFinite(num)) return { kind: "number", value: num, displayLabel: s };
  }

  // 7. Natural English date: "Jul 20, 1969"
  if (/^[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{3,4}$/.test(s)) {
    const ms = Date.parse(s + " UTC");
    if (Number.isFinite(ms)) {
      return { kind: "date", value: ms, displayLabel: formatIsoDatePretty(ms, "day") };
    }
  }

  // 8. Prefixed number: "Session 14", "Day 7", "Year 1240", "WY 240"
  const prefixed = s.match(/^([A-Za-z][A-Za-z\s#.-]{0,18}?)\s*[:#\-]?\s*(-?\d+(?:\.\d+)?)$/);
  if (prefixed) {
    const num = Number(prefixed[2]);
    if (Number.isFinite(num)) {
      return { kind: "number", value: num, prefix: prefixed[1].trim(), displayLabel: s };
    }
  }

  return null;
}

function defaultStripEmbedMarkers(bodyMd: string): string {
  return bodyMd
    .replace(/:::trackr-row[\s\S]*?:::/g, (m) => m.replace(/:::trackr-row[^\n]*|:::/g, ""))
    .replace(/:::trackr-[^:\n]+:::/g, "");
}

/** Extract a clean 2–3 line documentary excerpt from an explicit summary property or markdown body. */
export function extractChronicleExcerpt(
  node: ChronicleNode,
  summaryField?: string,
  maxChars = 190,
  stripBody: (md: string) => string = defaultStripEmbedMarkers,
): string {
  if (summaryField) {
    const raw = node.props?.[summaryField];
    if (raw !== undefined && raw !== null && raw !== "") {
      const txt = String(raw).trim();
      if (txt) return txt.length > maxChars ? txt.slice(0, maxChars - 1).trimEnd() + "…" : txt;
    }
  }
  const rawBody = stripBody(node.body_md || "");
  if (!rawBody.trim()) return "";
  const lines = rawBody.split(/\r?\n/);
  const parts: string[] = [];
  let inFence = false;
  for (const rawLine of lines) {
    const t = rawLine.trim();
    if (t.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !t) continue;
    if (parts.length === 0 && t.startsWith("#")) {
      const heading = t.replace(/^#+\s*/, "").trim();
      if (heading.toLowerCase() === (node.title || "").trim().toLowerCase()) continue;
    }
    const cleaned = t
      .replace(/^#+\s*/, "")
      .replace(/^[-*+]\s+\[[ xX]\]\s*/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/^>\s*/, "")
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_`~]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned) parts.push(cleaned);
    if (parts.join(" ").length >= maxChars) break;
  }
  const joined = parts.join(" ");
  if (joined.length <= maxChars) return joined;
  return joined.slice(0, maxChars - 1).trimEnd() + "…";
}

function niceStep(rawStep: number): number {
  if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
  const exp = Math.floor(Math.log10(rawStep));
  const mag = Math.pow(10, exp);
  const norm = rawStep / mag;
  if (norm <= 1) return mag;
  if (norm <= 2) return 2 * mag;
  if (norm <= 2.5) return 2.5 * mag;
  if (norm <= 5) return 5 * mag;
  return 10 * mag;
}

function formatNumericTick(val: number, kind: ChronicleAxisKind, prefix: string): string {
  if (kind === "year") return formatHistoricalYear(val);
  const numStr = Math.abs(val - Math.round(val)) < 1e-6 ? String(Math.round(val)) : val.toFixed(1);
  if (prefix) return `${prefix} ${numStr}`;
  return numStr;
}

/** Generate only the date ticks overlapping [winMinPx, winMaxPx] (O(visible) instead of O(zoom)). */
function generateDateTicks(
  minMs: number,
  maxMs: number,
  coordToPx: (c: number) => number,
  pxToCoord: (px: number) => number,
  minMajorPx: number,
  maxTicks: number,
  winMinPx?: number,
  winMaxPx?: number,
): ChronicleTick[] {
  const ticks: ChronicleTick[] = [];
  const pxPerMs = (coordToPx(maxMs) - coordToPx(minMs)) / Math.max(1, maxMs - minMs);
  const pxPerDay = pxPerMs * MS_PER_DAY;
  const pxPerYear = pxPerDay * 365.25;

  const visMinMs = winMinPx !== undefined ? Math.max(minMs, pxToCoord(winMinPx)) : minMs;
  const visMaxMs = winMaxPx !== undefined ? Math.min(maxMs, pxToCoord(winMaxPx)) : maxMs;
  if (visMaxMs < visMinMs) return ticks;

  const startD = new Date(visMinMs);
  const endD = new Date(visMaxMs);

  if (pxPerYear < minMajorPx * 0.9) {
    const yearsPerTick = niceStep(minMajorPx / Math.max(pxPerYear, 1e-9));
    const minorYears = yearsPerTick >= 10 ? yearsPerTick / 5 : Math.max(1, yearsPerTick / 2);
    const firstYear = Math.floor(startD.getUTCFullYear() / minorYears) * minorYears;
    const lastYear = endD.getUTCFullYear() + yearsPerTick;
    let guard = 0;
    for (let y = firstYear; y <= lastYear && guard < maxTicks; y += minorYears, guard++) {
      const d = new Date(Date.UTC(Math.round(y), 0, 1));
      if (y >= 0 && y < 100) d.setUTCFullYear(Math.round(y));
      const ms = d.getTime();
      if (
        ms < minMs - yearsPerTick * 365 * MS_PER_DAY ||
        ms > maxMs + yearsPerTick * 365 * MS_PER_DAY
      ) {
        continue;
      }
      const isMajor = Math.abs(y / yearsPerTick - Math.round(y / yearsPerTick)) < 1e-6;
      ticks.push({
        px: coordToPx(ms),
        label: isMajor ? String(Math.round(y)) : "",
        major: isMajor,
      });
    }
    return ticks;
  }

  if (pxPerDay * 30 < minMajorPx * 0.9) {
    const stepMonths = pxPerDay * 90 >= minMajorPx * 0.6 ? 3 : 6;
    const firstYear = startD.getUTCFullYear();
    const lastYear = endD.getUTCFullYear() + 1;
    let guard = 0;
    for (let y = firstYear; y <= lastYear && guard < maxTicks; y++) {
      for (let m = 0; m < 12; m += stepMonths) {
        guard++;
        const d = new Date(Date.UTC(y, m, 1));
        if (y >= 0 && y < 100) d.setUTCFullYear(y);
        const ms = d.getTime();
        if (ms < visMinMs - 95 * MS_PER_DAY || ms > visMaxMs + 95 * MS_PER_DAY) continue;
        const isMajor = m === 0;
        ticks.push({ px: coordToPx(ms), label: isMajor ? String(y) : "", major: isMajor });
      }
    }
    return ticks;
  }

  if (pxPerDay * 7 < minMajorPx * 0.9) {
    let y = startD.getUTCFullYear();
    let m = startD.getUTCMonth();
    let guard = 0;
    while (guard < maxTicks) {
      guard++;
      const d = new Date(Date.UTC(y, m, 1));
      if (y >= 0 && y < 100) d.setUTCFullYear(y);
      const ms = d.getTime();
      if (ms > visMaxMs + 32 * MS_PER_DAY) break;
      if (ms >= visMinMs - 32 * MS_PER_DAY) {
        ticks.push({
          px: coordToPx(ms),
          label: m === 0 ? `${SHORT_MONTHS[m]} ${y}` : SHORT_MONTHS[m],
          major: true,
        });
        const mid = new Date(Date.UTC(y, m, 15));
        if (y >= 0 && y < 100) mid.setUTCFullYear(y);
        ticks.push({ px: coordToPx(mid.getTime()), label: "", major: false });
      }
      m++;
      if (m >= 12) {
        m = 0;
        y++;
      }
    }
    return ticks;
  }

  const dayStep = Math.max(1, Math.round(niceStep(minMajorPx / Math.max(pxPerDay, 1e-6))));
  const startDayMs = Math.floor(visMinMs / MS_PER_DAY) * MS_PER_DAY;
  let guard = 0;
  for (
    let ms = startDayMs;
    ms <= visMaxMs + dayStep * MS_PER_DAY && guard < maxTicks;
    ms += MS_PER_DAY, guard++
  ) {
    const dayIdx = Math.round((ms - Math.floor(minMs / MS_PER_DAY) * MS_PER_DAY) / MS_PER_DAY);
    const isMajor = ((dayIdx % dayStep) + dayStep) % dayStep === 0;
    if (!isMajor && pxPerDay < 10) continue;
    ticks.push({
      px: coordToPx(ms),
      label: isMajor ? formatIsoDatePretty(ms, "day") : "",
      major: isMajor,
    });
  }
  return ticks;
}

export interface PrepareChronicleOptions<TNode extends ChronicleNode = ChronicleNode> {
  nodes: TNode[];
  dateField?: string;
  labelField?: string;
  eraField?: string;
  summaryField?: string;
  scale: ChronicleScale;
  readField?: (node: TNode, field: string) => unknown;
}

/**
 * Stage 1 (cached across zoom/scroll/resize): parses dates/fantasy eras, resolves multi-era offsets,
 * sorts chronologically, and precomputes zoom=1 base offsets. Never runs markdown regexes on bodies.
 */
export function prepareChronicleData<TNode extends ChronicleNode = ChronicleNode>(
  opts: PrepareChronicleOptions<TNode>,
): PreparedChronicleData<TNode> {
  const { nodes, dateField, labelField, eraField, summaryField, scale, readField } = opts;

  const getVal = (n: TNode, field: string): unknown => {
    if (!field) return undefined;
    if (readField) return readField(n, field);
    if (field === "updated_at") return n.updated_at;
    if (field === "title") return n.title;
    return n.props?.[field];
  };

  const parsedRows = nodes.map((node, originalIndex) => {
    const rawAxis = dateField ? getVal(node, dateField) : undefined;
    const rawAxisStr =
      rawAxis !== undefined && rawAxis !== null && rawAxis !== "" ? String(rawAxis).trim() : "";
    const parsed = rawAxis !== undefined ? parseChronicleAxisValue(rawAxis) : null;
    const rawLbl = labelField ? getVal(node, labelField) : undefined;
    const explicitLabel =
      rawLbl !== undefined && rawLbl !== null && rawLbl !== "" ? String(rawLbl).trim() : "";
    const rawEra = eraField ? getVal(node, eraField) : undefined;
    const explicitEra =
      rawEra !== undefined && rawEra !== null && rawEra !== "" ? String(rawEra).trim() : "";
    return { node, parsed, rawAxisStr, explicitLabel, explicitEra, originalIndex };
  });

  const counts: Record<ChronicleAxisKind, number> = {
    date: 0,
    year: 0,
    fantasy_era: 0,
    number: 0,
    ordinal: 0,
  };
  let axisPrefix = "";
  for (const r of parsedRows) {
    if (r.parsed) {
      counts[r.parsed.kind]++;
      if (r.parsed.prefix && !axisPrefix) axisPrefix = r.parsed.prefix;
    }
  }

  let axisKind: ChronicleAxisKind = "ordinal";
  const maxKindCount = Math.max(counts.date, counts.year, counts.fantasy_era, counts.number);
  if (maxKindCount > 0) {
    if (counts.fantasy_era === maxKindCount) axisKind = "fantasy_era";
    else if (counts.date === maxKindCount) axisKind = "date";
    else if (counts.year === maxKindCount) axisKind = "year";
    else axisKind = "number";
  }

  const eraMetaMap = new Map<number, PreparedEraMeta>();
  if (axisKind === "fantasy_era") {
    for (const r of parsedRows) {
      if (r.parsed && r.parsed.kind === "fantasy_era" && r.parsed.eraRank !== undefined) {
        const rank = r.parsed.eraRank;
        const cur = eraMetaMap.get(rank);
        if (!cur) {
          eraMetaMap.set(rank, {
            rank,
            min: r.parsed.value,
            max: r.parsed.value,
            label: r.parsed.eraLabel || `Era ${rank}`,
            offset: 0,
          });
        } else {
          if (r.parsed.value < cur.min) cur.min = r.parsed.value;
          if (r.parsed.value > cur.max) cur.max = r.parsed.value;
        }
      }
    }
    const ranks = [...eraMetaMap.keys()].sort((a, b) => a - b);
    let cursor = 0;
    for (const rk of ranks) {
      const m = eraMetaMap.get(rk)!;
      const span = Math.max(10, m.max - m.min);
      m.offset = cursor - m.min;
      cursor += span + Math.max(15, Math.round(span * 0.25));
    }
  }

  const scheduled: Array<{
    node: TNode;
    coord: number;
    dateLabel: string;
    rawAxisStr: string;
    era: string;
    originalIndex: number;
    hasAxisValue: boolean;
  }> = [];
  const unscheduled: TNode[] = [];

  for (const r of parsedRows) {
    if (axisKind === "ordinal" || !dateField) {
      scheduled.push({
        node: r.node,
        coord: r.originalIndex,
        dateLabel: r.explicitLabel || r.rawAxisStr || `#${r.originalIndex + 1}`,
        rawAxisStr: r.rawAxisStr,
        era: r.explicitEra,
        originalIndex: r.originalIndex,
        hasAxisValue: Boolean(r.rawAxisStr || r.explicitLabel),
      });
      continue;
    }
    if (!r.parsed) {
      if (r.rawAxisStr && scale === "even") {
        scheduled.push({
          node: r.node,
          coord: r.originalIndex,
          dateLabel: r.explicitLabel || r.rawAxisStr,
          rawAxisStr: r.rawAxisStr,
          era: r.explicitEra,
          originalIndex: r.originalIndex,
          hasAxisValue: true,
        });
        continue;
      }
      unscheduled.push(r.node);
      continue;
    }

    let coord = r.parsed.value;
    let parsedEra = "";
    if (axisKind === "fantasy_era") {
      if (r.parsed.kind === "fantasy_era" && r.parsed.eraRank !== undefined) {
        const m = eraMetaMap.get(r.parsed.eraRank);
        if (m) {
          coord = r.parsed.value + m.offset;
          parsedEra = m.label;
        }
      }
    } else if (axisKind === "date" && r.parsed.kind !== "date") {
      const y = Math.round(r.parsed.value);
      const d = new Date(Date.UTC(y, 0, 1));
      if (y >= 0 && y < 100) d.setUTCFullYear(y);
      coord = d.getTime();
    } else if (axisKind === "year" && r.parsed.kind === "date") {
      coord = new Date(r.parsed.value).getUTCFullYear();
    }

    scheduled.push({
      node: r.node,
      coord,
      dateLabel: r.explicitLabel || r.parsed.displayLabel || r.rawAxisStr,
      rawAxisStr: r.rawAxisStr,
      era: r.explicitEra || parsedEra,
      originalIndex: r.originalIndex,
      hasAxisValue: true,
    });
  }

  const effectiveScale: ChronicleScale =
    scheduled.length === 0 || axisKind === "ordinal" ? "even" : scale;
  if (scheduled.length === 0 && unscheduled.length > 0) {
    unscheduled.forEach((node, idx) => {
      scheduled.push({
        node,
        coord: idx,
        dateLabel: `#${idx + 1}`,
        rawAxisStr: "",
        era: eraField ? String(getVal(node, eraField) ?? "").trim() : "",
        originalIndex: idx,
        hasAxisValue: false,
      });
    });
    unscheduled.length = 0;
  }

  scheduled.sort((a, b) =>
    a.coord !== b.coord ? a.coord - b.coord : a.originalIndex - b.originalIndex,
  );

  let minCoord = 0;
  let maxCoord = Math.max(1, scheduled.length - 1);
  let basePxPerUnitH = 190;
  let basePxPerUnitV = 148;

  if (effectiveScale === "proportional" && scheduled.length >= 2) {
    minCoord = scheduled[0].coord;
    maxCoord = scheduled[scheduled.length - 1].coord;
    const rawSpan = maxCoord - minCoord;
    if (rawSpan > 0) {
      const targetH = Math.max(520, Math.min(2400, scheduled.length * 175));
      const targetV = Math.max(420, Math.min(1900, scheduled.length * 135));
      basePxPerUnitH = targetH / rawSpan;
      basePxPerUnitV = targetV / rawSpan;
    } else {
      basePxPerUnitH = 1;
      basePxPerUnitV = 1;
    }
  } else if (effectiveScale === "proportional" && scheduled.length === 1) {
    minCoord = scheduled[0].coord;
    maxCoord = scheduled[0].coord;
    basePxPerUnitH = 1;
    basePxPerUnitV = 1;
  }

  const entries: PreparedChronicleEntry<TNode>[] = scheduled.map((s, index) => {
    const coord = effectiveScale === "even" ? index : s.coord;
    const delta = effectiveScale === "even" ? index : s.coord - minCoord;
    return {
      node: s.node,
      coord,
      baseOffsetH: delta * basePxPerUnitH,
      baseOffsetV: delta * basePxPerUnitV,
      dateLabel: s.dateLabel,
      rawAxisStr: s.rawAxisStr,
      era: s.era,
      index,
      hasAxisValue: s.hasAxisValue,
    };
  });

  const eraMetas = [...eraMetaMap.values()].sort((a, b) => a.rank - b.rank);

  return {
    axisKind,
    axisPrefix,
    effectiveScale,
    entries,
    unscheduled,
    minCoord,
    maxCoord,
    basePxPerUnitH,
    basePxPerUnitV,
    eraMetas,
    summaryField,
  };
}

export interface ViewportLayoutOptions {
  orientation: ChronicleOrientation;
  zoom: number;
  viewportSpan: number;
  /** Optional visible scroll window for O(visible) tick generation. */
  winMinPx?: number;
  winMaxPx?: number;
  /** Set true to eagerly populate item.excerpt (default false for fast zooming). */
  eagerExcerpts?: boolean;
  /** Optional platform tuning overrides (defaults to DEFAULT_CHRONICLE_TUNING). */
  tuning?: ChronicleViewportTuning;
  /** Optional embed-marker stripper used when eagerExcerpts is true. */
  stripBody?: (md: string) => string;
}

/**
 * Stage 2 (ultra-fast pure arithmetic per zoom/orientation): computes pixel coordinates, clusters,
 * era bands, and windowed ticks from PreparedChronicleData without re-parsing dates or markdown.
 */
export function layoutChronicleViewport<TNode extends ChronicleNode = ChronicleNode>(
  data: PreparedChronicleData<TNode>,
  opts: ViewportLayoutOptions,
): ChronicleLayout<TNode> {
  const { orientation, zoom, viewportSpan, winMinPx, winMaxPx, eagerExcerpts, stripBody } = opts;
  const tuning = opts.tuning ?? DEFAULT_CHRONICLE_TUNING;
  const isH = orientation === "horizontal";
  const clampedZoom = Math.max(tuning.minZoom, Math.min(tuning.maxZoom, zoom));
  const startPad = Math.max(tuning.minStartPad, Math.round(viewportSpan * tuning.startPadRatio));
  const endPad = startPad;
  const pxPerUnit = (isH ? data.basePxPerUnitH : data.basePxPerUnitV) * clampedZoom;

  const coordToPx = (coord: number): number =>
    data.effectiveScale === "even"
      ? startPad + coord * pxPerUnit
      : startPad + (coord - data.minCoord) * pxPerUnit;

  const pxToCoord = (px: number): number =>
    data.effectiveScale === "even"
      ? (px - startPad) / Math.max(pxPerUnit, 1e-9)
      : data.minCoord + (px - startPad) / Math.max(pxPerUnit, 1e-9);

  const items: ChronicleItem<TNode>[] = data.entries.map((e) => ({
    node: e.node,
    coord: e.coord,
    dateLabel: e.dateLabel,
    rawAxisStr: e.rawAxisStr,
    era: e.era,
    excerpt: eagerExcerpts
      ? extractChronicleExcerpt(e.node, data.summaryField, 190, stripBody)
      : "",
    px: startPad + (isH ? e.baseOffsetH : e.baseOffsetV) * clampedZoom,
    index: e.index,
    hasAxisValue: e.hasAxisValue,
  }));

  const minGapPx = isH ? tuning.minGapH : tuning.minGapV;
  const clusters: ChronicleCluster<TNode>[] = [];
  for (const item of items) {
    const prev = clusters[clusters.length - 1];
    const prevLast = prev ? prev.items[prev.items.length - 1] : null;
    if (prev && prevLast && Math.abs(item.px - prevLast.px) < minGapPx) {
      prev.items.push(item);
    } else {
      clusters.push({
        id: `c_${item.node.id}`,
        items: [item],
        px: item.px,
        side: clusters.length % 2 === 0 ? "a" : "b",
        label: item.dateLabel,
        era: item.era,
      });
    }
  }

  for (const c of clusters) {
    if (c.items.length > 1) {
      let sum = 0;
      for (const it of c.items) sum += it.px;
      c.px = sum / c.items.length;
      const firstLbl = c.items[0].dateLabel;
      const lastLbl = c.items[c.items.length - 1].dateLabel;
      c.label = firstLbl === lastLbl ? firstLbl : `${firstLbl} – ${lastLbl}`;
      c.era = c.items.find((it) => it.era)?.era || "";
    }
  }

  let ticks: ChronicleTick[] = [];
  const contentSpanPx = items.length >= 2 ? items[items.length - 1].px - items[0].px : 0;

  if (
    data.effectiveScale === "proportional" &&
    contentSpanPx > 10 &&
    data.maxCoord > data.minCoord
  ) {
    const minMajorPx = isH ? tuning.minMajorH : tuning.minMajorV;
    if (data.axisKind === "date") {
      ticks = generateDateTicks(
        data.minCoord,
        data.maxCoord,
        coordToPx,
        pxToCoord,
        minMajorPx,
        tuning.maxTicks,
        winMinPx,
        winMaxPx,
      );
    } else if (data.axisKind === "fantasy_era" && data.eraMetas.length > 0) {
      for (const m of data.eraMetas) {
        const eraStartPx = coordToPx(m.min + m.offset);
        const eraEndPx = coordToPx(m.max + m.offset);
        if (winMinPx !== undefined && eraEndPx < winMinPx) continue;
        if (winMaxPx !== undefined && eraStartPx > winMaxPx) continue;
        const eraPxSpan = eraEndPx - eraStartPx;
        if (eraPxSpan < 20) {
          ticks.push({ px: eraStartPx, label: `${m.label} ${Math.round(m.min)}`, major: true });
          continue;
        }
        const majorStep = niceStep(minMajorPx / Math.max(pxPerUnit, 1e-9));
        const minorStep = majorStep / 2;
        const visMinV =
          winMinPx !== undefined ? Math.max(m.min, pxToCoord(winMinPx) - m.offset) : m.min;
        const visMaxV =
          winMaxPx !== undefined ? Math.min(m.max, pxToCoord(winMaxPx) - m.offset) : m.max;
        const startVal = Math.floor(visMinV / minorStep) * minorStep;
        let guard = 0;
        for (
          let v = startVal;
          v <= visMaxV + majorStep * 0.5 && guard < tuning.maxEraTicks;
          v += minorStep, guard++
        ) {
          const isMaj = Math.abs(v / majorStep - Math.round(v / majorStep)) < 1e-6;
          ticks.push({
            px: coordToPx(v + m.offset),
            label: isMaj ? `${m.label} ${Math.round(v)}` : "",
            major: isMaj,
          });
        }
      }
    } else {
      const majorStep = niceStep(minMajorPx / Math.max(pxPerUnit, 1e-9));
      const minorStep = majorStep / 2;
      const visMinC =
        winMinPx !== undefined ? Math.max(data.minCoord, pxToCoord(winMinPx)) : data.minCoord;
      const visMaxC =
        winMaxPx !== undefined ? Math.min(data.maxCoord, pxToCoord(winMaxPx)) : data.maxCoord;
      const first = Math.floor(visMinC / minorStep) * minorStep;
      let guard = 0;
      for (
        let v = first;
        v <= visMaxC + majorStep * 0.5 && guard < tuning.maxTicks;
        v += minorStep, guard++
      ) {
        const isMaj = Math.abs(v / majorStep - Math.round(v / majorStep)) < 1e-6;
        ticks.push({
          px: coordToPx(v),
          label: isMaj ? formatNumericTick(v, data.axisKind, data.axisPrefix) : "",
          major: isMaj,
        });
      }
    }
  } else if (data.effectiveScale === "even" && items.length > 0) {
    for (const it of items) {
      if (winMinPx !== undefined && it.px < winMinPx) continue;
      if (winMaxPx !== undefined && it.px > winMaxPx) break;
      ticks.push({ px: it.px, label: "", major: false });
    }
  }

  const eraBands: ChronicleEraBand[] = [];
  const seenEras = new Map<string, number>();
  for (const it of items) {
    if (!it.era) continue;
    let colorIdx = seenEras.get(it.era);
    if (colorIdx === undefined) {
      colorIdx = seenEras.size;
      seenEras.set(it.era, colorIdx);
    }
    const prev = eraBands[eraBands.length - 1];
    if (prev && prev.label === it.era) {
      prev.endPx = Math.max(prev.endPx, it.px + 48);
    } else {
      eraBands.push({
        label: it.era,
        startPx: Math.max(24, it.px - 48),
        endPx: it.px + 48,
        colorIndex: colorIdx,
      });
    }
  }
  for (let i = 1; i < eraBands.length; i++) {
    if (eraBands[i].startPx < eraBands[i - 1].endPx + 8) {
      const mid = (eraBands[i - 1].endPx + eraBands[i].startPx) / 2;
      eraBands[i - 1].endPx = mid - 4;
      eraBands[i].startPx = mid + 4;
    }
  }

  const lastPx = items.length > 0 ? items[items.length - 1].px : startPad;
  const trackLength = Math.max(viewportSpan + 120, Math.ceil(lastPx + endPad));

  return {
    axisKind: data.axisKind,
    axisPrefix: data.axisPrefix,
    items,
    clusters,
    ticks,
    eraBands,
    trackLength,
    startPad,
    pxPerUnit,
    minCoord: data.minCoord,
    maxCoord: data.maxCoord,
    unscheduled: data.unscheduled,
  };
}

/** Binary search for the cluster closest to targetPx (O(log N) for smooth 120Hz scrolling). */
export function findNearestCluster<TNode extends ChronicleNode = ChronicleNode>(
  clusters: ChronicleCluster<TNode>[],
  targetPx: number,
): ChronicleCluster<TNode> | null {
  const n = clusters.length;
  if (n === 0) return null;
  if (n === 1) return clusters[0];
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (clusters[mid].px < targetPx) lo = mid + 1;
    else hi = mid;
  }
  if (
    lo > 0 &&
    Math.abs(clusters[lo - 1].px - targetPx) <= Math.abs(clusters[lo].px - targetPx)
  ) {
    return clusters[lo - 1];
  }
  return clusters[lo];
}

export interface ChronicleLayoutOptions<TNode extends ChronicleNode = ChronicleNode>
  extends PrepareChronicleOptions<TNode> {
  orientation: ChronicleOrientation;
  zoom: number;
  viewportSpan: number;
  tuning?: ChronicleViewportTuning;
  stripBody?: (md: string) => string;
}

/** Convenience wrapper combining Stage 1 + Stage 2 (used by unit tests & simple callers). */
export function computeChronicleLayout<TNode extends ChronicleNode = ChronicleNode>(
  opts: ChronicleLayoutOptions<TNode>,
): ChronicleLayout<TNode> {
  const prepared = prepareChronicleData(opts);
  return layoutChronicleViewport(prepared, {
    orientation: opts.orientation,
    zoom: opts.zoom,
    viewportSpan: opts.viewportSpan,
    eagerExcerpts: true,
    tuning: opts.tuning,
    stripBody: opts.stripBody,
  });
}
