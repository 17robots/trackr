import type { CollectionFieldSpec } from "./fields";
import { isTrashedNode, type PropValue, type SavedBaseView, type TrackrNode } from "./types";

// Templates. A template is a page marked _page_template = "true": a new page
// from it takes its title, view, body, props and blocks. A row template is a
// template page scoped to one collection by _template_collection (the
// collection block's id); a page from it is a row of that collection.
// Built-in templates are the same starting points defined here in code: text
// pages, pages with a starter set of blocks, and collection pages.

/** A row template a built-in collection starts with; it becomes a template page scoped to the collection. */
export interface BuiltinRowTemplate {
  name: string;
  icon: string;
  props: Record<string, PropValue>;
  body_md: string;
}

/** A collection a built-in template starts with: its properties, views and row templates. */
export interface BuiltinCollection {
  fields: CollectionFieldSpec[];
  views?: SavedBaseView[];
  openIn?: "center" | "side" | "full";
  rowTemplates?: BuiltinRowTemplate[];
}

/** A child collection page created alongside a built-in template (e.g., sidebar-hidden backing collection). */
export interface BuiltinBackingCollection {
  ref: string;
  title: string;
  sidebarHidden?: boolean;
  collection: BuiltinCollection;
}

/** A block a built-in text template starts with, one full-width row each, in order. */
export type BuiltinBlock =
  | {
      kind: "collection";
      title: string;
      ref?: string;
      collection?: BuiltinCollection;
      /** Reference to a backingCollection or earlier collection block to render as a linked view. */
      sourceRef?: string;
      views?: SavedBaseView[];
      openIn?: "center" | "side" | "full";
    }
  | { kind: "page"; title: string; body_md: string }
  | { kind: "button"; label: string; action: "create" | "daily" }
  | { kind: "tasks"; title: string; sourceRef?: string; config?: Record<string, string> }
  | { kind: "form"; title: string; targetRef?: string; config?: Record<string, string> }
  | { kind: "metric"; title: string; sourceRef?: string; config?: Record<string, string> }
  | { kind: "query"; title: string; sourceRef?: string; config?: Record<string, string> };

export interface BuiltinTemplate {
  id: string;
  name: string;
  icon: string;
  description: string;
  /** A collection template's page is the collection: `collection` holds its setup. */
  view: "text" | "collection";
  /** New pages are titled this plus the date. */
  titlePrefix?: string;
  /** Fixed default title for standing hub pages (without appending a date). */
  defaultTitle?: string;
  body_md: string;
  backingCollections?: BuiltinBackingCollection[];
  blocks?: BuiltinBlock[];
  collection?: BuiltinCollection;
}

/** The built-in Tasks collection; the quick Tasks block uses it too. */
export const BUILTIN_TASKS: BuiltinCollection = {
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
  rowTemplates: [
    {
      name: "Bug Report",
      icon: "!",
      props: { Status: "Todo", Priority: "High" },
      body_md: "## Summary\n\n## Steps to Reproduce\n1. \n2. \n\n## Expected vs Actual\n- ",
    },
    {
      name: "Feature Task",
      icon: "✦",
      props: { Status: "Todo", Priority: "Medium" },
      body_md: "## Goal\n\n## Checklist\n- [ ] Design\n- [ ] Implement\n- [ ] Verify",
    },
  ],
};

const PROJECTS: BuiltinCollection = {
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
  rowTemplates: [
    {
      name: "Project Brief",
      icon: "⊞",
      props: { Stage: "Planning" },
      body_md: "## Overview\n\n## Goals\n- \n\n## Milestones\n- [ ] Kickoff\n- [ ] Launch\n\n## Notes\n",
    },
  ],
};

const READING: BuiltinCollection = {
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
  rowTemplates: [
    {
      name: "Book Notes",
      icon: "≡",
      props: { Status: "Reading" },
      body_md: "## Key Takeaways\n- \n\n## Favorite Quotes\n> \n\n## Reflections\n",
    },
  ],
};

