import { todayIso } from "./dates";
import { parseWikilinkRef } from "./markdownHelpers";
import { collectionRowView, isLayoutOrCollection, listsInUntaggedCollection } from "./pageView";
import { isPageTile, normalizePageTile, pageTileTargetId } from "./pageTile";

export interface Workspace {
  id: number;
  slug: string;
  name: string;
  settings_dcf?: string;
  created_at: string;
}

interface EventRecord {
  seq: number;
  workspace_id: number;
  event_type: string;
  node_id: number | null;
  actor: string;
  payload_json: string;
  created_at: string;
}

interface ServerMeta {
  name: string;
  version: string;
  protocol: string;
  auth: string;
  workspaces: Workspace[];
}

export interface BackupInfo {
  filename: string;
  path: string;
  size_bytes: number;
  created_at: string;
}

export interface Model {
  id: number;
  workspace_id: number;
  scope_node_id?: number | null;
  name: string;
  schema_dcf: string;
  version: number;
  updated_at: string;
}

/**
 * Lexically resolve models visible to `scopeNodeId` by walking up its `parent_id` chain
 * to workspace-global models (`scope_node_id == null`). Innermost scope wins on same name.
 */
export function resolveModelsForScope(
  allModels: readonly Model[],
  scopeNodeId: number | null,
  nodesById: Map<number, TrackrNode>,
): Model[] {
  const chain: (number | null)[] = [];
  const visited = new Set<number>();
  let cur = scopeNodeId;
  let hops = 0;
  while (cur !== null && !visited.has(cur) && hops < 64) {
    visited.add(cur);
    chain.push(cur);
    cur = nodesById.get(cur)?.parent_id ?? null;
    hops += 1;
  }
  chain.push(null);

  const chosen = new Map<string, Model>();
  for (const sid of chain) {
    for (const m of allModels) {
      const mScope = m.scope_node_id ?? null;
      if (mScope === sid && !chosen.has(m.name)) {
        chosen.set(m.name, m);
      }
    }
  }
  return Array.from(chosen.values()).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
}

export interface FormField {
  name: string;
  widget:
    | "select"
    | "relation"
    | "date"
    | "datetime"
    | "url"
    | "email"
    | "checkbox"
    | "number"
    | "duration"
    | "size"
    | "tags"
    | "dcf"
    | "text";
  relation_model?: string;
  dcf_type: string;
  format: string;
  doc: string;
  required: boolean;
  default: string;
  min: string;
  max: string;
  choices: string[];
}

export interface ModelForm {
  model: string;
  version: number;
  fields: FormField[];
}

export type PropValue = string | number | boolean;

export interface TrackrNode {
  id: number;
  workspace_id: number;
  parent_id: number | null;
  /** "page" since migration 3; older servers still send container, doc or item. */
  kind: "page" | "container" | "doc" | "item";
  title: string;
  body_md: string;
  view_mode: string;
  updated_at: string;
  models: string[];
  props: Record<string, PropValue>;
}

export interface ContainerBlock {
  id: number;
  workspace_id: number;
  container_id: number;
  kind: string;
  config_dcf: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface VaultConnection {
  label: string;
  url: string;
}

export type BaseViewStyle =
  | "table"
  | "cards"
  | "board"
  | "list"
  | "calendar"
  | "timeline"
  | "chart"
  | "tracker";

export type ChartKind = "bar" | "hbar" | "line" | "donut";
export type ChartMetric = "count" | "sum" | "avg" | "min" | "max";
export type TimelineZoom = "week" | "month" | "quarter";

type BaseFilterOp =
  | "is"
  | "is_not"
  | "contains"
  | "gt"
  | "lt"
  | "is_today"
  | "is_overdue"
  | "this_week"
  | "is_empty"
  | "is_not_empty";

export interface BaseFilter {
  id: string;
  field: string;
  op: BaseFilterOp;
  value: string;
  pinned?: boolean;
  disabled?: boolean;
}

export type ColumnSummaryAgg =
  | "none"
  | "count"
  | "filled"
  | "empty"
  | "pct_filled"
  | "unique"
  | "sum"
  | "avg"
  | "min"
  | "max"
  | "checked"
  | "pct_checked";

export interface BaseSortRule {
  field: string;
  dir: "asc" | "desc";
}

export interface SavedBaseView {
  id: string;
  name: string;
  type: BaseViewStyle;
  filters: BaseFilter[];
  filterScript?: string;
  sortField: string;
  sortDir: "asc" | "desc";
  sorts?: BaseSortRule[];
  hiddenCols?: string[];
  colOrder?: string[];
  colWidths?: Record<string, number>;
  colSummaries?: Record<string, ColumnSummaryAgg>;
  manualOrder?: number[];
  groupBy?: string;
  cardSize?: "md" | "lg";
  showExcerpt?: boolean;
  /** Max items to render before showing a "Show more" button (0 or omitted = show all). */
  pageLimit?: number;
  dateField?: string;
  startDateField?: string;
  endDateField?: string;
  timelineZoom?: TimelineZoom;
  chartKind?: ChartKind;
  chartGroupBy?: string;
  chartMetric?: ChartMetric;
  chartValueField?: string;
}

export function effectiveSortsOf(v: SavedBaseView): BaseSortRule[] {
  if (Array.isArray(v.sorts) && v.sorts.length > 0) {
    return v.sorts.map((s) => ({
      field: s.field || "title",
      dir: s.dir === "desc" ? "desc" : "asc",
    }));
  }
  if (v.sortField === "manual") return [];
  return [{ field: v.sortField || "title", dir: v.sortDir === "desc" ? "desc" : "asc" }];
}

export type NotionColor =
  | "gray"
  | "brown"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "pink"
  | "red";

export const ALL_NOTION_COLORS: NotionColor[] = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
];

const NOTION_PALETTE_CYCLE: NotionColor[] = [
  "blue",
  "purple",
  "green",
  "orange",
  "pink",
  "yellow",
  "brown",
  "red",
];

// Notion-style semantic pill coloring for statuses, priorities & tags (respecting custom model option colors!).
export function notionColorForValue(
  raw: string,
  customColors?: Record<string, NotionColor>,
): NotionColor {
  const trimmed = raw.trim();
  if (customColors) {
    if (customColors[trimmed]) return customColors[trimmed];
    const lowerKey = trimmed.toLowerCase();
    for (const [k, c] of Object.entries(customColors)) {
      if (k.trim().toLowerCase() === lowerKey) return c;
    }
  }
  const s = trimmed.toLowerCase().replace(/[\s-]+/g, "_");
  if (!s) return "gray";
  if (
    s === "done" ||
    s === "complete" ||
    s === "completed" ||
    s === "shipped" ||
    s === "approved" ||
    s === "active" ||
    s === "success" ||
    s === "published" ||
    s === "low" ||
    s === "resolved"
  ) {
    return "green";
  }
  if (
    s === "in_progress" ||
    s === "doing" ||
    s === "working" ||
    s === "review" ||
    s === "in_review" ||
    s === "testing" ||
    s === "open" ||
    s === "next"
  ) {
    return "blue";
  }
  if (
    s === "todo" ||
    s === "to_do" ||
    s === "backlog" ||
    s === "draft" ||
    s === "pending" ||
    s === "planned" ||
    s === "not_started" ||
    s === "unassigned" ||
    s === "archived"
  ) {
    return "gray";
  }
  if (
    s === "medium" ||
    s === "waiting" ||
    s === "paused" ||
    s === "on_hold" ||
    s === "hold" ||
    s === "warning" ||
    s === "soon"
  ) {
    return "yellow";
  }
  if (
    s === "high" ||
    s === "urgent" ||
    s === "critical" ||
    s === "blocked" ||
    s === "bug" ||
    s === "error" ||
    s === "failed" ||
    s === "cancelled" ||
    s === "canceled" ||
    s === "overdue"
  ) {
    return "red";
  }
  if (s === "idea" || s === "design" || s === "research" || s === "epic" || s === "feature") {
    return "purple";
  }
  if (s === "personal" || s === "home" || s === "health") {
    return "pink";
  }
  if (s === "work" || s === "finance" || s === "ops") {
    return "orange";
  }
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) | 0;
  }
  return NOTION_PALETTE_CYCLE[Math.abs(hash) % NOTION_PALETTE_CYCLE.length];
}

