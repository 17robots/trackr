import type { ChronicleOrientation, ChronicleScale, TrackrNode } from "./api/types";
import { stripAllEmbedMarkers } from "./docEmbeds";

export type ChronicleAxisKind = "date" | "year" | "fantasy_era" | "number" | "ordinal";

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

export interface ChronicleItem {
  node: TrackrNode;
  /** Normalized numeric coordinate along the axis (post multi-era offset). */
  coord: number;
  /** Display text shown on the date/axis pill. */
  dateLabel: string;
  /** Era label (from explicit eraField or parsed fantasy era). */
  era: string;
  /** Plain-text documentary blurb (from summaryField or cleaned body_md). */
  excerpt: string;
  /** Pixel position along the spine at current zoom (before viewport padding). */
  px: number;
  /** Sort order index (0..N-1). */
  index: number;
  /** Whether this item had a parseable axis value (vs unscheduled/fallback). */
  hasAxisValue: boolean;
}

export interface ChronicleCluster {
  id: string;
  items: ChronicleItem[];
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

export interface ChronicleLayout {
  axisKind: ChronicleAxisKind;
  axisPrefix: string;
  items: ChronicleItem[];
  clusters: ChronicleCluster[];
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
  /** Number of items lacking an axis value (if any, placed in unscheduled tray or appended). */
  unscheduled: TrackrNode[];
}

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
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const MS_PER_DAY = 86_400_000;

export function formatIsoDatePretty(ms: number, precision: "day" | "month" | "year" = "day"): string {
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
 * Parse a date, historical year (BCE/CE), fantasy multi-era string ("4E 201", "Third Age 3019",
 * "Age 2, Year 14", "Act 2 · Scene 4"), prefixed number ("Session 12", "Day 4"), or raw number.
 * Returns null if the string cannot be parsed numerically.
 */
export function parseChronicleAxisValue(raw: unknown): ParsedChroniclePoint | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    return {
      kind: "number",
      value: raw,
      displayLabel: String(raw),
    };
  }
  if (typeof raw === "boolean") return null;

  const s = String(raw).trim();
  if (!s) return null;