const CRM: BuiltinCollection = {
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
};

const WIKI_NOTES: BuiltinCollection = {
  openIn: "full",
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
  rowTemplates: [
    {
      name: "Meeting Notes",
      icon: "◷",
      props: { Category: "Meeting" },
      body_md: "## Agenda\n- \n\n## Notes\n- \n\n## Action Items\n- [ ] ",
    },
  ],
};

const CHARACTERS: BuiltinCollection = {
  openIn: "full",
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
  rowTemplates: [
    {
      name: "Character Sheet",
      icon: "◉",
      props: { Status: "Alive" },
      body_md: "## Appearance\n\n## Personality & Motivation\n- \n\n## Backstory\n\n## Relationships\n- ",
    },
  ],
};

const MY_DAY_CALENDAR: BuiltinCollection = {
  openIn: "side",
  fields: [
    { name: "Date", type: "date", defaultValue: "today" },
    {
      name: "Recurrence",
      type: "select",
      choices: ["None", "Daily", "Weekdays", "Weekly", "Monthly"],
      choiceColors: {
        None: "gray",
        Daily: "blue",
        Weekdays: "purple",
        Weekly: "green",
        Monthly: "orange",
      },
      defaultValue: "None",
    },
    {
      name: "Status",
      type: "select",
      choices: ["Planned", "In Progress", "Done"],
      choiceColors: { Planned: "gray", "In Progress": "blue", Done: "green" },
      defaultValue: "Planned",
    },
    {
      name: "Category",
      type: "select",
      choices: ["Focus", "Meeting", "Routine", "Errand"],
      choiceColors: { Focus: "purple", Meeting: "blue", Routine: "green", Errand: "orange" },
    },
  ],
  views: [
    {
      id: "v_cal",
      name: "Calendar",
      type: "calendar",
      filters: [],
      sortField: "Date",
      sortDir: "asc",
      dateField: "Date",
    },
    {
      id: "default",
      name: "All Items",
      type: "table",
      filters: [],
      sortField: "Date",
      sortDir: "desc",
    },
  ],
  rowTemplates: [
    {
      name: "Daily Item",
      icon: "◷",
      props: { Status: "Planned" },
      body_md: "## Checklist\n- [ ] \n\n## Notes\n",
    },
  ],
};

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    id: "builtin_my_day_hub",
    name: "My Day Hub",
    icon: "☀",
    description: "Standing daily hub: sidebar-hidden calendar collection filtered to today, live task rollup, and 1-click capture form",
    view: "text",
    defaultTitle: "My Day",
    body_md: "## Scratchpad & Notes\n\n",
    backingCollections: [
      {
        ref: "my_day_cal",
        title: "My Day Calendar",
        sidebarHidden: true,
        collection: MY_DAY_CALENDAR,
      },
    ],
    blocks: [
      {
        kind: "tasks",
        title: "Today's To-Dos",
        sourceRef: "my_day_cal",
        config: {
          scope: "custom",
          filter_field: "Date",
          filter_op: "is_today",
          include_self: "true",
          quick_add: "true",
          group_by: "page",
          task_sort: "due_asc",
        },
      },
      {
        kind: "collection",
        title: "Today's Items",
        sourceRef: "my_day_cal",
        openIn: "side",
        views: [
          {
            id: "v_today",
            name: "Today",
            type: "table",
            filters: [{ id: "f_today", field: "Date", op: "is_today", value: "" }],
            sortField: "title",
            sortDir: "asc",
            locked: true,
          },
          {
            id: "v_cal",
            name: "Calendar",
            type: "calendar",
            filters: [],
            sortField: "Date",
            sortDir: "asc",
            dateField: "Date",
          },
          {
            id: "v_all",
            name: "All Items",
            type: "table",
            filters: [],
            sortField: "Date",
            sortDir: "desc",
          },
        ],
      },
      {
        kind: "form",
        title: "Quick Add to Today",
        targetRef: "my_day_cal",
        config: {
          target_kind: "collection",
          include_fields: "Date,Recurrence,Category,Status",
          include_body: "true",
          submit_label: "Add to Today",
        },
      },
    ],
  },
  {
    id: "builtin_meeting",
    name: "Meeting Notes",
    icon: "◷",
    description: "Attendees, agenda, discussion and action items",
    view: "text",
    titlePrefix: "Meeting — ",
    body_md: "## Attendees\n- \n\n## Agenda\n- \n\n## Discussion\n- \n\n## Action Items\n- [ ] ",
  },
  {
    id: "builtin_daily",
    name: "Daily Note",
    icon: "✦",
    description: "Top priorities, notes and a wrap-up",
    view: "text",
    titlePrefix: "Daily — ",
    body_md: "## Top Priorities\n- [ ] \n- [ ] \n- [ ] \n\n## Notes & Scratchpad\n\n## Wrap-Up\n- ",
  },
  {
    id: "builtin_brief",
    name: "Project Brief",
    icon: "⊞",
    description: "Problem, goals, plan and open questions",
    view: "text",
    titlePrefix: "Brief: ",
    body_md: "## Problem & Context\n\n## Goals\n- \n\n## Plan\n1. \n\n## Open Questions\n- ",
  },
  {
    id: "builtin_decision",
    name: "Decision Doc",
    icon: "◇",
    description: "Context, options, decision and consequences",
    view: "text",
    titlePrefix: "Decision: ",
    body_md: "## Context\n\n## Options Considered\n1. **Option A** — \n2. **Option B** — \n\n## Decision\n\n## Consequences\n- ",
  },
  {
    id: "builtin_project_page",
    name: "Project Page",
    icon: "▣",
    description: "Tasks board + table, action button, and project brief note",
    view: "text",
    body_md: "",
    blocks: [
      { kind: "button", label: "＋ New Task", action: "create" },
      { kind: "collection", title: "Tasks", collection: BUILTIN_TASKS, openIn: "center" },
      { kind: "page", title: "Project Brief", body_md: "## Goals\n- [ ] Define milestones\n- [ ] Ship v1\n\n## Key Links & Notes\n" },
    ],
  },
  {
    id: "builtin_personal_hq",
    name: "Personal HQ",
    icon: "✦",
    description: "Today's Note button, priorities tracker, and daily focus checklist",
    view: "text",
    body_md: "",
    blocks: [
      { kind: "button", label: "◷ Open Today's Note", action: "daily" },
      { kind: "page", title: "Daily Focus", body_md: "## Top 3 Today\n- [ ] \n- [ ] \n- [ ] \n" },
      { kind: "collection", title: "Priorities", collection: BUILTIN_TASKS, openIn: "center" },
    ],
  },
  {
    id: "builtin_wiki_world",
    name: "Wiki / World",
    icon: "¶",
    description: "Full-page entries collection and index note",
    view: "text",
    body_md: "",
    blocks: [
      {
        kind: "page",
        title: "Index & Overview",
        body_md: "Welcome to your Wiki. Type `[[` to link entries or `/` to insert callouts, tables, and templates.\n",
      },
      { kind: "collection", title: "Entries", collection: CHARACTERS, openIn: "full" },
    ],
  },
  {
    id: "builtin_crm_pipeline",
    name: "CRM Pipeline",
    icon: "@",
    description: "Contacts & deals board, quick-add button, and outreach playbook",
    view: "text",
    body_md: "",
    blocks: [
      { kind: "button", label: "＋ New Lead", action: "create" },
      { kind: "collection", title: "Pipeline", collection: CRM, openIn: "side" },
      { kind: "page", title: "Outreach Playbook", body_md: "## Follow-up Cadence\n- [ ] Day 1: Intro note\n- [ ] Day 4: Check-in\n" },
    ],
  },
  { id: "builtin_tasks", name: "Tasks", icon: "✓", description: "Status, Priority, Due date, Done + Table & Board views", view: "collection", body_md: "", collection: BUILTIN_TASKS },
  { id: "builtin_projects", name: "Projects", icon: "↗", description: "Stage, Priority, Target Date, Tags + Board & Timeline", view: "collection", body_md: "", collection: PROJECTS },
  { id: "builtin_reading", name: "Reading List", icon: "≡", description: "Status, Author, Rating, Link, Tags", view: "collection", body_md: "", collection: READING },
  { id: "builtin_crm", name: "CRM", icon: "◉", description: "Stage, Company, Email, Website, Last Contact", view: "collection", body_md: "", collection: CRM },
  { id: "builtin_wiki", name: "Notes / Wiki", icon: "¶", description: "Markdown pages with Category, Tags & Updated date", view: "collection", body_md: "", collection: WIKI_NOTES },
  { id: "builtin_characters", name: "Characters", icon: "◇", description: "Character sheets with Role, Faction, Status & Tags", view: "collection", body_md: "", collection: CHARACTERS },
];

