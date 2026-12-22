import { describe, expect, test } from "bun:test";
import {
  appendRelationTarget,
  computeIncomingRelations,
  encodeFlatDcf,
  removeRelationTarget,
  type ModelForm,
  type PageBlock,
  type TrackrNode,
} from "../src/api";
import {
  buildPeriodicNoteDraft,
  isoMonthInfo,
  isoWeekInfo,
  parseIsoWeekKey,
  resolvePeriodicStepTarget,
  shiftPeriodicKey,
} from "../src/app/periodicNotes";
import {
  evaluateTasksWidget,
  expandQuickAddTaskShortcuts,
  parseTaskInlineMeta,
} from "../src/dashboard/dashboardEngine";
import { factsMatch, fixedClock } from "../src/filterEval";
import { compileFilterScript, filtersToScript } from "../src/formulas";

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
const TUE_MAR_31 = fixedClock(Date.UTC(2026, 2, 31, 10, 0, 0) / 1000, 0);
// 2026-01-05 10:00 UTC (Monday) — tests year rollover for last_month & last_week
const MON_JAN_05 = fixedClock(Date.UTC(2026, 0, 5, 10, 0, 0) / 1000, 0);

describe("Calendar-Aligned Date Filters (this_month, last_week, last_month)", () => {
  test("last_month handles January -> December year rollover", () => {
    const decItem = {
      title: "Year-End Close",
      updated_at: "2026-01-05T00:00:00Z",
      props: { Date: "2025-12-20" },
    };
    const janItem = {
      title: "Jan Kickoff",
      updated_at: "2026-01-05T00:00:00Z",
      props: { Date: "2026-01-02" },
    };
    expect(factsMatch(decItem, [{ field: "Date", op: "last_month", value: "" }], MON_JAN_05)).toBe(true);
    expect(factsMatch(janItem, [{ field: "Date", op: "last_month", value: "" }], MON_JAN_05)).toBe(false);
    expect(factsMatch(janItem, [{ field: "Date", op: "this_month", value: "" }], MON_JAN_05)).toBe(true);
  });

  test("last_week spans previous ISO Mon–Sun across year boundary", () => {
    // 2026-01-05 is Monday -> last ISO week is Mon 2025-12-29 .. Sun 2026-01-04
    const inLastWeek = {
      title: "New Year's Day",
      updated_at: "2026-01-05T00:00:00Z",
      props: { Date: "2026-01-01" },
    };
    const beforeLastWeek = {
      title: "Too Early",
      updated_at: "2026-01-05T00:00:00Z",
      props: { Date: "2025-12-28" },
    };
    expect(factsMatch(inLastWeek, [{ field: "Date", op: "last_week", value: "" }], MON_JAN_05)).toBe(true);
    expect(factsMatch(beforeLastWeek, [{ field: "Date", op: "last_week", value: "" }], MON_JAN_05)).toBe(false);
  });

  test("filtersToScript and compileFilterScript accept this_month, last_week, last_month", () => {
    const script = filtersToScript([
      { id: "1", field: "Date", op: "this_month", value: "" },
      { id: "2", field: "Date", op: "last_week", value: "", join: "or" },
      { id: "3", field: "Date", op: "last_month", value: "", join: "or" },
    ]);
    expect(script).toBe("this_month(Date) || last_week(Date) || last_month(Date)");
    const compiled = compileFilterScript(script);
    expect(compiled.ok).toBe(true);
  });
});