// Lossless flat key = value parser for block `config_dcf`.
export function parseFlatDcf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("//")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const rawVal = line.slice(eq + 1).trim();
    if (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) {
      let decoded = "";
      for (let i = 1; i < rawVal.length - 1; i++) {
        const ch = rawVal[i];
        if (ch === "\\" && i + 1 < rawVal.length - 1) {
          const next = rawVal[++i];
          if (next === "n") decoded += "\n";
          else if (next === "t") decoded += "\t";
          else decoded += next;
        } else {
          decoded += ch;
        }
      }
      out[key] = decoded;
    } else {
      out[key] = rawVal;
    }
  }
  return out;
}

export function encodeFlatDcf(map: Record<string, string>): string {
  return Object.entries(map)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => {
      const bare = /^[A-Za-z0-9_./-]+$/.test(v);
      if (bare) return `${k} = ${v}`;
      const escaped = v
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\n/g, "\\n");
      return `${k} = "${escaped}"`;
    })
    .join("\n");
}

export type CollectionFieldType =
  | "text"
  | "number"
  | "select"
  | "multiselect"
  | "checkbox"
  | "date"
  | "url"
  | "email"
  | "relation";

export interface CollectionFieldSpec {
  name: string;
  type: CollectionFieldType;
  choices?: string[];
  choiceColors?: Record<string, NotionColor>;
  relationTarget?: string;
  defaultValue?: string;
}

export function isInternalPropKey(key: string): boolean {
  const k = key.trim();
  return (
    !k ||
    k.startsWith("_") ||
    k === "layout_locked" ||
    k === "full_width" ||
    k === "icon" ||
    k === "description" ||
    k === "completed_dates" ||
    k === "page_view" ||
    k === "source_format"
  );
}