/** One entry of the template list: a page inside the workspace's Templates folder. */
export interface PageTemplate {
  id: string;
  name: string;
  icon: string;
  body_md: string;
  props?: Record<string, PropValue>;
  view?: string;
  /** Models attached to this template page. */
  models?: string[];
  /** Subfolder path inside Templates (e.g. "Work" for `Templates / Work / Meeting Note`). */
  groupPath?: string;
  /** New pages are titled this plus the date (built-in starters). */
  titlePrefix?: string;
  /** The template page. */
  nodeId?: number;
  /** Legacy row-template scope (retained only for pre-migration compatibility). */
  collectionBlockId?: number;
  /** A built-in starter preset (no longer mixed into template pickers). */
  builtin?: BuiltinTemplate;
}

/** Formats a template label with its optional subfolder prefix (`Work / Meeting Note`). */
export function formatTemplateDisplayName(tpl: Pick<PageTemplate, "name" | "groupPath">): string {
  return tpl.groupPath ? `${tpl.groupPath} / ${tpl.name}` : tpl.name;
}

/** A template a text page can take in place: drawn as text. */
export function isTextTemplate(t: PageTemplate): boolean {
  return (t.view ?? "") !== "canvas" && t.view !== "collection";
}

// Active workspace's Templates folder (`templates_node_id` in settings_dcf) and
// the O(1) set of descendant node IDs that count as templates.
let activeTemplatesFolderId: number | null = null;
let activeTemplateDescendantIds = new Set<number>();
let activeTemplateGroupPathById = new Map<number, string>();
let activeTemplatesFolderRevision = 0;
let templatesFolderTracker: (() => void) | null = null;