describe("Generalized Periodic Notes (daily, weekly, monthly + auto-template)", () => {
  test("computes ISO week & month keys and shifts accurately", () => {
    const wk = isoWeekInfo("2026-03-31");
    expect(wk.key).toBe("2026-W14");
    expect(wk.startIso).toBe("2026-03-30");
    expect(wk.endIso).toBe("2026-04-05");
    expect(parseIsoWeekKey("2026-W14")?.startIso).toBe("2026-03-30");

    expect(shiftPeriodicKey("weekly", "2026-W01", -1)).toBe("2025-W52");
    expect(shiftPeriodicKey("monthly", "2026-01", -1)).toBe("2025-12");
    expect(shiftPeriodicKey("monthly", "2026-12", 1)).toBe("2027-01");

    const mo = isoMonthInfo("2026-02");
    expect(mo.startIso).toBe("2026-02-01");
    expect(mo.endIso).toBe("2026-02-28");
    expect(mo.monthName).toBe("February");
  });

  test("steps along the active note's cadence (weekly -> weekly, monthly -> monthly)", () => {
    const w12 = mkNode({ id: 1, title: "2026-W12" });
    const w14 = mkNode({ id: 2, title: "2026-W14" });
    const m02 = mkNode({ id: 3, title: "2026-02" });
    const all = [w12, w14, m02];

    const prevWeek = resolvePeriodicStepTarget(all, w14, -1, "2026-03-31");
    expect(prevWeek.cadence).toBe("weekly");
    expect(prevWeek.node?.id).toBe(1);
    expect(prevWeek.key).toBe("2026-W12");

    const nextWeek = resolvePeriodicStepTarget(all, w14, 1, "2026-03-31");
    expect(nextWeek.cadence).toBe("weekly");
    expect(nextWeek.node).toBeNull();
    expect(nextWeek.key).toBe("2026-W15");

    const nextMonth = resolvePeriodicStepTarget(all, m02, 1, "2026-03-31");
    expect(nextMonth.cadence).toBe("monthly");
    expect(nextMonth.key).toBe("2026-03");
  });

  test("auto-applies matching workspace template and substitutes periodic tokens", () => {
    const weeklyTpl = mkNode({
      id: 99,
      title: "Weekly Review",
      models: ["Review"],
      body_md: "# {{title}} ({{start_date}} to {{end_date}})\nMonth: {{month}}",
      props: { _page_template: "true", Scope: "Week {{week}}" },
    });

    const draft = buildPeriodicNoteDraft("weekly", "2026-W14", [weeklyTpl], "2026-03-31");
    expect(draft.usedTemplate).toBe("Weekly Review");
    expect(draft.models).toEqual(["Review"]);
    expect(draft.body_md).toBe("# 2026-W14 (2026-03-30 to 2026-04-05)\nMonth: 2026-03");
    expect(draft.props.Scope).toBe("Week 2026-W14");
    expect(draft.props.date).toBe("2026-03-30");
    expect(draft.props.period).toBe("2026-W14");
  });
});

describe("Inline Metadata on Markdown Tasks", () => {
  test("parses @YYYY-MM-DD, !priority, and #tags cleanly while ignoring hex colors", () => {
    const parsed = parseTaskInlineMeta(
      "Send invoice to client @2026-04-10 !high #billing #q2 color #ff00aa issue #42",
    );
    expect(parsed.dueDate).toBe("2026-04-10");
    expect(parsed.priority).toBe("high");
    expect(parsed.tags).toEqual(["billing", "q2"]);
    expect(parsed.displayText).toBe("Send invoice to client color #ff00aa issue #42");

    const alt = parseTaskInlineMeta("Renew SSL 📅 2026-05-01 !p1 #ops/infra");
    expect(alt.dueDate).toBe("2026-05-01");
    expect(alt.priority).toBe("urgent");
    expect(alt.tags).toEqual(["ops/infra"]);
    expect(alt.displayText).toBe("Renew SSL");
  });

  test("expands @today and @tomorrow in quick-add task input", () => {
    expect(expandQuickAddTaskShortcuts("Call Alex @today !high", TUE_MAR_31)).toBe(
      "Call Alex @2026-03-31 !high",
    );
    expect(expandQuickAddTaskShortcuts("Prep slides @tomorrow #team", TUE_MAR_31)).toBe(
      "Prep slides @2026-04-01 #team",
    );
  });

  test("filters and sorts Task Rollup by inline due date, priority, and tags", () => {
    const page = mkNode({
      id: 10,
      title: "Work Notes",
      body_md: [
        "- [ ] Overdue bill @2026-03-29 !high #billing",
        "- [ ] Due today urgent @2026-03-31 !urgent #ops",
        "- [ ] Later low @2026-04-12 !low #billing",
        "- [ ] Undated note #misc",
      ].join("\n"),
    });

    const dueRes = evaluateTasksWidget([page], { scope: "self", task_due: "today_or_overdue" }, {
      hostNodeId: 10,
      clock: TUE_MAR_31,
    });
    expect(dueRes.tasks.map((t) => t.displayText)).toEqual(["Overdue bill", "Due today urgent"]);

    const prioRes = evaluateTasksWidget(
      [page],
      { scope: "self", task_priority: "high_plus", task_sort: "priority_desc" },
      { hostNodeId: 10, clock: TUE_MAR_31 },
    );
    expect(prioRes.tasks.map((t) => t.displayText)).toEqual(["Due today urgent", "Overdue bill"]);

    const inlineQueryRes = evaluateTasksWidget(
      [page],
      { scope: "self", task_sort: "due_asc" },
      { hostNodeId: 10, clock: TUE_MAR_31, extraQuery: "#billing !high" },
    );
    expect(inlineQueryRes.tasks.map((t) => t.displayText)).toEqual(["Overdue bill"]);
  });
});

