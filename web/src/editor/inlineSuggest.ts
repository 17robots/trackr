import { isTemplateNode, isTrashedNode, parseMultiValue, type TrackrNode } from "../api";
import { addDays, isoDate, nextMondayIso } from "../dates";
import { pageIcon } from "../pageView";

export type InlineTokenKind = "tag" | "at" | "priority";

export interface InlineTokenTrigger {
  kind: InlineTokenKind;
  /** Absolute document offset of the `#`, `@`, or `!` trigger character. */
  startIdx: number;
  /** Absolute document offset of the caret. */
  cursorIdx: number;
  /** Characters typed after the trigger symbol. */
  query: string;
}

export interface InlineTokenSuggestion {
  id: string;
  kind: InlineTokenKind;
  icon: string;
  label: string;
  meta: string;
  /** Exact text to replace `[startIdx, cursorIdx]` with. */
  insertText: string;
}

const INLINE_TAG_RE = /(?:^|[\s(])#([a-zA-Z0-9][a-zA-Z0-9_/-]{0,47})/g;
const TASK_LINE_RE = /^\s*(?:[-*+]|\d+\.)\s+\[[ xX]\]/;

const PRIORITY_ITEMS: Array<{ key: string; aliases: string[]; icon: string; label: string; meta: string }> = [
  { key: "urgent", aliases: ["urgent", "p1", "critical"], icon: "▲", label: "!urgent", meta: "P1 · Urgent" },
  { key: "high", aliases: ["high", "p2"], icon: "↑", label: "!high", meta: "P2 · High" },
  { key: "medium", aliases: ["medium", "med", "p3"], icon: "→", label: "!medium", meta: "P3 · Medium" },
  { key: "low", aliases: ["low", "p4"], icon: "↓", label: "!low", meta: "P4 · Low" },
];

/**
 * Detects `#tag`, `@date`/`@mention`, or `!priority` inline autocomplete triggers
 * right before the caret on the current line.
 */
export function detectInlineTokenTrigger(
  lineBeforeCursor: string,
  lineFrom: number,
  cursorPos: number,
): InlineTokenTrigger | null {
  // Never trigger inside inline code spans (`...`)
  const backticks = (lineBeforeCursor.match(/`/g) ?? []).length;
  if (backticks % 2 === 1) return null;

  // 1. `@date` / `@mention` (must be start-of-line or preceded by whitespace/open-paren so emails don't trigger)
  const atMatch = lineBeforeCursor.match(/(^|[\s(])@([^\s()[\]]*)$/);
  if (atMatch) {
    const query = atMatch[2];
    const startIdx = lineFrom + lineBeforeCursor.length - query.length - 1;
    return { kind: "at", startIdx, cursorIdx: cursorPos, query };
  }

  // 2. `#tag` — avoid triggering on Markdown headings (`#` / `##` at start of line)
  const tagMatch = lineBeforeCursor.match(/(^|[\s(])#([a-zA-Z0-9_/-]*)$/);
  if (tagMatch) {
    const lead = tagMatch[1];
    const query = tagMatch[2];
    // At column 0, require at least one alphanumeric tag char so typing `# Heading` never pops up.
    if (lead === "" && query.length === 0) return null;
    // Ignore pure-digit anchors like `#123` unless preceded by a letter
    if (query.length > 0 && !/^[a-zA-Z0-9]/.test(query)) return null;
    const startIdx = lineFrom + lineBeforeCursor.length - query.length - 1;
    return { kind: "tag", startIdx, cursorIdx: cursorPos, query };
  }

  // 3. `!priority` — on task lines (even empty `!`), or anywhere when typing a known priority token
  const prioMatch = lineBeforeCursor.match(/(^|[\s(])!([a-zA-Z0-9]*)$/);
  if (prioMatch) {
    const query = prioMatch[2];
    const isTaskLine = TASK_LINE_RE.test(lineBeforeCursor);
    const low = query.toLowerCase();
    const matchesKnown =
      low.length > 0 &&
      PRIORITY_ITEMS.some((p) => p.aliases.some((a) => a.startsWith(low)));
    if (isTaskLine || matchesKnown) {
      const startIdx = lineFrom + lineBeforeCursor.length - query.length - 1;
      return { kind: "priority", startIdx, cursorIdx: cursorPos, query };
    }
  }

  return null;
}

interface NodeTagsCacheEntry {
  body: string;
  props: TrackrNode["props"];
  tags: string[];
}

const nodeTagsCache = new WeakMap<TrackrNode, NodeTagsCacheEntry>();

function getNodeInlineAndPropTags(node: TrackrNode): string[] {
  const body = node.body_md ?? "";
  const props = node.props;
  const hit = nodeTagsCache.get(node);
  if (hit && hit.body === body && hit.props === props) return hit.tags;

  const tags: string[] = [];
  for (const [k, v] of Object.entries(props ?? {})) {
    const kl = k.toLowerCase();
    if (kl === "tags" || kl === "tag") {
      for (const item of parseMultiValue(v)) {
        const clean = item.trim().replace(/^#/, "");
        if (clean) tags.push(clean);
      }
    }
  }
  if (body && body.includes("#")) {
    INLINE_TAG_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = INLINE_TAG_RE.exec(body)) !== null) {
      const clean = m[1].trim().replace(/^#/, "");
      if (clean) tags.push(clean);
    }
  }
  nodeTagsCache.set(node, { body, props, tags });
  return tags;
}

/** Collects all tags across vault bodies and tag properties, sorted by frequency descending. */
export function collectVaultTags(nodes: readonly TrackrNode[]): Array<{ tag: string; count: number }> {
  const counts = new Map<string, { display: string; count: number }>();
  const bump = (clean: string) => {
    const low = clean.toLowerCase();
    const cur = counts.get(low);
    if (cur) cur.count += 1;
    else counts.set(low, { display: clean, count: 1 });
  };

  for (const n of nodes) {
    if (isTrashedNode(n) || isTemplateNode(n)) continue;
    for (const tag of getNodeInlineAndPropTags(n)) {
      bump(tag);
    }
  }

  return Array.from(counts.values())
    .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display))
    .map((e) => ({ tag: e.display, count: e.count }));
}

function endOfWeekIso(now: Date): string {
  const dow = now.getDay(); // 0 Sun .. 6 Sat
  const delta = dow <= 5 ? 5 - dow : 6; // Friday of this week (or next Friday if Saturday)
  return isoDate(addDays(now, delta));
}

function endOfMonthIso(now: Date): string {
  return isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0));
}

function weekdayLabel(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

/** Builds ranked suggestions for the active inline token trigger. */
export function buildInlineTokenSuggestions(
  trigger: InlineTokenTrigger,
  nodes: readonly TrackrNode[],
  now = new Date(),
  precomputedTags?: ReadonlyArray<{ tag: string; count: number }>,
): InlineTokenSuggestion[] {
  const q = trigger.query.trim().toLowerCase();

  if (trigger.kind === "tag") {
    const tags = precomputedTags ?? collectVaultTags(nodes);
    const matches = tags
      .filter((t) => !q || t.tag.toLowerCase().includes(q))
      .sort((a, b) => {
        if (q) {
          const ap = a.tag.toLowerCase().startsWith(q) ? 0 : 1;
          const bp = b.tag.toLowerCase().startsWith(q) ? 0 : 1;
          if (ap !== bp) return ap - bp;
        }
        return b.count - a.count || a.tag.localeCompare(b.tag);
      })
      .slice(0, 12);

    const out: InlineTokenSuggestion[] = matches.map((t) => ({
      id: `tag:${t.tag.toLowerCase()}`,
      kind: "tag",
      icon: "#",
      label: `#${t.tag}`,
      meta: `${t.count}`,
      insertText: `#${t.tag} `,
    }));

    if (q && !matches.some((m) => m.tag.toLowerCase() === q)) {
      out.push({
        id: `tag-new:${q}`,
        kind: "tag",
        icon: "+",
        label: `Create #${trigger.query.trim()}`,
        meta: "New tag",
        insertText: `#${trigger.query.trim()} `,
      });
    }
    return out;
  }

  if (trigger.kind === "priority") {
    return PRIORITY_ITEMS.filter(
      (p) => !q || p.aliases.some((a) => a.includes(q)) || p.label.includes(q),
    ).map((p) => ({
      id: `prio:${p.key}`,
      kind: "priority",
      icon: p.icon,
      label: p.label,
      meta: p.meta,
      insertText: `${p.label} `,
    }));
  }

  // `@date` + `@page` mention suggestions
  const today = isoDate(now);
  const tomorrow = isoDate(addDays(now, 1));
  const nextMon = nextMondayIso(today);
  const eow = endOfWeekIso(now);
  const eom = endOfMonthIso(now);
  const in7 = isoDate(addDays(now, 7));

  const out: InlineTokenSuggestion[] = [];

  // Dynamic relative offset like `@+3d`, `@+2w`, `@-1d`
  const relMatch = q.match(/^([+-])(\d+)([dwm])$/);
  if (relMatch) {
    const sign = relMatch[1] === "-" ? -1 : 1;
    const amt = Number(relMatch[2]);
    const unit = relMatch[3];
    const target =
      unit === "d"
        ? addDays(now, sign * amt)
        : unit === "w"
          ? addDays(now, sign * amt * 7)
          : new Date(now.getFullYear(), now.getMonth() + sign * amt, now.getDate());
    const iso = isoDate(target);
    out.push({
      id: `at:rel:${iso}`,
      kind: "at",
      icon: "◷",
      label: `@${iso}`,
      meta: weekdayLabel(iso),
      insertText: `@${iso} `,
    });
  }

  // Explicit ISO date prefix like `@2026-12-25`
  if (/^\d{4}-\d{2}-\d{2}$/.test(q)) {
    out.push({
      id: `at:iso:${q}`,
      kind: "at",
      icon: "◷",
      label: `@${q}`,
      meta: weekdayLabel(q),
      insertText: `@${q} `,
    });
  }

  const datePresets: Array<{ key: string; keywords: string; label: string; iso: string }> = [
    { key: "today", keywords: "today now td", label: "Today", iso: today },
    { key: "tomorrow", keywords: "tomorrow tom tmrw", label: "Tomorrow", iso: tomorrow },
    { key: "next-mon", keywords: "next monday week mon", label: "Next Monday", iso: nextMon },
    { key: "eow", keywords: "eow friday end of week fri", label: "End of week", iso: eow },
    { key: "plus7", keywords: "+7d week next 7", label: "In 7 days", iso: in7 },
    { key: "eom", keywords: "eom end of month", label: "End of month", iso: eom },
  ];

  for (const dp of datePresets) {
    if (!q || dp.keywords.includes(q) || dp.iso.includes(q) || dp.label.toLowerCase().includes(q)) {
      out.push({
        id: `at:${dp.key}`,
        kind: "at",
        icon: "◷",
        label: dp.label,
        meta: `@${dp.iso} · ${weekdayLabel(dp.iso)}`,
        insertText: `@${dp.iso} `,
      });
    }
  }

  // Also allow `@Page` mentions (inserts a standard `[[Page Title]]` wikilink!)
  if (q.length >= 1) {
    const pageHits = nodes
      .filter((n) => !isTrashedNode(n) && !isTemplateNode(n) && n.title.toLowerCase().includes(q))
      .sort((a, b) => {
        const as = a.title.toLowerCase().startsWith(q) ? 0 : 1;
        const bs = b.title.toLowerCase().startsWith(q) ? 0 : 1;
        return as - bs || a.title.localeCompare(b.title);
      })
      .slice(0, 6);
    for (const p of pageHits) {
      out.push({
        id: `at:page:${p.id}`,
        kind: "at",
        icon: pageIcon(p),
        label: p.title,
        meta: "Link page",
        insertText: `[[${p.title}]] `,
      });
    }
  }

  return out.slice(0, 12);
}
