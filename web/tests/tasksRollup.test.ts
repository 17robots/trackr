import { describe, expect, test } from "bun:test";
import type { FormField, ModelForm, PageBlock, SavedBaseView, TrackrNode } from "../src/api";
import { matchesFilters } from "../src/collectionEngine";
import { inferQuickAddProps } from "../src/collection/collectionHelpers";
import { fixedClock } from "../src/filterEval";
import { compileFilterScript, filtersToScript } from "../src/formulas";
import {
  appendMarkdownTask,
  evaluateMetricWidget,
  evaluateQueryWidget,
  evaluateTasksWidget,
  extractPageTasks,
} from "../src/dashboard/dashboardEngine";

function mkNode(over: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "text",
    updated_at: "2026-03-31T10:00:00Z",
    models: [],
    props: {},
    ...over,
  };
}

function mkBlock(over: Partial<PageBlock> & { id: number; container_id: number; kind: string }): PageBlock {
  return {
    workspace_id: 1,
    config_dcf: "",
    ...over,
  };
}

// 2026-03-31 10:00 UTC (Tuesday)
const TUE_CLOCK = fixedClock(1774951200, 0);

describe("Generalized Task Rollup & Dashboard Scope Engine", () => {
  const calendarPage = mkNode({
    id: 10,
    title: "My Day Calendar",
    view_mode: "collection",
    props: { _sidebar_hidden: "true" },
  });
  const calendarBlock = mkBlock({
    id: 100,
    container_id: 10,
    kind: "collection",
    config_dcf: "title = My Day Calendar\nscope = local\ncollection_tag = col_cal",
  });
  const todayPage = mkNode({
    id: 20,
    title: "Today",
    body_md: ":::trackr-embed 200:::\n\n- [ ] Call dentist\n- [x] Drink water\n",
  });
  const scratchpadPage = mkNode({
    id: 30,
    title: "Quick Inbox",
    props: { _sidebar_hidden: "true" },
    body_md: "- [ ] Review PR #42\n",
  });
  const standupRecurring = mkNode({
    id: 101,
    parent_id: 10,
    title: "Morning Standup",
    props: { _collection: "col_cal", Date: "2026-03-02", Recurrence: "weekdays" },
    body_md: "## Prep\n- [ ] Share blocker update\n```md\n- [ ] Not a real task\n```\n",
  });
  const clientCallToday = mkNode({
    id: 102,
    parent_id: 10,
    title: "Client Sync",
    props: { _collection: "col_cal", Date: "2026-03-31" },
    body_md: "- [ ] Send agenda\n- [x] Book room\n",
  });
  const tomorrowItem = mkNode({
    id: 103,
    parent_id: 10,
    title: "Tomorrow Planning",
    props: { _collection: "col_cal", Date: "2026-04-01" },
    body_md: "- [ ] Draft roadmap\n",
  });
  const subPage = mkNode({
    id: 21,
    parent_id: 20,
    title: "Notes under Today",
    body_md: "- [ ] Follow up with Sarah\n",
  });

  const allNodes = [
    calendarPage,
    todayPage,
    scratchpadPage,
    standupRecurring,
    clientCallToday,
    tomorrowItem,
    subPage,
  ];
  const allBlocks = [calendarBlock];

  test("pulls tasks from a hidden collection filtered by Date is_today including recurring items", () => {
    const res = evaluateTasksWidget(
      allNodes,
      {
        scope: "custom",
        source_collections: "100",
        filter_field: "Date",
        filter_op: "is_today",
      },
      { allBlocks, hostNodeId: 20, clock: TUE_CLOCK },
    );

    expect(res.sourcePages.map((n) => n.id)).toEqual([101, 102]);
    expect(res.openCount).toBe(2);
    expect(res.completedCount).toBe(1);
    expect(res.tasks.map((t) => t.text)).toEqual(["Share blocker update", "Send agenda"]);
    expect(res.tasks[0].heading).toBe("Prep");
  });

  test("combines source_collections with include_self and quick_add_node_id without filtering them out", () => {
    const res = evaluateTasksWidget(
      allNodes,
      {
        scope: "custom",
        source_collections: "100",
        filter_field: "Date",
        filter_op: "is_today",
        include_self: "true",
        quick_add_node_id: "30",
      },
      { allBlocks, hostNodeId: 20, clock: TUE_CLOCK },
    );

    expect(res.matchedPages.map((n) => n.id)).toEqual([20, 30, 101, 102]);
    expect(res.openCount).toBe(4);
    expect(res.completedCount).toBe(2);
    expect(res.tasks.map((t) => t.text)).toEqual([
      "Call dentist",
      "Review PR #42",
      "Share blocker update",
      "Send agenda",
    ]);
  });

  test("showCompletedOverride and live search filter work cleanly", () => {
    const withDone = evaluateTasksWidget(
      allNodes,
      {
        scope: "custom",
        source_collections: "100",
        filter_field: "Date",
        filter_op: "is_today",
      },
      { allBlocks, hostNodeId: 20, clock: TUE_CLOCK, showCompletedOverride: true },
    );
    expect(withDone.tasks.length).toBe(3);
    expect(withDone.tasks.some((t) => t.text === "Book room" && t.checked)).toBe(true);

    const filtered = evaluateTasksWidget(
      allNodes,
      {
        scope: "custom",
        source_collections: "100",
        filter_field: "Date",
        filter_op: "is_today",
      },
      { allBlocks, hostNodeId: 20, clock: TUE_CLOCK, extraQuery: "agenda" },
    );
    expect(filtered.tasks.map((t) => t.text)).toEqual(["Send agenda"]);
  });

  test("subtree scope with include_self works for general project/hub pages", () => {
    const res = evaluateTasksWidget(
      allNodes,
      { scope: "subtree", include_self: "true" },
      { allBlocks, hostNodeId: 20, clock: TUE_CLOCK },
    );
    expect(res.tasks.map((t) => t.text)).toEqual(["Call dentist", "Follow up with Sarah"]);
  });

  test("Metric and Query widgets also resolve source_collections with recurrence-aware is_today", () => {
    const metric = evaluateMetricWidget(
      allNodes,
      {
        metric: "count",
        source_collections: "100",
        filter_field: "Date",
        filter_op: "is_today",
      },
      { allBlocks, hostNodeId: 20, clock: TUE_CLOCK },
    );
    expect(metric.count).toBe(2);

    const query = evaluateQueryWidget(
      allNodes,
      {
        source_collections: "100",
        filter_field: "Date",
        filter_op: "this_week",
        sort: "title_asc",
      },
      "",
      { allBlocks, hostNodeId: 20, clock: TUE_CLOCK },
    );
    expect(query.items.map((n) => n.id)).toEqual([102, 101, 103]);
  });

  test("extractPageTasks ignores code fences and block markers", () => {
    const node = mkNode({
      id: 99,
      title: "Mixed",
      body_md: ":::trackr-embed 1:::\n- [ ] Real task\n~~~\n- [ ] Fenced\n~~~\n- [x] Done task\n",
    });
    const tasks = extractPageTasks(node, true);
    expect(tasks.map((t) => ({ text: t.text, checked: t.checked, lineIdx: t.lineIdx }))).toEqual([
      { text: "Real task", checked: false, lineIdx: 1 },
      { text: "Done task", checked: true, lineIdx: 5 },
    ]);
  });

  test("appendMarkdownTask appends cleanly to empty, checklist, prose, and embed bodies", () => {
    expect(appendMarkdownTask("", "Buy milk")).toBe("- [ ] Buy milk");
    expect(appendMarkdownTask("- [ ] First", "Second")).toBe("- [ ] First\n- [ ] Second");
    expect(appendMarkdownTask("- [ ] First\n", "Second")).toBe("- [ ] First\n- [ ] Second\n");
    expect(appendMarkdownTask(":::trackr-embed 5:::\n", "After embed")).toBe(
      ":::trackr-embed 5:::\n\n- [ ] After embed\n",
    );
    expect(appendMarkdownTask("Some notes", "Action item")).toBe("Some notes\n\n- [ ] Action item");
  });

  test("{{self}} contextual filters match single relations, multi-relations, text fields, and dashboard widgets", () => {
    const projectAlpha = mkNode({ id: 50, title: "Project Alpha" });
    const projectBeta = mkNode({ id: 51, title: "Project Beta" });
    const meeting1 = mkNode({
      id: 60,
      parent_id: 10,
      title: "Alpha Kickoff",
      props: { _collection: "col_cal", Project: "50", Status: "Active" },
      body_md: "- [ ] Confirm Alpha scope\n",
    });
    const meetingMulti = mkNode({
      id: 61,
      parent_id: 10,
      title: "Cross-Project Sync",
      props: { _collection: "col_cal", Project: "50,51", Status: "Active" },
      body_md: "- [ ] Align Alpha and Beta milestones\n",
    });
    const meetingBeta = mkNode({
      id: 62,
      parent_id: 10,
      title: "Beta Retro",
      props: { _collection: "col_cal", Project: "51", Status: "Active" },
      body_md: "- [ ] Archive Beta notes\n",
    });
    const textLinked = mkNode({
      id: 63,
      parent_id: 10,
      title: "Loose Note",
      props: { _collection: "col_cal", Project: "Project Alpha" },
    });

    const relField: FormField = {
      name: "Project",
      widget: "relation",
      relation_model: "Project",
      dcf_type: "string",
      format: "relation:Project",
      required: false,
      default: "",
      choices: [],
      doc: "",
      min: "",
      max: "",
    };
    const form: ModelForm = { model: "Meeting", version: 1, fields: [relField] };
    const pool = [calendarPage, projectAlpha, projectBeta, meeting1, meetingMulti, meetingBeta, textLinked];
    const selfFilter = [{ field: "Project", op: "is" as const, value: "{{self}}" }];

    expect(
      matchesFilters(meeting1, selfFilter, pool, form, undefined, TUE_CLOCK, undefined, "", projectAlpha),
    ).toBe(true);
    expect(
      matchesFilters(meetingMulti, selfFilter, pool, form, undefined, TUE_CLOCK, undefined, "", projectAlpha),
    ).toBe(true);
    expect(
      matchesFilters(meetingBeta, selfFilter, pool, form, undefined, TUE_CLOCK, undefined, "", projectAlpha),
    ).toBe(false);
    expect(
      matchesFilters(textLinked, selfFilter, pool, undefined, undefined, TUE_CLOCK, undefined, "", projectAlpha),
    ).toBe(true);
    // Without a host page, {{self}} does not match everything.
    expect(
      matchesFilters(meeting1, selfFilter, pool, form, undefined, TUE_CLOCK, undefined, "", null),
    ).toBe(false);

    // Dashboard TasksBlock scoped to a collection filtered by Project is {{self}}
    const rolled = evaluateTasksWidget(
      pool,
      {
        scope: "custom",
        source_collections: "100",
        filter_field: "Project",
        filter_op: "is",
        filter_value: "{{self}}",
      },
      { allBlocks, hostNodeId: 50, clock: TUE_CLOCK },
    );
    expect(rolled.tasks.map((t) => t.text)).toEqual([
      "Confirm Alpha scope",
      "Align Alpha and Beta milestones",
    ]);
  });

  test("inferQuickAddProps auto-fills {{self}} relation IDs, {{user}}, and is_today dates (and skips OR branches)", () => {
    const relField: FormField = {
      name: "Project",
      widget: "relation",
      relation_model: "Project",
      dcf_type: "string",
      format: "relation:Project",
      required: false,
      default: "",
      choices: [],
      doc: "",
      min: "",
      max: "",
    };
    const dateField: FormField = {
      name: "Date",
      widget: "date",
      dcf_type: "string",
      format: "date",
      required: false,
      default: "",
      choices: [],
      doc: "",
      min: "",
      max: "",
    };
    const fields = [relField, dateField];
    const fieldByCol = (col: string) => fields.find((f) => f.name === col);
    const view: SavedBaseView = {
      id: "v1",
      name: "Today for Project",
      type: "list",
      sortField: "title",
      sortDir: "asc",
      filters: [
        { id: "f1", field: "Project", op: "is", value: "{{self}}" },
        { id: "f2", field: "Owner", op: "is", value: "{{user}}" },
        { id: "f3", field: "Date", op: "is_today_or_overdue", value: "" },
      ],
    };

    const inferred = inferQuickAddProps({
      fields,
      fieldByCol,
      view,
      defaultDateField: "Date",
      today: "2026-03-31",
      currentUsername: "alice",
      hostNode: { id: 50, title: "Project Alpha" },
    });
    expect(inferred).toEqual({
      Project: "50",
      Owner: "alice",
      Date: "2026-03-31",
    });

    // When a view uses OR branches, quick-add does not over-constrain new rows with conflicting branches.
    const orView: SavedBaseView = {
      ...view,
      filters: [
        { id: "f1", field: "Date", op: "is_today", value: "" },
        { id: "f2", field: "Date", op: "is_overdue", value: "", join: "or" },
      ],
    };
    const orInferred = inferQuickAddProps({
      fields,
      fieldByCol,
      view: orView,
      defaultDateField: "Date",
      today: "2026-03-31",
    });
    expect(orInferred).toEqual({});
  });

  test("filtersToScript and compileFilterScript support OR joins, is_any_of, and self()", () => {
    const script = filtersToScript([
      { id: "1", field: "Date", op: "is_today", value: "" },
      { id: "2", field: "Date", op: "is_overdue", value: "", join: "or" },
      { id: "3", field: "Done", op: "is", value: "false" },
    ]);
    expect(script).toBe('is_today(Date) || (is_overdue(Date) && Done == "false")');

    const selfScript = compileFilterScript("Project == self()");
    expect(selfScript.ok).toBe(true);
    if (selfScript.ok) {
      const n = mkNode({ id: 70, title: "Task", props: { Project: "Apollo" } });
      expect(selfScript.test(n, { hostNode: { id: 1, title: "Apollo" } })).toBe(true);
      expect(selfScript.test(n, { hostNode: { id: 2, title: "Gemini" } })).toBe(false);
    }
  });
});