  // 1. ISO date: YYYY-MM-DD (with optional time) or YYYY-MM
  const isoDay = s.match(/^(-?\d{1,6})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (isoDay) {
    const y = Number(isoDay[1]);
    const mo = Number(isoDay[2]);
    const da = Number(isoDay[3]);
    if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
      const ms = Date.UTC(y, mo - 1, da);
      // Date.UTC maps 0..99 to 1900..1999; restore exact year if < 100
      const d = new Date(ms);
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
    return {
      kind: "date",
      value: ms,
      displayLabel: formatIsoDatePretty(ms, "day"),
    };
  }

  // 3. Historical BCE / BC / CE / AD year: "44 BC", "500 BCE", "1066 AD", "1492 CE"
  const bceMatch = s.match(/^(\d+(?:\.\d+)?)\s*(BCE|BC|B\.C\.E\.|B\.C\.|CE|AD|C\.E\.|A\.D\.)$/i);
  if (bceMatch) {
    const num = Number(bceMatch[1]);
    const suffix = bceMatch[2].toUpperCase().replace(/\./g, "");
    const signed = suffix.startsWith("B") ? -num : num;
    return {
      kind: "year",
      value: signed,
      displayLabel: s,
    };
  }
  const adPrefix = s.match(/^(AD|CE|A\.D\.|C\.E\.)\s*(\d+(?:\.\d+)?)$/i);
  if (adPrefix) {
    return {
      kind: "year",
      value: Number(adPrefix[2]),
      displayLabel: s,
    };
  }

  // 4. Compact fantasy era: "1E 450", "4E 201", "3A 3019", "2E-120", "4E.201"
  const compactEra = s.match(/^(\d{1,2})([EAea])[\s\-.,:]+(-?\d+(?:\.\d+)?)$/);
  if (compactEra) {
    const eraRank = Number(compactEra[1]);
    const eraTag = `${eraRank}${compactEra[2].toUpperCase()}`;
    return {
      kind: "fantasy_era",
      eraRank,
      eraLabel: eraTag,
      value: Number(compactEra[3]),
      displayLabel: s,
    };
  }

  // 5. Named/numbered fantasy era: "Third Age 3019", "Age 2, Year 14", "Era 3: 102", "Act 2 · Scene 4"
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

  // 6. Plain signed number: "-500", "1969", "42.5"
  if (/^-?\d+(?:\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (Number.isFinite(num)) {
      return {
        kind: "number",
        value: num,
        displayLabel: s,
      };
    }
  }

  // 7. Natural English date: "Jul 20, 1969", "October 4, 1957"
  if (/^[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{3,4}$/.test(s)) {
    const ms = Date.parse(s + " UTC");
    if (Number.isFinite(ms)) {
      return {
        kind: "date",
        value: ms,
        displayLabel: formatIsoDatePretty(ms, "day"),
      };
    }
  }

  // 8. Prefixed number: "Year 1240", "Session 14", "Day 7", "Chapter 3", "Stardate 41153.7"
  const prefixed = s.match(/^([A-Za-z][A-Za-z\s#.-]{0,18}?)\s*[:#\-]?\s*(-?\d+(?:\.\d+)?)$/);
  if (prefixed) {
    const prefix = prefixed[1].trim();
    const num = Number(prefixed[2]);
    if (Number.isFinite(num)) {
      return {
        kind: "number",
        value: num,
        prefix,
        displayLabel: s,
      };
    }
  }

  return null;
}

/** Extract a clean 2–3 line documentary excerpt from an explicit summary property or markdown body. */
export function extractChronicleExcerpt(
  node: TrackrNode,
  summaryField?: string,
  maxChars = 190,
): string {
  if (summaryField) {
    const raw = node.props?.[summaryField];
    if (raw !== undefined && raw !== null && raw !== "") {
      const txt = String(raw).trim();
      if (txt) return txt.length > maxChars ? txt.slice(0, maxChars - 1).trimEnd() + "…" : txt;
    }
  }
  const rawBody = stripAllEmbedMarkers(node.body_md || "");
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
    // Skip leading heading that merely repeats the page title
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

function generateDateTicks(
  minMs: number,
  maxMs: number,
  coordToPx: (c: number) => number,
  minMajorPx: number,
): ChronicleTick[] {
  const ticks: ChronicleTick[] = [];
  const pxPerMs = (coordToPx(maxMs) - coordToPx(minMs)) / Math.max(1, maxMs - minMs);
  const pxPerDay = pxPerMs * MS_PER_DAY;
  const pxPerYear = pxPerDay * 365.25;

  const startD = new Date(minMs);
  const endD = new Date(maxMs);

  // Choose unit based on pixels per unit
  if (pxPerYear < minMajorPx * 0.9) {
    // Multi-year / decade / century ticks
    const yearsPerTick = niceStep(minMajorPx / Math.max(pxPerYear, 1e-9));
    const minorYears = yearsPerTick >= 10 ? yearsPerTick / 5 : Math.max(1, yearsPerTick / 2);
    const firstYear = Math.floor(startD.getUTCFullYear() / minorYears) * minorYears;
    const lastYear = endD.getUTCFullYear() + yearsPerTick;
    let guard = 0;
    for (let y = firstYear; y <= lastYear && guard < 600; y += minorYears, guard++) {
      const d = new Date(Date.UTC(Math.round(y), 0, 1));
      if (y >= 0 && y < 100) d.setUTCFullYear(Math.round(y));
      const ms = d.getTime();
      if (ms < minMs - yearsPerTick * 365 * MS_PER_DAY || ms > maxMs + yearsPerTick * 365 * MS_PER_DAY) continue;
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
    // Year major, quarter/month minor
    const stepMonths = pxPerDay * 90 >= minMajorPx * 0.6 ? 3 : 6;
    const firstYear = startD.getUTCFullYear();
    const lastYear = endD.getUTCFullYear() + 1;
    let guard = 0;
    for (let y = firstYear; y <= lastYear && guard < 500; y++) {
      for (let m = 0; m < 12; m += stepMonths) {
        guard++;
        const d = new Date(Date.UTC(y, m, 1));
        if (y >= 0 && y < 100) d.setUTCFullYear(y);
        const ms = d.getTime();
        if (ms < minMs - 90 * MS_PER_DAY || ms > maxMs + 90 * MS_PER_DAY) continue;
        const isMajor = m === 0;
        ticks.push({
          px: coordToPx(ms),
          label: isMajor ? String(y) : "",
          major: isMajor,
        });
      }
    }
    return ticks;
  }

  if (pxPerDay * 7 < minMajorPx * 0.9) {
    // Month major, week-ish minor
    let y = startD.getUTCFullYear();
    let m = startD.getUTCMonth();
    let guard = 0;
    while (guard < 500) {
      guard++;
      const d = new Date(Date.UTC(y, m, 1));
      if (y >= 0 && y < 100) d.setUTCFullYear(y);
      const ms = d.getTime();
      if (ms > maxMs + 32 * MS_PER_DAY) break;
      if (ms >= minMs - 32 * MS_PER_DAY) {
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

  // Day-level ticks
  const dayStep = Math.max(1, Math.round(niceStep(minMajorPx / Math.max(pxPerDay, 1e-6))));
  const startDayMs = Math.floor(minMs / MS_PER_DAY) * MS_PER_DAY;
  let guard = 0;
  for (let ms = startDayMs; ms <= maxMs + dayStep * MS_PER_DAY && guard < 600; ms += MS_PER_DAY, guard++) {
    const dayIdx = Math.round((ms - startDayMs) / MS_PER_DAY);
    const isMajor = dayIdx % dayStep === 0;
    if (!isMajor && pxPerDay < 10) continue;
    ticks.push({
      px: coordToPx(ms),
      label: isMajor ? formatIsoDatePretty(ms, "day") : "",
      major: isMajor,
    });
  }
  return ticks;
}

export interface ChronicleLayoutOptions {
  nodes: TrackrNode[];
  dateField?: string;
  labelField?: string;
  eraField?: string;
  summaryField?: string;
  scale: ChronicleScale;
  orientation: ChronicleOrientation;
  zoom: number;
  viewportSpan: number;
  /** Optional custom value accessor (handles computed/formula fields & built-in fields). */
  readField?: (node: TrackrNode, field: string) => unknown;
}

export function computeChronicleLayout(opts: ChronicleLayoutOptions): ChronicleLayout {
  const {
    nodes,
    dateField,
    labelField,
    eraField,
    summaryField,
    scale,
    orientation,
    zoom,
    viewportSpan,
    readField,
  } = opts;

  const isH = orientation === "horizontal";
  const clampedZoom = Math.max(0.15, Math.min(25, zoom));
  const startPad = Math.max(200, Math.round(viewportSpan * 0.5));
  const endPad = startPad;

  const getVal = (n: TrackrNode, field: string): unknown => {
    if (!field) return undefined;
    if (readField) return readField(n, field);
    if (field === "updated_at") return n.updated_at;
    if (field === "title") return n.title;
    return n.props?.[field];
  };

  const parsedRows: {
    node: TrackrNode;
    parsed: ParsedChroniclePoint | null;
    rawAxisStr: string;
    explicitLabel: string;
    explicitEra: string;
    originalIndex: number;
  }[] = nodes.map((node, originalIndex) => {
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

  // Determine dominant axis kind among parseable rows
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

  // Handle multi-era fantasy offsets so "2E 40" lands cleanly after "1E 500"
  const eraMeta = new Map<number, { min: number; max: number; label: string; offset: number }>();
  if (axisKind === "fantasy_era") {
    for (const r of parsedRows) {
      if (r.parsed && r.parsed.kind === "fantasy_era" && r.parsed.eraRank !== undefined) {
        const rank = r.parsed.eraRank;
        const cur = eraMeta.get(rank);
        if (!cur) {
          eraMeta.set(rank, {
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
    const ranks = [...eraMeta.keys()].sort((a, b) => a - b);
    let cursor = 0;
    for (let i = 0; i < ranks.length; i++) {
      const m = eraMeta.get(ranks[i])!;
      const span = Math.max(10, m.max - m.min);
      m.offset = cursor - m.min;
      const gap = Math.max(15, Math.round(span * 0.25));
      cursor += span + gap;
    }
  }

  const scheduled: {
    node: TrackrNode;
    coord: number;
    dateLabel: string;
    era: string;
    excerpt: string;
    originalIndex: number;
    hasAxisValue: boolean;
  }[] = [];
  const unscheduled: TrackrNode[] = [];

  for (const r of parsedRows) {
    const excerpt = extractChronicleExcerpt(r.node, summaryField);
    if (axisKind === "ordinal" || !dateField) {
      scheduled.push({
        node: r.node,
        coord: r.originalIndex,
        dateLabel: r.explicitLabel || r.rawAxisStr || `#${r.originalIndex + 1}`,
        era: r.explicitEra,
        excerpt,
        originalIndex: r.originalIndex,
        hasAxisValue: Boolean(r.rawAxisStr || r.explicitLabel),
      });
      continue;
    }

    if (!r.parsed) {
      // Unparseable / empty axis value: if we're in even mode and it has a text label, keep it in order;
      // otherwise put in unscheduled tray so it doesn't distort the proportional scale.
      if (scale === "even" || r.rawAxisStr) {
        if (r.rawAxisStr && scale === "even") {
          scheduled.push({
            node: r.node,
            coord: r.originalIndex,
            dateLabel: r.explicitLabel || r.rawAxisStr,
            era: r.explicitEra,
            excerpt,
            originalIndex: r.originalIndex,
            hasAxisValue: true,
          });
          continue;
        }
      }
      unscheduled.push(r.node);
      continue;
    }

    let coord = r.parsed.value;
    let parsedEra = "";
    if (axisKind === "fantasy_era") {
      if (r.parsed.kind === "fantasy_era" && r.parsed.eraRank !== undefined) {
        const m = eraMeta.get(r.parsed.eraRank);
        if (m) {
          coord = r.parsed.value + m.offset;
          parsedEra = m.label;
        }
      }
    } else if (axisKind === "date" && r.parsed.kind !== "date") {
      // Allow plain year numbers mixed into a date collection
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
      era: r.explicitEra || parsedEra,
      excerpt,
      originalIndex: r.originalIndex,
      hasAxisValue: true,
    });
  }

  // If proportional axis had zero scheduled items (e.g., none have dates yet), fall back to all nodes evenly
  const effectiveScale: ChronicleScale =
    scheduled.length === 0 || axisKind === "ordinal" ? "even" : scale;
  if (scheduled.length === 0 && unscheduled.length > 0) {
    unscheduled.forEach((node, idx) => {
      scheduled.push({
        node,
        coord: idx,
        dateLabel: `#${idx + 1}`,
        era: eraField ? String(getVal(node, eraField) ?? "").trim() : "",
        excerpt: extractChronicleExcerpt(node, summaryField),
        originalIndex: idx,
        hasAxisValue: false,
      });
    });
    unscheduled.length = 0;
  }

  // Sort chronologically (stable tie-breaker by originalIndex)
  scheduled.sort((a, b) => (a.coord !== b.coord ? a.coord - b.coord : a.originalIndex - b.originalIndex));

  // Compute coordinate span and base pixel density so zoom=1.0 frames nicely at any scale
  const baseStep = isH ? 190 : 148;
  let minCoord = 0;
  let maxCoord = Math.max(1, scheduled.length - 1);
  let pxPerUnit = baseStep * clampedZoom;

  if (effectiveScale === "proportional" && scheduled.length >= 2) {
    minCoord = scheduled[0].coord;
    maxCoord = scheduled[scheduled.length - 1].coord;
    const rawSpan = maxCoord - minCoord;
    if (rawSpan > 0) {
      // At zoom = 1.0, target an intuitive documentary spread proportional to item count (clamped cleanly)
      const targetBaseTrack = Math.max(
        isH ? 520 : 420,
        Math.min(isH ? 2400 : 1900, scheduled.length * (isH ? 175 : 135)),
      );
      pxPerUnit = (targetBaseTrack / rawSpan) * clampedZoom;
    } else {
      // All events share the exact same date/coord — center them at one point so they form one clean stack!
      pxPerUnit = 1;
    }
  } else if (effectiveScale === "proportional" && scheduled.length === 1) {
    minCoord = scheduled[0].coord;
    maxCoord = scheduled[0].coord;
    pxPerUnit = 1;
  }

  const coordToPx = (coord: number): number => {
    if (effectiveScale === "even") {
      return startPad + coord * pxPerUnit;
    }
    return startPad + (coord - minCoord) * pxPerUnit;
  };

  const items: ChronicleItem[] = scheduled.map((s, index) => {
    const px = effectiveScale === "even" ? startPad + index * pxPerUnit : coordToPx(s.coord);
    return {
      node: s.node,
      coord: effectiveScale === "even" ? index : s.coord,
      dateLabel: s.dateLabel,
      era: s.era,
      excerpt: s.excerpt,
      px,
      index,
      hasAxisValue: s.hasAxisValue,
    };
  });

  // Build automatic minimized stacks when items collide within minGapPx
  const minGapPx = isH ? 96 : 74;
  const clusters: ChronicleCluster[] = [];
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

  // Finalize cluster centroids and range labels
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

  // Generate graduated axis ticks
  let ticks: ChronicleTick[] = [];
  const contentSpanPx =
    items.length >= 2 ? items[items.length - 1].px - items[0].px : 0;

  if (effectiveScale === "proportional" && contentSpanPx > 10 && maxCoord > minCoord) {
    const minMajorPx = isH ? 90 : 72;
    if (axisKind === "date") {
      ticks = generateDateTicks(minCoord, maxCoord, coordToPx, minMajorPx);
    } else if (axisKind === "fantasy_era" && eraMeta.size > 0) {
      const ranks = [...eraMeta.keys()].sort((a, b) => a - b);
      for (const rank of ranks) {
        const m = eraMeta.get(rank)!;
        const eraStartCoord = m.min + m.offset;
        const eraEndCoord = m.max + m.offset;
        const eraPxSpan = (eraEndCoord - eraStartCoord) * pxPerUnit;
        if (eraPxSpan < 20) {
          ticks.push({
            px: coordToPx(eraStartCoord),
            label: `${m.label} ${Math.round(m.min)}`,
            major: true,
          });
          continue;
        }
        const majorStep = niceStep(minMajorPx / Math.max(pxPerUnit, 1e-9));
        const minorStep = majorStep / 2;
        const startVal = Math.floor(m.min / minorStep) * minorStep;
        let guard = 0;
        for (let v = startVal; v <= m.max + majorStep * 0.5 && guard < 200; v += minorStep, guard++) {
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
      const first = Math.floor(minCoord / minorStep) * minorStep;
      const last = maxCoord + majorStep * 0.5;
      let guard = 0;
      for (let v = first; v <= last && guard < 500; v += minorStep, guard++) {
        const isMaj = Math.abs(v / majorStep - Math.round(v / majorStep)) < 1e-6;
        ticks.push({
          px: coordToPx(v),
          label: isMaj ? formatNumericTick(v, axisKind, axisPrefix) : "",
          major: isMaj,
        });
      }
    }
  } else if (effectiveScale === "even" && items.length > 0) {
    ticks = items.map((it) => ({
      px: it.px,
      label: "",
      major: false,
    }));
  }

  // Compute contiguous Era bands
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
  // Prevent adjacent era bands from overlapping visually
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
    axisKind,
    axisPrefix,
    items,
    clusters,
    ticks,
    eraBands,
    trackLength,
    startPad,
    pxPerUnit,
    minCoord,
    maxCoord,
    unscheduled,
  };
}