export function parseCollectionFields(cfg: Record<string, string>): CollectionFieldSpec[] {
  if (!cfg.fields_json) return [];
  try {
    const parsed = JSON.parse(cfg.fields_json) as CollectionFieldSpec[];
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (f) => f && typeof f.name === "string" && f.name.trim().length > 0 && !isInternalPropKey(f.name),
      );
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

export function collectionFieldToFormField(spec: CollectionFieldSpec): FormField {
  const cleanChoices = (spec.choices ?? []).map((c) => c.trim()).filter(Boolean);
  const defVal = (spec.defaultValue ?? "").trim();
  const colorEntries = Object.entries(spec.choiceColors ?? {}).filter(
    ([k, v]) => k.trim() && ALL_NOTION_COLORS.includes(v),
  );
  const colorsTag =
    colorEntries.length > 0
      ? `@colors(${colorEntries.map(([k, v]) => `${k.trim()}:${v}`).join(",")})`
      : "";
  switch (spec.type) {
    case "number":
      return {
        name: spec.name,
        dcf_type: "float",
        widget: "number",
        required: false,
        default: defVal,
        format: "",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
    case "checkbox":
      return {
        name: spec.name,
        dcf_type: "bool",
        widget: "checkbox",
        required: false,
        default: defVal === "true" ? "true" : "false",
        format: "",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
    case "date":
      return {
        name: spec.name,
        dcf_type: "string",
        widget: "date",
        required: false,
        default: defVal,
        format: "date",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
    case "url":
      return {
        name: spec.name,
        dcf_type: "string",
        widget: "url",
        required: false,
        default: defVal,
        format: "url",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
    case "email":
      return {
        name: spec.name,
        dcf_type: "string",
        widget: "email",
        required: false,
        default: defVal,
        format: "email",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
    case "select":
      return {
        name: spec.name,
        dcf_type: "string",
        widget: "select",
        required: false,
        default: defVal,
        format: "",
        min: "",
        max: "",
        choices: cleanChoices,
        doc: colorsTag,
      };
    case "multiselect":
      return {
        name: spec.name,
        dcf_type: "list<string>",
        widget: "text",
        required: false,
        default: defVal,
        format: "",
        min: "",
        max: "",
        choices: cleanChoices,
        doc: [
          `@multiselect(${cleanChoices.join(",")})`,
          colorsTag,
        ]
          .filter(Boolean)
          .join(" "),
      };
    case "relation":
      return {
        name: spec.name,
        dcf_type: "int",
        widget: "number",
        required: false,
        default: defVal,
        format: "",
        min: "",
        max: "",
        choices: [],
        doc: `@relation(${spec.relationTarget || "any"})`,
      };
    default:
      return {
        name: spec.name,
        dcf_type: "string",
        widget: "text",
        required: false,
        default: defVal,
        format: "",
        min: "",
        max: "",
        choices: [],
        doc: "",
      };
  }
}

export function resolveDefaultProps(form?: ModelForm): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  if (!form) return out;
  const today = todayIso();

  for (const f of form.fields) {
    if (isComputedField(f)) continue;
    const raw = ((f.default ?? "").trim() || defaultAnnotationOf(f)).trim();
    if (!raw) continue;
    if (f.widget === "checkbox") {
      if (raw === "true") out[f.name] = true;
      continue;
    }
    if (isMultiSelectField(f)) {
      const vals = parseMultiValue(raw);
      if (vals.length > 0) out[f.name] = formatMultiValue(vals, f.dcf_type);
      continue;
    }
    if (relationTargetOf(f)) {
      const id = Number(raw);
      out[f.name] = !Number.isNaN(id) && id > 0 ? id : raw;
      continue;
    }
    if (f.widget === "number") {
      const num = Number(raw);
      if (!Number.isNaN(num)) out[f.name] = num;
      continue;
    }
    if (f.widget === "date") {
      out[f.name] = raw.toLowerCase() === "today" ? today : raw;
      continue;
    }
    out[f.name] = raw;
  }
  return out;
}

export function mergeCollectionForm(
  modelForm: ModelForm | undefined,
  localFields: CollectionFieldSpec[],
  fallbackName = "Collection",
): ModelForm | undefined {
  if (!modelForm && localFields.length === 0) return undefined;
  const outFields: FormField[] = [...(modelForm?.fields ?? [])];
  const byName = new Map(outFields.map((f, idx) => [f.name, idx]));
  for (const spec of localFields) {
    const converted = collectionFieldToFormField(spec);
    const existingIdx = byName.get(spec.name);
    if (existingIdx !== undefined) {
      // Allow local overrides only if not model-defined
      continue;
    }
    byName.set(spec.name, outFields.length);
    outFields.push(converted);
  }
  return {
    model: modelForm?.model ?? fallbackName,
    version: modelForm?.version ?? 1,
    fields: outFields,
  };
}

export interface CollectionItemTemplate {
  id: string;
  name: string;
  icon?: string;
  titlePrefix?: string;
  props?: Record<string, PropValue>;
  body_md: string;
  nodeId?: number;
  /** The view of pages made from a template node (its view_mode). */
  view?: string;
}

export function parseCollectionTemplates(cfg: Record<string, string>): CollectionItemTemplate[] {
  if (!cfg.item_templates_json) return [];
  try {
    const parsed = JSON.parse(cfg.item_templates_json) as CollectionItemTemplate[];
    if (Array.isArray(parsed)) {
      return parsed.filter((t) => t && typeof t.name === "string" && t.name.trim().length > 0);
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

interface CollectionPreset {
  id: string;
  label: string;
  icon: string;
  description: string;
  defaultOpenIn?: "center" | "side" | "full";
  fields: CollectionFieldSpec[];
  views?: SavedBaseView[];
  templates?: CollectionItemTemplate[];
}

export const COLLECTION_PRESETS: CollectionPreset[] = [
  {
    id: "blank",
    label: "Blank",
    icon: "⊞",
    description: "Empty database — add your own properties",
    fields: [],
  },
  {
    id: "tasks",
    label: "Tasks",
    icon: "✓",
    description: "Status, Priority, Due date, Done + Table & Board views",
    fields: [
      {
        name: "Status",
        type: "select",
        choices: ["Todo", "In Progress", "Done"],
        choiceColors: { Todo: "gray", "In Progress": "blue", Done: "green" },
        defaultValue: "Todo",
      },
      {
        name: "Priority",
        type: "select",
        choices: ["Low", "Medium", "High"],
        choiceColors: { Low: "green", Medium: "yellow", High: "red" },
        defaultValue: "Medium",
      },
      { name: "Due", type: "date" },
      { name: "Done", type: "checkbox" },
    ],
    views: [
      {
        id: "default",
        name: "Table",
        type: "table",
        filters: [],
        sortField: "title",
        sortDir: "asc",
      },
      {
        id: "v_board",
        name: "Board",
        type: "board",
        filters: [],
        sortField: "title",
        sortDir: "asc",
        groupBy: "Status",
      },
    ],
    templates: [
      {
        id: "tpl_bug",
        name: "Bug Report",
        icon: "!",
        props: { Status: "Todo", Priority: "High" },
        body_md: "## Summary\n\n## Steps to Reproduce\n1. \n2. \n\n## Expected vs Actual\n- ",
      },
      {
        id: "tpl_feature",
        name: "Feature Task",
        icon: "✦",
        props: { Status: "Todo", Priority: "Medium" },
        body_md: "## Goal\n\n## Checklist\n- [ ] Design\n- [ ] Implement\n- [ ] Verify",
      },
    ],
  },
  {
    id: "projects",
    label: "Projects",
    icon: "↗",
    description: "Stage, Priority, Target Date, Tags + Board & Timeline",
    fields: [
      {
        name: "Stage",
        type: "select",
        choices: ["Planning", "Active", "On Hold", "Shipped"],
        choiceColors: { Planning: "purple", Active: "blue", "On Hold": "orange", Shipped: "green" },
        defaultValue: "Planning",
      },
      {
        name: "Priority",
        type: "select",
        choices: ["Low", "Medium", "High"],
        choiceColors: { Low: "gray", Medium: "yellow", High: "red" },
        defaultValue: "Medium",
      },
      { name: "Target Date", type: "date" },
      {
        name: "Tags",
        type: "multiselect",
        choices: ["Product", "Design", "Engineering", "Ops"],
        choiceColors: { Product: "purple", Design: "pink", Engineering: "blue", Ops: "orange" },
      },
    ],
    views: [
      { id: "default", name: "Table", type: "table", filters: [], sortField: "title", sortDir: "asc" },
      { id: "v_board", name: "Board", type: "board", filters: [], sortField: "title", sortDir: "asc", groupBy: "Stage" },
      { id: "v_timeline", name: "Timeline", type: "timeline", filters: [], sortField: "title", sortDir: "asc", startDateField: "Target Date" },
    ],
    templates: [
      {
        id: "tpl_brief",
        name: "Project Brief",
        icon: "⊞",
        props: { Stage: "Planning" },
        body_md: "## Overview\n\n## Goals\n- \n\n## Milestones\n- [ ] Kickoff\n- [ ] Launch\n\n## Notes\n",
      },
    ],
  },
  {
    id: "reading",
    label: "Reading List",
    icon: "≡",
    description: "Status, Author, Rating, Link, Tags",
    fields: [
      {
        name: "Status",
        type: "select",
        choices: ["To Read", "Reading", "Finished"],
        choiceColors: { "To Read": "gray", Reading: "blue", Finished: "green" },
        defaultValue: "To Read",
      },
      { name: "Author", type: "text" },
      {
        name: "Rating",
        type: "select",
        choices: ["★★★★★", "★★★★", "★★★", "★★", "★"],
        choiceColors: { "★★★★★": "yellow", "★★★★": "yellow", "★★★": "orange", "★★": "gray", "★": "gray" },
      },
      { name: "Link", type: "url" },
      {
        name: "Tags",
        type: "multiselect",
        choices: ["Tech", "Fiction", "Design", "Reference"],
        choiceColors: { Tech: "blue", Fiction: "purple", Design: "pink", Reference: "green" },
      },
    ],
    templates: [
      {
        id: "tpl_notes",
        name: "Book Notes",
        icon: "≡",
        props: { Status: "Reading" },
        body_md: "## Key Takeaways\n- \n\n## Favorite Quotes\n> \n\n## Reflections\n",
      },
    ],
  },
  {
    id: "crm",
    label: "CRM",
    icon: "◉",
    description: "Stage, Company, Email, Website, Last Contact",
    fields: [
      {
        name: "Stage",
        type: "select",
        choices: ["Lead", "Contacted", "Active", "Closed"],
        choiceColors: { Lead: "blue", Contacted: "yellow", Active: "green", Closed: "gray" },
        defaultValue: "Lead",
      },
      { name: "Company", type: "text" },
      { name: "Email", type: "email" },
      { name: "Website", type: "url" },
      { name: "Last Contact", type: "date", defaultValue: "today" },
    ],
  },
  {
    id: "wiki",
    label: "Notes / Wiki",
    icon: "¶",
    description: "Obsidian-style pages with Category, Tags & Updated date",
    defaultOpenIn: "full",
    fields: [
      {
        name: "Category",
        type: "select",
        choices: ["Idea", "Meeting", "Reference", "Draft"],
        choiceColors: { Idea: "purple", Meeting: "blue", Reference: "green", Draft: "gray" },
        defaultValue: "Idea",
      },
      {
        name: "Tags",
        type: "multiselect",
        choices: ["Work", "Personal", "Research"],
        choiceColors: { Work: "blue", Personal: "green", Research: "purple" },
      },
      { name: "Updated", type: "date", defaultValue: "today" },
    ],
    templates: [
      {
        id: "tpl_meeting",
        name: "Meeting Notes",
        icon: "◷",
        props: { Category: "Meeting" },
        body_md: "## Agenda\n- \n\n## Notes\n- \n\n## Action Items\n- [ ] ",
      },
    ],
  },
  {
    id: "characters",
    label: "Characters",
    icon: "◇",
    description: "Full Obsidian character sheets with Role, Faction, Status & Tags",
    defaultOpenIn: "full",
    fields: [
      {
        name: "Role",
        type: "select",
        choices: ["Protagonist", "Ally", "Antagonist", "NPC"],
        choiceColors: { Protagonist: "blue", Ally: "green", Antagonist: "red", NPC: "gray" },
      },
      { name: "Faction", type: "text" },
      {
        name: "Status",
        type: "select",
        choices: ["Alive", "Missing", "Deceased"],
        choiceColors: { Alive: "green", Missing: "yellow", Deceased: "gray" },
        defaultValue: "Alive",
      },
      {
        name: "Tags",
        type: "multiselect",
        choices: ["Main Cast", "Noble", "Mage", "Recurring"],
        choiceColors: { "Main Cast": "purple", Noble: "yellow", Mage: "blue", Recurring: "orange" },
      },
    ],
    templates: [
      {
        id: "tpl_character",
        name: "Character Sheet",
        icon: "◉",
        props: { Status: "Alive" },
        body_md: "## Appearance\n\n## Personality & Motivation\n- \n\n## Backstory\n\n## Relationships\n- ",
      },
    ],
  },
];

export interface PageTemplate {
  id: string;
  name: string;
  icon: string;
  titlePrefix?: string;
  body_md: string;
  builtin?: boolean;
  nodeId?: number;
}

export const BUILTIN_PAGE_TEMPLATES: PageTemplate[] = [
  {
    id: "builtin_meeting",
    name: "Meeting Notes",
    icon: "◷",
    titlePrefix: "Meeting — ",
    body_md: "## Attendees\n- \n\n## Agenda\n- \n\n## Discussion\n- \n\n## Action Items\n- [ ] ",
    builtin: true,
  },
  {
    id: "builtin_daily",
    name: "Daily Note",
    icon: "✦",
    titlePrefix: "Daily — ",
    body_md: "## Top Priorities\n- [ ] \n- [ ] \n- [ ] \n\n## Notes & Scratchpad\n\n## Wrap-Up\n- ",
    builtin: true,
  },
  {
    id: "builtin_brief",
    name: "Project Brief",
    icon: "⊞",
    titlePrefix: "Brief: ",
    body_md: "## Problem & Context\n\n## Goals\n- \n\n## Plan\n1. \n\n## Open Questions\n- ",
    builtin: true,
  },
  {
    id: "builtin_decision",
    name: "Decision Doc",
    icon: "◇",
    titlePrefix: "Decision: ",
    body_md: "## Context\n\n## Options Considered\n1. **Option A** — \n2. **Option B** — \n\n## Decision\n\n## Consequences\n- ",
    builtin: true,
  },
];

export function isPageTemplateNode(node: TrackrNode): boolean {
  return String(node.props._page_template ?? "") === "true";
}

export function collectionTemplateBlockId(node: TrackrNode): number | null {
  const raw = String(node.props._collection_template ?? "").trim();
  if (!raw) return null;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function isCollectionTemplateNode(node: TrackrNode): boolean {
  return collectionTemplateBlockId(node) !== null;
}

export function isTemplateNode(node: TrackrNode): boolean {
  return isPageTemplateNode(node) || isCollectionTemplateNode(node);
}

export function isTrashedNode(node: TrackrNode): boolean {
  const t = node.props?._trashed;
  return t === true || t === "true" || t === "1";
}

export function isCanvasBlock(b: ContainerBlock): boolean {
  return (
    b.kind !== "automation" &&
    b.kind !== "template" &&
    b.kind !== "integration" &&
    b.kind !== "input" &&
    b.kind !== "report" &&
    b.kind !== "output"
  );
}

export function parseSavedViews(cfg: Record<string, string>, fallbackType: BaseViewStyle = "table"): SavedBaseView[] {
  if (cfg.views_json) {
    try {
      const parsed = JSON.parse(cfg.views_json) as SavedBaseView[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // fall through to default
    }
  }
  const validTypes: BaseViewStyle[] = [
    "table",
    "cards",
    "board",
    "list",
    "calendar",
    "timeline",
    "chart",
    "tracker",
  ];
  const initialType = validTypes.includes((cfg.view || "") as BaseViewStyle)
    ? (cfg.view as BaseViewStyle)
    : fallbackType;
  return [
    {
      id: "default",
      name: initialType[0].toUpperCase() + initialType.slice(1),
      type: initialType,
      filters: [],
      sortField: "title",
      sortDir: "asc",
    },
  ];
}

// --- Multi-Source Collection Resolver (supports specific Containers, multiple Models & linked Collections!) ---

export function parseCsvIds(raw: string | undefined): number[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

export function parseCsvStrings(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function descendantsOfPage(allNodes: TrackrNode[], rootId: number): TrackrNode[] {
  const allowed = new Set<number>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of allNodes) {
      if (n.parent_id !== null && allowed.has(n.parent_id) && !allowed.has(n.id)) {
        allowed.add(n.id);
        changed = true;
      }
    }
  }
  return allNodes.filter((n) => n.id !== rootId && n.parent_id !== null && allowed.has(n.parent_id));
}

const nodesByParentCache = new WeakMap<readonly TrackrNode[], Map<number | null, TrackrNode[]>>();
const blocksIndexCache = new WeakMap<
  readonly ContainerBlock[],
  { byId: Map<number, ContainerBlock>; pinnedDocIds: Set<number> }
>();
const resolvedCollectionCache = new WeakMap<
  readonly TrackrNode[],
  WeakMap<readonly ContainerBlock[], Map<string, TrackrNode[]>>
>();

function getNodesByParentMap(allNodes: readonly TrackrNode[]): Map<number | null, TrackrNode[]> {
  let cached = nodesByParentCache.get(allNodes);
  if (!cached) {
    cached = new Map();
    for (const n of allNodes) {
      let list = cached.get(n.parent_id);
      if (!list) {
        list = [];
        cached.set(n.parent_id, list);
      }
      list.push(n);
    }
    nodesByParentCache.set(allNodes, cached);
  }
  return cached;
}

function getBlocksIndex(allBlocks: readonly ContainerBlock[]) {
  let cached = blocksIndexCache.get(allBlocks);
  if (!cached) {
    const byId = new Map<number, ContainerBlock>();
    const pinnedDocIds = new Set<number>();
    for (const blk of allBlocks) {
      byId.set(blk.id, blk);
      // A page with a tile on a layout shows there, not again in that host's collections.
      if (isPageTile(blk)) {
        const nid = pageTileTargetId(parseFlatDcf(blk.config_dcf));
        if (nid > 0) pinnedDocIds.add(nid);
      }
    }
    cached = { byId, pinnedDocIds };
    blocksIndexCache.set(allBlocks, cached);
  }
  return cached;
}

export function resolveCollectionNodes(
  block: ContainerBlock,
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
  visited = new Set<number>(),
): TrackrNode[] {
  if (visited.has(block.id)) return [];

  // Shared O(1) cache per (allNodes, allBlocks, block.id + config_dcf) — huge speedup
  // on pages with multiple collections and rollup unions (source_collections).
  const isRootCall = visited.size === 0;
  let blockCache: Map<string, TrackrNode[]> | undefined;
  const cacheKey = `${block.id}:${block.container_id}:${block.kind}:${block.config_dcf}`;
  if (isRootCall) {
    let byBlocks = resolvedCollectionCache.get(allNodes);
    if (!byBlocks) {
      byBlocks = new WeakMap();
      resolvedCollectionCache.set(allNodes, byBlocks);
    }
    blockCache = byBlocks.get(allBlocks);
    if (!blockCache) {
      blockCache = new Map();
      byBlocks.set(allBlocks, blockCache);
    }
    const hit = blockCache.get(cacheKey);
    if (hit) return hit;
  }

  visited.add(block.id);
  const byParent = getNodesByParentMap(allNodes);

  if (block.kind === "containers") {
    // The older "containers" block lists the host's layout and collection pages.
    const out = (byParent.get(block.container_id) ?? []).filter((n) => isLayoutOrCollection(n));
    blockCache?.set(cacheKey, out);
    return out;
  }

  const cfg = parseFlatDcf(block.config_dcf);
  const byId = new Map<number, TrackrNode>();
  const { byId: blocksById, pinnedDocIds } = getBlocksIndex(allBlocks);

  // 1. Pull in items from any tied-in Collection blocks (cycle-safe union!)
  const linkedBlockIds = parseCsvIds(cfg.source_collections);
  for (const bid of linkedBlockIds) {
    const srcBlock = blocksById.get(bid);
    if (!srcBlock) continue;
    // Reuse root cache for non-cyclic children when possible
    const subKey = `${srcBlock.id}:${srcBlock.container_id}:${srcBlock.kind}:${srcBlock.config_dcf}`;
    const cachedSub = !visited.has(srcBlock.id) ? blockCache?.get(subKey) : undefined;
    const subNodes =
      cachedSub ?? resolveCollectionNodes(srcBlock, allNodes, allBlocks, new Set(visited));
    for (const n of subNodes) byId.set(n.id, n);
  }

  // 2. Own source query (if no linked collections OR own scope/containers explicitly set)
  const explicitContainers = parseCsvIds(cfg.source_containers);
  const scope = cfg.scope || (block.kind === "hoist" ? "subtree" : "local");
  const hasOwnQuery = linkedBlockIds.length === 0 || explicitContainers.length > 0 || scope !== "none";

  if (hasOwnQuery && (linkedBlockIds.length === 0 || cfg.include_own !== "false")) {
    let list: TrackrNode[];
    if (explicitContainers.length > 0) {
      const includeSubs = cfg.include_subtrees === "true";
      const gathered = new Map<number, TrackrNode>();
      for (const cid of explicitContainers) {
        const subset = includeSubs
          ? descendantsOfPage(allNodes, cid)
          : (byParent.get(cid) ?? []);
        for (const n of subset) gathered.set(n.id, n);
      }
      list = Array.from(gathered.values());
    } else if (scope === "global") {
      list = allNodes;
    } else if (scope === "subtree") {
      list = descendantsOfPage(allNodes, block.container_id);
    } else {
      list = byParent.get(block.container_id) ?? [];
    }

    const itemKind = cfg.item_kind || "";
    const models = parseCsvStrings(cfg.models || cfg.model);
    const collectionTag = (cfg.collection_tag || "").trim();

    // Never include saved Page or Collection Template nodes in regular collections
    list = list.filter((n) => !isTemplateNode(n) && !isTrashedNode(n));

    const rowView = collectionRowView(cfg);
    if (itemKind === "container") {
      list = list.filter((n) => listsInUntaggedCollection(n, itemKind));
    } else if (itemKind === "doc" || itemKind === "item") {
      list = list.filter(
        (n) => listsInUntaggedCollection(n, "", rowView) && (itemKind === "doc" || !pinnedDocIds.has(n.id)),
      );
    } else if (models.length === 0) {
      list = list.filter((n) => listsInUntaggedCollection(n, "", rowView) && !pinnedDocIds.has(n.id));
    } else {
      list = list.filter((n) => !pinnedDocIds.has(n.id));
    }

    if (models.length > 0) {
      list = list.filter((n) => models.some((m) => n.models.includes(m)));
    }

    if (collectionTag && scope === "local" && explicitContainers.length === 0) {
      list = list.filter((n) => String(n.props._collection ?? "") === collectionTag);
    }

    for (const n of list) byId.set(n.id, n);
  }

  const out = Array.from(byId.values());
  blockCache?.set(cacheKey, out);
  return out;
}

// --- Model Relations & Wikilink / Backlink Helpers ---

export function relationTargetOf(field: FormField): string | null {
  if (field.relation_model && field.relation_model.trim()) {
    return field.relation_model.trim();
  }
  const m = (field.doc || "").match(/@relation\(([^)]+)\)/);
  return m ? m[1].trim() : null;
}

export function choiceColorsOf(field: FormField): Record<string, NotionColor> {
  const out: Record<string, NotionColor> = {};
  const m = (field.doc || "").match(/@colors\(([^)]+)\)/);
  if (!m) return out;
  for (const part of m[1].split(",")) {
    const colon = part.lastIndexOf(":");
    if (colon <= 0) continue;
    const key = part.slice(0, colon).trim();
    const col = part.slice(colon + 1).trim() as NotionColor;
    if (key && ALL_NOTION_COLORS.includes(col)) {
      out[key] = col;
    }
  }
  return out;
}

export function multiSelectChoicesOf(field: FormField): string[] {
  const m = (field.doc || "").match(/@multiselect\(([^)]*)\)/);
  if (!m) return [];
  return m[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isMultiSelectField(field: FormField): boolean {
  return /@multiselect\(/.test(field.doc || "");
}

export function parseMultiValue(raw: PropValue | undefined): string[] {
  if (raw === undefined || raw === "" || typeof raw === "boolean") return [];
  const s = String(raw).trim();
  if (!s) return [];
  if (s.startsWith("[") && s.endsWith("]")) {
    return s
      .slice(1, -1)
      .split(",")
      .map((x) => x.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
  }
  return s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

export function formatMultiValue(items: string[], dcfType?: string): string {
  const clean = items.map((s) => s.trim()).filter(Boolean);
  if (dcfType === "list") {
    return `[${clean.map((x) => `"${x.replace(/"/g, '\\"')}"`).join(", ")}]`;
  }
  return clean.join(", ");
}

export function defaultAnnotationOf(field: FormField): string {
  const m = (field.doc || "").match(/@default\(([^)]+)\)/);
  return m ? m[1].trim() : "";
}

export function cleanFieldDoc(field: FormField): string {
  let s = field.doc || "";
  s = stripBalancedAnnotation(s, "@formula");
  s = stripBalancedAnnotation(s, "@rollup");
  return s
    .replace(/@relation\([^)]+\)/g, "")
    .replace(/@colors\([^)]*\)/g, "")
    .replace(/@multiselect\([^)]*\)/g, "")
    .replace(/@default\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// --- Computed Properties: Formulas & Rollups (DCF 0.6 doc annotations) ---

export type RollupAgg = "count" | "sum" | "avg" | "min" | "max" | "percent_done";

export interface RollupSpec {
  relation: string;
  agg: RollupAgg;
  prop?: string;
}

function extractBalancedAnnotation(doc: string, tag: string): string | null {
  const idx = doc.indexOf(`${tag}(`);
  if (idx < 0) return null;
  let depth = 0;
  const start = idx + tag.length + 1;
  let inQuote: string | null = null;
  for (let i = idx + tag.length; i < doc.length; i++) {
    const ch = doc[i];
    if (inQuote) {
      if (ch === "\\" && i + 1 < doc.length) {
        i++;
        continue;
      }
      if (ch === inQuote) inQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) {
        return doc.slice(start, i).trim();
      }
    }
  }
  return null;
}

function stripBalancedAnnotation(doc: string, tag: string): string {
  let out = doc;
  while (true) {
    const idx = out.indexOf(`${tag}(`);
    if (idx < 0) break;
    let depth = 0;
    let end = -1;
    let inQuote: string | null = null;
    for (let i = idx + tag.length; i < out.length; i++) {
      const ch = out[i];
      if (inQuote) {
        if (ch === "\\" && i + 1 < out.length) {
          i++;
          continue;
        }
        if (ch === inQuote) inQuote = null;
        continue;
      }
      if (ch === '"' || ch === "'") inQuote = ch;
      else if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    if (end < 0) break;
    out = out.slice(0, idx) + out.slice(end);
  }
  return out;
}

export function formulaExprOf(field: FormField): string | null {
  return extractBalancedAnnotation(field.doc || "", "@formula");
}

const VALID_ROLLUP_AGGS: RollupAgg[] = ["count", "sum", "avg", "min", "max", "percent_done"];

export function rollupSpecOf(field: FormField): RollupSpec | null {
  const raw = extractBalancedAnnotation(field.doc || "", "@rollup");
  if (raw === null) return null;
  let relation = "";
  let agg: RollupAgg = "count";
  let prop: string | undefined;
  for (const part of raw.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    const v = part.slice(eq + 1).trim();
    if (k === "relation") relation = v;
    else if (k === "agg" && VALID_ROLLUP_AGGS.includes(v as RollupAgg)) agg = v as RollupAgg;
    else if (k === "prop") prop = v;
  }
  return { relation, agg, prop };
}

export function isComputedField(field: FormField): boolean {
  return formulaExprOf(field) !== null || rollupSpecOf(field) !== null;
}

// --- Container Blueprints / Templates (persisted as kind = "template" blocks) ---

export interface TemplateBlockSpec {
  source_id?: number;
  kind: string;
  config_dcf: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** A page tile whose page lives on the saved page: the copy each use makes. */
  doc_title?: string;
  doc_body?: string;
  doc_view?: string;
}

export interface ContainerTemplate {
  id: number;
  name: string;
  description: string;
  blocks: TemplateBlockSpec[];
}

export function parseTemplateBlock(block: ContainerBlock): ContainerTemplate | null {
  if (block.kind !== "template") return null;
  const cfg = parseFlatDcf(block.config_dcf);
  if (!cfg.template_json) return null;
  try {
    const parsed = JSON.parse(cfg.template_json) as Omit<ContainerTemplate, "id">;
    return {
      id: block.id,
      name: parsed.name || cfg.title || "Untitled Template",
      description: parsed.description || "",
      blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
    };
  } catch {
    return null;
  }
}

export function encodeTemplateConfig(tpl: Omit<ContainerTemplate, "id">): string {
  return encodeFlatDcf({
    title: tpl.name,
    template_json: JSON.stringify(tpl),
  });
}

export function relationCandidates(
  allNodes: TrackrNode[],
  target: string,
  excludeId?: number,
): TrackrNode[] {
  return allNodes.filter((n) => {
    if (excludeId !== undefined && n.id === excludeId) return false;
    if (target === "any" || target === "page") return true;
    // Older targets: container picked layout and collection pages, doc and
    // item the pages a plain collection would list.
    if (target === "container") return isLayoutOrCollection(n);
    if (target === "doc" || target === "item") return listsInUntaggedCollection(n);
    return n.models.includes(target);
  });
}

export function resolveRelationNode(
  allNodes: TrackrNode[] | ReadonlyMap<number, TrackrNode>,
  rawVal: PropValue | undefined,
): TrackrNode | null {
  if (rawVal === undefined || rawVal === "" || rawVal === false) return null;
  const id = Number(rawVal);
  if (!Number.isFinite(id) || id <= 0) return null;
  if (allNodes instanceof Map) return allNodes.get(id) ?? null;
  return (allNodes as TrackrNode[]).find((n) => n.id === id) ?? null;
}

/**
 * Page titles linked from `md`: `[[Page]]`, `[[Page|Alias]]`, `[[Page#Heading]]` and
 * `[[Page#^block]]` all count as links to "Page"; same-page `[[#Heading]]` refs are skipped.
 */
export function extractWikilinks(md: string): string[] {
  const out: string[] = [];
  const regex = /\[\[([^\[\]|\n]+)(?:\|[^\]\n]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(md)) !== null) {
    const page = parseWikilinkRef(m[1]).page;
    if (page) out.push(page);
  }
  return out;
}

export interface BacklinkEntry {
  node: TrackrNode;
  via: "wikilink" | "relation";
  detail: string;
}

const nodeTitleSetCache = new WeakMap<readonly TrackrNode[], Set<string>>();
const nodeTitleMapCache = new WeakMap<readonly TrackrNode[], Map<string, TrackrNode>>();
const nodeByIdMapCache = new WeakMap<readonly TrackrNode[], Map<number, TrackrNode>>();

/** O(1) cached map from node.id -> TrackrNode, shared across all collections on a page. */
export function getNodeByIdMap(
  allNodes: readonly TrackrNode[] | undefined,
): Map<number, TrackrNode> {
  if (!allNodes || allNodes.length === 0) return new Map();
  let cached = nodeByIdMapCache.get(allNodes);
  if (!cached) {
    cached = new Map<number, TrackrNode>();
    for (const n of allNodes) cached.set(n.id, n);
    nodeByIdMapCache.set(allNodes, cached);
  }
  return cached;
}

/** O(1) cached set of lowercased non-template node titles, shared across all cells & editors. */
export function getNodeTitleSet(allNodes: readonly TrackrNode[] | undefined): Set<string> {
  if (!allNodes || allNodes.length === 0) return new Set();
  let cached = nodeTitleSetCache.get(allNodes);
  if (!cached) {
    cached = new Set<string>();
    for (const n of allNodes) {
      if (isTemplateNode(n)) continue;
      cached.add(n.title.trim().toLowerCase());
    }
    nodeTitleSetCache.set(allNodes, cached);
  }
  return cached;
}

/** O(1) cached map from lowercased non-template node title -> TrackrNode. */
export function getNodeTitleMap(
  allNodes: readonly TrackrNode[] | undefined,
): Map<string, TrackrNode> {
  if (!allNodes || allNodes.length === 0) return new Map();
  let cached = nodeTitleMapCache.get(allNodes);
  if (!cached) {
    cached = new Map<string, TrackrNode>();
    for (const n of allNodes) {
      if (isTemplateNode(n)) continue;
      const key = n.title.trim().toLowerCase();
      if (key && !cached.has(key)) cached.set(key, n);
    }
    nodeTitleMapCache.set(allNodes, cached);
  }
  return cached;
}

type WikilinkBacklinkIndex = Map<string, { node: TrackrNode; propKey: string | null }[]>;
const wikilinkBacklinkIndexCache = new WeakMap<readonly TrackrNode[], WikilinkBacklinkIndex>();

function getWikilinkBacklinkIndex(allNodes: readonly TrackrNode[]): WikilinkBacklinkIndex {
  let index = wikilinkBacklinkIndexCache.get(allNodes);
  if (index) return index;
  index = new Map();
  const push = (targetLow: string, node: TrackrNode, propKey: string | null) => {
    let list = index!.get(targetLow);
    if (!list) {
      list = [];
      index!.set(targetLow, list);
    }
    list.push({ node, propKey });
  };
  for (const n of allNodes) {
    if (n.body_md && n.body_md.includes("[[")) {
      const seenBody = new Set<string>();
      for (const l of extractWikilinks(n.body_md)) {
        const low = l.toLowerCase();
        if (!seenBody.has(low)) {
          seenBody.add(low);
          push(low, n, null);
        }
      }
    }
    const propsObj = n.props;
    if (propsObj) {
      for (const [k, v] of Object.entries(propsObj)) {
        if (k.startsWith("_") || typeof v !== "string" || !v.includes("[[")) continue;
        const seenProp = new Set<string>();
        for (const l of extractWikilinks(v)) {
          const low = l.toLowerCase();
          if (!seenProp.has(low)) {
            seenProp.add(low);
            push(low, n, k);
          }
        }
      }
    }
  }
  wikilinkBacklinkIndexCache.set(allNodes, index);
  return index;
}

export function computeBacklinks(
  target: TrackrNode,
  allNodes: TrackrNode[],
  formsByModel: Record<string, ModelForm>,
): BacklinkEntry[] {
  const out: BacklinkEntry[] = [];
  const targetTitleLower = target.title.trim().toLowerCase();

  // 1. O(1) lookup of body & property wikilink mentions from cached reverse index
  if (targetTitleLower) {
    const hits = getWikilinkBacklinkIndex(allNodes).get(targetTitleLower);
    if (hits) {
      for (const h of hits) {
        if (h.node.id === target.id) continue;
        out.push({
          node: h.node,
          via: "wikilink",
          detail: h.propKey ? `${h.propKey}: [[${target.title}]]` : `[[${target.title}]]`,
        });
      }
    }
  }

  // 2. Typed Model relation fields pointing to target.id (fast skip when no models have relation fields)
  const relFieldsByModel = new Map<string, string[]>();
  for (const [mName, form] of Object.entries(formsByModel)) {
    const rels = form.fields.filter((f) => Boolean(relationTargetOf(f))).map((f) => f.name);
    if (rels.length > 0) relFieldsByModel.set(mName, rels);
  }
  if (relFieldsByModel.size > 0) {
    for (const n of allNodes) {
      if (n.id === target.id || n.models.length === 0) continue;
      for (const mName of n.models) {
        const rels = relFieldsByModel.get(mName);
        if (!rels) continue;
        for (const fName of rels) {
          const val = n.props[fName];
          if (val !== undefined && Number(val) === target.id) {
            out.push({ node: n, via: "relation", detail: `${mName}.${fName}` });
          }
        }
      }
    }
  }

  return out;
}

interface DateRangeValue {
  start: string;
  end: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse a single ISO date ("2026-12-10") or date range ("2026-12-10 -> 2026-12-14"). */
export function parseDateRange(raw: unknown): DateRangeValue | null {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const rangeMatch = s.match(
    /^(\d{4}-\d{2}-\d{2})(?:\s*(?:->|→|\.\.|\/)\s*(\d{4}-\d{2}-\d{2}))?/,
  );
  if (!rangeMatch) return null;
  const start = rangeMatch[1];
  const end = rangeMatch[2] && rangeMatch[2] >= start ? rangeMatch[2] : "";
  return { start, end };
}

/** Serialize start + optional end date back into a property string. */
export function formatDateRangeValue(start: string, end?: string): string {
  const s = (start || "").trim();
  if (!ISO_DATE_RE.test(s)) return "";
  const e = (end || "").trim();
  if (!e || !ISO_DATE_RE.test(e) || e <= s) return s;
  return `${s} -> ${e}`;
}

/** Pretty display string for table cells, chips, and badges. */
export function formatDateRangeDisplay(raw: unknown): string {
  const parsed = parseDateRange(raw);
  if (!parsed) return raw !== undefined && raw !== null ? String(raw) : "";
  return parsed.end ? `${parsed.start} → ${parsed.end}` : parsed.start;
}

export interface Attachment {
  id: number;
  workspace_id: number;
  node_id: number | null;
  hash: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  url: string;
  created_at: string;
}

export function isImageMime(mime: string, filename = ""): boolean {
  const m = (mime || "").toLowerCase();
  if (m.startsWith("image/")) return true;
  const f = (filename || "").toLowerCase();
  return /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(f);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function resolveBlobUrl(baseUrl: string | undefined, url: string): string {
  const trimmed = (url || "").trim();
  if (!trimmed) return "";
  if (/^(https?:|data:|blob:)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/api/v1/blobs/")) {
    const cleanBase = (baseUrl || "").replace(/\/+$/, "");
    return cleanBase ? `${cleanBase}${trimmed}` : trimmed;
  }
  return trimmed;
}

/** A file a step stored (generate_report): an attachment, served at `url`. */
export interface AutomationRunFile {
  id: number;
  url: string;
  filename: string;
  mime: string;
  size: number;
}

export interface AutomationRunStep {
  kind: string;
  ok: boolean;
  message: string;
  file?: AutomationRunFile;
}

/** One recorded automation run (server-side history). */
export interface AutomationRun {
  id: number;
  automation_id: number;
  automation_name: string;
  trigger: string;
  status: "ok" | "error";
  item_id: number | null;
  started_at: string;
  finished_at: string;
  summary: string;
  steps: AutomationRunStep[];
}

export interface SecretInfo {
  name: string;
  updated_at: string;
}

export class TrackrClient {
  static onMutation: ((state: "start" | "ok" | "error") => void) | null = null;

  constructor(public baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const method = (init?.method ?? "GET").toUpperCase();
    const isMutation = method !== "GET" && method !== "HEAD";
    if (isMutation) TrackrClient.onMutation?.("start");
    const headers: Record<string, string> = {};
    if (init?.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          ...headers,
          ...(init?.headers as Record<string, string> | undefined),
        },
      });
      const text = await res.text();
      if (!res.ok) {
        if (isMutation) TrackrClient.onMutation?.("error");
        try {
          const parsed = JSON.parse(text) as { error?: string };
          throw new Error(parsed.error || text || `HTTP ${res.status}`);
        } catch (e) {
          if (e instanceof Error && e.message !== text) throw e;
          throw new Error(text || `HTTP ${res.status}`);
        }
      }
      if (isMutation) TrackrClient.onMutation?.("ok");
      return JSON.parse(text) as T;
    } catch (err) {
      if (isMutation) TrackrClient.onMutation?.("error");
      throw err;
    }
  }

  meta() {
    return this.request<ServerMeta>("/api/v1/meta");
  }

  listBackups() {
    return this.request<{ directory: string; backups: BackupInfo[] }>("/api/v1/backups");
  }

  createBackup() {
    return this.request<{ backup: BackupInfo }>("/api/v1/backups", {
      method: "POST",
    });
  }

  createWorkspace(name: string, slug?: string) {
    return this.request<Workspace>("/api/v1/workspaces", {
      method: "POST",
      body: JSON.stringify({ name, slug: slug ?? "" }),
    });
  }

  renameWorkspace(wsId: number, name: string) {
    return this.request<Workspace>(`/api/v1/workspaces/${wsId}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
  }

  updateWorkspaceSettings(wsId: number, settings_dcf: string) {
    return this.request<Workspace>(`/api/v1/workspaces/${wsId}`, {
      method: "PATCH",
      body: JSON.stringify({ settings_dcf }),
    });
  }

  deleteWorkspace(wsId: number) {
    return this.request<{ deleted: boolean }>(`/api/v1/workspaces/${wsId}`, {
      method: "DELETE",
    });
  }

  listModels(wsId: number) {
    return this.request<{ models: Model[] }>(`/api/v1/workspaces/${wsId}/models`);
  }

  upsertModel(
    wsId: number,
    name: string,
    schema_dcf: string,
    scope_node_id?: number | null,
  ) {
    const payload: Record<string, unknown> = { name, schema_dcf };
    if (scope_node_id !== undefined && scope_node_id !== null && scope_node_id > 0) {
      payload.scope_node_id = scope_node_id;
    }
    return this.request<Model>(`/api/v1/workspaces/${wsId}/models`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  getModelForm(wsId: number, name: string, scope_node_id?: number | null) {
    const qs =
      scope_node_id !== undefined && scope_node_id !== null && scope_node_id > 0
        ? `?scope_node_id=${scope_node_id}`
        : "";
    return this.request<ModelForm>(
      `/api/v1/workspaces/${wsId}/models/${encodeURIComponent(name)}/form${qs}`,
    );
  }

  deleteModel(wsId: number, name: string, scope_node_id?: number | null) {
    const qs =
      scope_node_id !== undefined && scope_node_id !== null && scope_node_id > 0
        ? `?scope_node_id=${scope_node_id}`
        : "";
    return this.request<{ deleted: boolean }>(
      `/api/v1/workspaces/${wsId}/models/${encodeURIComponent(name)}${qs}`,
      { method: "DELETE" },
    );
  }

  deleteModelById(wsId: number, modelId: number) {
    return this.request<{ deleted: boolean }>(
      `/api/v1/workspaces/${wsId}/models/by-id/${modelId}`,
      { method: "DELETE" },
    );
  }

  async getBlueprint(wsId: number): Promise<string> {
    const res = await fetch(`${this.baseUrl}/api/v1/workspaces/${wsId}/blueprint.dcf`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  }

  listNodes(wsId: number) {
    return this.request<{ nodes: TrackrNode[] }>(`/api/v1/workspaces/${wsId}/nodes`);
  }

  createNode(
    wsId: number,
    input: {
      title: string;
      /** Every node is a page; "container" is an older way to ask for the layout view. */
      kind: "page" | "container" | "doc" | "item";
      parent_id?: number | null;
      body_md?: string;
      view_mode?: string;
      models?: string[];
      props?: Record<string, PropValue | null>;
    },
  ) {
    return this.request<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  getNode(wsId: number, id: number) {
    return this.request<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${id}`);
  }

  updateNode(
    wsId: number,
    id: number,
    patch: {
      title?: string;
      body_md?: string;
      view_mode?: string;
      parent_id?: number | null;
      models?: string[];
      props?: Record<string, PropValue | null>;
    },
  ) {
    return this.request<TrackrNode>(`/api/v1/workspaces/${wsId}/nodes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  }

  deleteNode(wsId: number, id: number) {
    return this.request<{ deleted: boolean }>(`/api/v1/workspaces/${wsId}/nodes/${id}`, {
      method: "DELETE",
    });
  }

  async batchDeleteNodes(wsId: number, ids: number[]): Promise<{ deleted: number }> {
    if (ids.length === 0) return { deleted: 0 };
    try {
      return await this.request<{ deleted: number }>(
        `/api/v1/workspaces/${wsId}/nodes/batch-delete`,
        {
          method: "POST",
          body: JSON.stringify({ ids }),
        },
      );
    } catch {
      // Fallback for older server binaries without /batch-delete
      for (const id of ids) {
        await this.deleteNode(wsId, id).catch(() => {});
      }
      return { deleted: ids.length };
    }
  }

  searchNodes(wsId: number, q: string, limit = 50) {
    return this.request<{ nodes: TrackrNode[] }>(
      `/api/v1/workspaces/${wsId}/search?q=${encodeURIComponent(q)}&limit=${limit}`,
    );
  }

  listEvents(wsId: number, sinceSeq = 0, limit = 100) {
    return this.request<{ events: EventRecord[] }>(
      `/api/v1/workspaces/${wsId}/events?since=${sinceSeq}&limit=${limit}`,
    );
  }

  // Blocks are read through normalizePageTile, so the app only ever sees a
  // page tile as kind "page" even when an older client stored it.
  async listAllBlocks(wsId: number) {
    const res = await this.request<{ blocks: ContainerBlock[] }>(`/api/v1/workspaces/${wsId}/blocks`);
    return { ...res, blocks: (res.blocks ?? []).map(normalizePageTile) };
  }

  async listBlocks(wsId: number, containerId: number) {
    const res = await this.request<{ blocks: ContainerBlock[] }>(
      `/api/v1/workspaces/${wsId}/containers/${containerId}/blocks`,
    );
    return { ...res, blocks: (res.blocks ?? []).map(normalizePageTile) };
  }

  upsertBlock(
    wsId: number,
    containerId: number,
    block: {
      id?: number;
      kind: string;
      config_dcf: string;
      x: number;
      y: number;
      w: number;
      h: number;
    },
  ) {
    return this.request<ContainerBlock>(
      `/api/v1/workspaces/${wsId}/containers/${containerId}/blocks`,
      {
        method: "POST",
        body: JSON.stringify(block),
      },
    ).then(normalizePageTile);
  }

  /** Moves a collection block and its rows onto a new collection page; returns the page. */
  promoteBlock(wsId: number, blockId: number) {
    return this.request<TrackrNode>(`/api/v1/workspaces/${wsId}/blocks/${blockId}/promote`, {
      method: "POST",
    });
  }

  deleteBlock(wsId: number, containerId: number, blockId: number) {
    return this.request<{ deleted: boolean }>(
      `/api/v1/workspaces/${wsId}/containers/${containerId}/blocks/${blockId}`,
      { method: "DELETE" },
    );
  }

  /** Runs an enabled automation now (Run button, palette, canvas button, form). `token`: for form / webhook automations that require one. */
  runAutomation(wsId: number, automationId: number, body: { inputs?: Record<string, string>; item_id?: number; token?: string } = {}) {
    return this.request<AutomationRun>(`/api/v1/workspaces/${wsId}/automations/${automationId}/run`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  /** Newest first. With `sinceId`: only runs after that run id, oldest first (page until a short page). */
  listAutomationRuns(wsId: number, opts: { automationId?: number; sinceId?: number; limit?: number } = {}) {
    const q = new URLSearchParams();
    if (opts.automationId) q.set("automation", String(opts.automationId));
    if (opts.sinceId !== undefined) q.set("since", String(opts.sinceId));
    if (opts.limit) q.set("limit", String(opts.limit));
    return this.request<{ runs: AutomationRun[] }>(`/api/v1/workspaces/${wsId}/automation-runs?${q}`);
  }

  /** Secret names only: values never come back from the server. */
  listSecrets(wsId: number) {
    return this.request<{ secrets: SecretInfo[] }>(`/api/v1/workspaces/${wsId}/secrets`);
  }

  /** `onlyIfNew`: never replace; fails ("…another value") when the name already holds a different value. */
  setSecret(wsId: number, name: string, value: string, opts: { onlyIfNew?: boolean } = {}) {
    return this.request<{ ok: boolean }>(`/api/v1/workspaces/${wsId}/secrets/${encodeURIComponent(name)}`, {
      method: "PUT",
      body: JSON.stringify(opts.onlyIfNew ? { value, only_if_new: true } : { value }),
    });
  }

  deleteSecret(wsId: number, name: string) {
    return this.request<{ ok: boolean }>(`/api/v1/workspaces/${wsId}/secrets/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
  }

  async uploadBlob(
    wsId: number,
    file: File | Blob,
    filename?: string,
    nodeId?: number | null,
  ): Promise<{ attachment: Attachment }> {
    const name =
      filename ||
      (file instanceof File && file.name ? file.name : "pasted-image.png");
    const params = new URLSearchParams();
    params.set("filename", name);
    if (nodeId !== undefined && nodeId !== null && nodeId > 0) {
      params.set("node_id", String(nodeId));
    }
    const contentType = file.type || "application/octet-stream";
    const res = await fetch(
      `${this.baseUrl}/api/v1/workspaces/${wsId}/blobs?${params.toString()}`,
      {
        method: "POST",
        headers: {
          "Content-Type": contentType,
        },
        body: file,
      },
    );
    const text = await res.text();
    if (!res.ok) {
      try {
        const parsed = JSON.parse(text) as { error?: string };
        throw new Error(parsed.error || text || `HTTP ${res.status}`);
      } catch (e) {
        if (e instanceof Error && e.message !== text) throw e;
        throw new Error(text || `HTTP ${res.status}`);
      }
    }
    return JSON.parse(text) as { attachment: Attachment };
  }

  listAttachments(wsId: number, nodeId?: number | null) {
    const q =
      nodeId !== undefined && nodeId !== null && nodeId > 0
        ? `?node_id=${nodeId}`
        : "";
    return this.request<{ attachments: Attachment[] }>(
      `/api/v1/workspaces/${wsId}/blobs${q}`,
    );
  }

  deleteAttachment(wsId: number, attachmentId: number) {
    return this.request<{ deleted: boolean }>(
      `/api/v1/workspaces/${wsId}/blobs/${attachmentId}`,
      { method: "DELETE" },
    );
  }
}