/**
 * Registers a reactive read hook (e.g. a SolidJS memo read) so any component
 * calling `isTemplateNode` / `isTemplatesFolderNode` both refreshes the index
 * synchronously when nodes change and subscribes to actual folder changes.
 */
export function setTemplatesFolderTracker(tracker: (() => void) | null): void {
  templatesFolderTracker = tracker;
}

function trackTemplatesFolder(): void {
  templatesFolderTracker?.();
}

export function getTemplatesFolderRevision(): number {
  trackTemplatesFolder();
  return activeTemplatesFolderRevision;
}

export function setActiveTemplatesFolder(
  folderId: number | null,
  nodes: readonly TrackrNode[],
): number {
  const nextFolderId = folderId && folderId > 0 ? folderId : null;
  const nextIds = new Set<number>();
  const nextPaths = new Map<number, string>();
  if (nextFolderId !== null) {
    const byId = new Map<number, TrackrNode>();
    for (let i = 0; i < nodes.length; i++) byId.set(nodes[i].id, nodes[i]);
    if (byId.has(nextFolderId) && !isTrashedNode(byId.get(nextFolderId)!)) {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.id === nextFolderId || isTrashedNode(n)) continue;
        let cur = n.parent_id;
        let hops = 0;
        const segments: string[] = [];
        let underTemplates = false;
        while (cur !== null && hops < 64) {
          if (cur === nextFolderId) {
            underTemplates = true;
            break;
          }
          const p = byId.get(cur);
          if (!p || isTrashedNode(p)) break;
          segments.push(p.title.trim() || "Untitled");
          cur = p.parent_id;
          hops += 1;
        }
        if (underTemplates) {
          nextIds.add(n.id);
          if (segments.length > 0) {
            segments.reverse();
            nextPaths.set(n.id, segments.join(" / "));
          }
        }
      }
    }
  }
  let changed =
    nextFolderId !== activeTemplatesFolderId ||
    nextIds.size !== activeTemplateDescendantIds.size ||
    nextPaths.size !== activeTemplateGroupPathById.size;
  if (!changed) {
    for (const id of nextIds) {
      if (!activeTemplateDescendantIds.has(id)) {
        changed = true;
        break;
      }
    }
  }
  if (!changed) {
    for (const [id, path] of nextPaths) {
      if (activeTemplateGroupPathById.get(id) !== path) {
        changed = true;
        break;
      }
    }
  }
  if (changed) {
    activeTemplatesFolderId = nextFolderId;
    activeTemplateDescendantIds = nextIds;
    activeTemplateGroupPathById = nextPaths;
    activeTemplatesFolderRevision += 1;
  }
  return activeTemplatesFolderRevision;
}

