import { encodeFlatDcf, parseFlatDcf, type CollectionFieldSpec, type CollectionItemTemplate } from "./fields";
import type { PageBlock, SavedBaseView, TrackrNode } from "./types";

// Collection presets, page templates, and saved page blueprints (kind = "template" blocks).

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

// --- Saved page blueprints ---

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

export interface PageBlocksTemplate {
  id: number;
  name: string;
  description: string;
  blocks: TemplateBlockSpec[];
}

export function parseTemplateBlock(block: PageBlock): PageBlocksTemplate | null {
  if (block.kind !== "template") return null;
  const cfg = parseFlatDcf(block.config_dcf);
  if (!cfg.template_json) return null;
  try {
    const parsed = JSON.parse(cfg.template_json) as Omit<PageBlocksTemplate, "id">;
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

export function encodeTemplateConfig(tpl: Omit<PageBlocksTemplate, "id">): string {
  return encodeFlatDcf({
    title: tpl.name,
    template_json: JSON.stringify(tpl),
  });
}