describe("Reverse / Two-Way Relations", () => {
  test("groups incoming Model & Collection relations and supports attach/unlink helpers", () => {
    const project = mkNode({ id: 100, title: "Apollo Launch", models: ["Project"] });
    const taskLinked = mkNode({ id: 101, title: "Write launch blog", models: ["Task"], props: { Project: 100 } });
    const taskUnlinked = mkNode({ id: 102, title: "Book venue", models: ["Task"], props: {} });

    const meetingsHost = mkNode({ id: 200, title: "Meetings", view_mode: "collection" });
    const meetingLinked = mkNode({
      id: 201,
      parent_id: 200,
      title: "Kickoff Sync",
      props: { Account: "100,999" },
    });
    const meetingUnlinked = mkNode({
      id: 202,
      parent_id: 200,
      title: "Retro",
      props: {},
    });

    const meetingsBlock = mkBlock({
      id: 50,
      container_id: 200,
      kind: "collection",
      config_dcf: encodeFlatDcf({
        title: "Meetings",
        fields_json: JSON.stringify([{ name: "Account", type: "relation", relationTarget: "Project" }]),
      }),
    });

    const formsByModel: Record<string, ModelForm> = {
      Task: {
        model: "Task",
        version: 1,
        fields: [
          {
            name: "Project",
            widget: "relation",
            relation_model: "Project",
            dcf_type: "int",
            format: "",
            required: false,
            default: "",
            min: "",
            max: "",
            choices: [],
            doc: "",
          },
        ],
      },
    };

    const groups = computeIncomingRelations(
      project,
      [project, taskLinked, taskUnlinked, meetingsHost, meetingLinked, meetingUnlinked],
      formsByModel,
      [meetingsBlock],
    );

    expect(groups.length).toBe(2);
    const taskGrp = groups.find((g) => g.sourceModel === "Task");
    expect(taskGrp?.items.map((n) => n.id)).toEqual([101]);
    expect(taskGrp?.candidates.map((n) => n.id)).toEqual([102]);

    const mtgGrp = groups.find((g) => g.sourceBlock?.id === 50);
    expect(mtgGrp?.items.map((n) => n.id)).toEqual([201]);
    expect(mtgGrp?.candidates.map((n) => n.id)).toEqual([202]);

    expect(appendRelationTarget("", 100)).toBe(100);
    expect(appendRelationTarget(999, 100)).toBe("999,100");
    expect(removeRelationTarget("100,999", 100)).toBe(999);
    expect(removeRelationTarget(100, 100)).toBe("");
  });

  test("surfaces schema-matched reverse relation groups even when 0 items are linked yet", () => {
    const freshProject = mkNode({ id: 300, title: "Brand New Project", models: ["Project"] });
    const orphanTask = mkNode({ id: 301, title: "Unassigned Task", models: ["Task"], props: {} });
    const formsByModel: Record<string, ModelForm> = {
      Task: {
        model: "Task",
        version: 1,
        fields: [
          {
            name: "Project",
            widget: "relation",
            relation_model: "Project",
            dcf_type: "int",
            format: "",
            required: false,
            default: "",
            min: "",
            max: "",
            choices: [],
            doc: "",
          },
        ],
      },
    };

    const groups = computeIncomingRelations(freshProject, [freshProject, orphanTask], formsByModel, []);
    expect(groups.length).toBe(1);
    expect(groups[0].items).toEqual([]);
    expect(groups[0].candidates.map((n) => n.id)).toEqual([301]);
  });
});