export function getActiveTemplatesFolderId(): number | null {
  trackTemplatesFolder();
  return activeTemplatesFolderId;
}

export function isTemplatesFolderNode(node: TrackrNode | number | null | undefined): boolean {
  trackTemplatesFolder();
  if (activeTemplatesFolderId === null || node == null) return false;
  const id = typeof node === "number" ? node : node.id;
  return id === activeTemplatesFolderId;
}

export function isTemplateDescendantId(nodeId: number | null | undefined): boolean {
  trackTemplatesFolder();
  if (nodeId == null) return false;
  return activeTemplateDescendantIds.has(nodeId);
}

export function isLegacyTemplateNode(node: TrackrNode): boolean {
  return String(node.props._page_template ?? "") === "true";
}

export function templateGroupPathOf(nodeId: number): string {
  trackTemplatesFolder();
  return activeTemplateGroupPathById.get(nodeId) ?? "";
}

/**
 * Input for creating a new template page. When `templatesFolderId` is given,
 * creates a regular page inside `Templates` (no hidden `_page_template` flags).
 */
export function templatePageInput(opts: {
  title: string;
  collection?: { id: number; container_id: number } | null;
  templatesFolderId?: number | null;
  body_md: string;
  props: Record<string, PropValue>;
  models?: string[];
  view_mode?: string;
}) {
  const { collection, templatesFolderId } = opts;
  if (templatesFolderId && templatesFolderId > 0) {
    const cleanProps = { ...opts.props };
    delete cleanProps._page_template;
    delete cleanProps._template_collection;
    return {
      title: opts.title,
      parent_id: templatesFolderId,
      body_md: opts.body_md,
      view_mode: opts.view_mode ?? "",
      models: opts.models ?? [],
      props: cleanProps,
      own_blocks: true,
    };
  }
  return {
    title: opts.title,
    parent_id: collection ? collection.container_id : null,
    body_md: opts.body_md,
    view_mode: opts.view_mode ?? "",
    models: opts.models ?? [],
    props: {
      ...opts.props,
      _page_template: "true",
      ...(collection ? { _template_collection: String(collection.id) } : {}),
    },
    own_blocks: true,
  };
}

export function isTemplateNode(node: TrackrNode): boolean {
  trackTemplatesFolder();
  return activeTemplateDescendantIds.has(node.id) || isLegacyTemplateNode(node);
}

/** Legacy collection scope for pre-migration row templates, or null. */
export function templateCollectionId(node: TrackrNode): number | null {
  if (!isLegacyTemplateNode(node)) return null;
  const num = Number(String(node.props._template_collection ?? "").trim());
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** Props a template keeps for itself; a page made from it never copies them. */
export const TEMPLATE_MARKER_PROPS = ["_page_template", "_template_collection", "_collection", "_trashed", "_trashed_at"];

/** A template page as an entry of the template list. */
export function templateOfNode(n: TrackrNode): PageTemplate {
  const icon = typeof n.props.icon === "string" && n.props.icon.trim() ? n.props.icon.trim() : "⊞";
  const scope = templateCollectionId(n);
  const groupPath = templateGroupPathOf(n.id);
  return {
    id: `node_${n.id}`,
    name: n.title,
    icon,
    body_md: n.body_md,
    props: n.props,
    view: n.view_mode,
    models: n.models,
    nodeId: n.id,
    ...(groupPath ? { groupPath } : {}),
    ...(scope !== null ? { collectionBlockId: scope } : {}),
  };
}

export function templateOfBuiltin(b: BuiltinTemplate): PageTemplate {
  return {
    id: b.id,
    name: b.name,
    icon: b.icon,
    body_md: b.body_md,
    view: b.view,
    ...(b.titlePrefix ? { titlePrefix: b.titlePrefix } : {}),
    builtin: b,
  };
}

/**
 * Every template in the workspace: pages inside the `Templates` folder (plus
 * any unmigrated legacy `_page_template` pages). Empty parent pages inside
 * `Templates` that only exist to group child templates (e.g. `Templates / Work`)
 * are treated as folders rather than blank templates. Built-in starters are NOT
 * included here.
 */
export function templateList(
  nodes: readonly TrackrNode[],
  allBlocks?: readonly { container_id: number }[],
): PageTemplate[] {
  const liveTemplates = nodes.filter((n) => isTemplateNode(n) && !isTrashedNode(n));
  const parentHasChildren = new Set<number>();
  for (const n of liveTemplates) {
    if (n.parent_id !== null) parentHasChildren.add(n.parent_id);
  }
  const hasBlocks = new Set<number>();
  if (allBlocks) {
    for (const b of allBlocks) hasBlocks.add(b.container_id);
  }
  return liveTemplates
    .filter((n) => {
      // Skip pure grouping folders inside Templates: has children, empty body, no models, no blocks.
      if (
        parentHasChildren.has(n.id) &&
        !n.body_md.trim() &&
        n.models.length === 0 &&
        !hasBlocks.has(n.id)
      ) {
        return false;
      }
      return true;
    })
    .map(templateOfNode)
    .sort((a, b) => formatTemplateDisplayName(a).localeCompare(formatTemplateDisplayName(b), undefined, { sensitivity: "base" }));
}

/** Templates available to a collection block: every workspace template. */
export function rowTemplatesOf(blockId: number, nodes: readonly TrackrNode[]): PageTemplate[] {
  const all = templateList(nodes);
  const scopedFirst = all.filter((t) => t.collectionBlockId === blockId);
  const rest = all.filter((t) => t.collectionBlockId !== blockId);
  return [...scopedFirst, ...rest];
}

/**
 * Templates offered when creating a page or row: all workspace templates (no
 * built-in starter clutter, no hidden cross-collection exclusion).
 */
export function templatesInContext(all: readonly PageTemplate[], collectionBlockId: number | null): PageTemplate[] {
  const userOnly = all.filter((t) => !t.builtin);
  if (collectionBlockId === null) return userOnly;
  return [
    ...userOnly.filter((t) => t.collectionBlockId === collectionBlockId),
    ...userOnly.filter((t) => t.collectionBlockId !== collectionBlockId),
  ];
}
