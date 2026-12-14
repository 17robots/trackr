import { describe, expect, test } from "bun:test";
import type { TrackrNode } from "../src/api";
import {
  computeRecurringCompletionPatch,
  nextRecurrenceDate,
  parseRecurrenceText,
} from "../src/calendarRecurrence";
import { buildDailyAgendaEntries } from "../src/dailyAgenda";
import { parseQuickCaptureInput } from "../src/paletteHelpers";
import { parseShareSearch, parseShortcutHash } from "../src/app/browserSync";

function mkNode(partial: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    id: partial.id,
    workspace_id: 1,
    parent_id: partial.parent_id ?? null,
    kind: partial.kind ?? "page",
    view_mode: partial.view_mode ?? "text",
    title: partial.title,
    body_md: partial.body_md ?? "",
    models: partial.models ?? [],
    props: partial.props ?? {},
    updated_at: "2026-12-01T00:00:00Z",
  };
}

describe("v0.7.0 recurring tasks & completion rollover", () => {
  test("parses recurrence rules and computes next dates accurately (including month-end & weekdays)", () => {
    expect(parseRecurrenceText("every weekday")).toBe("weekdays");
    expect(parseRecurrenceText("every 2 weeks")).toBe("biweekly");
    expect(parseRecurrenceText("monthly")).toBe("monthly");

    // Friday 2026-12-11 -> Monday 2026-12-14 for weekdays
    expect(nextRecurrenceDate("2026-12-11", "weekdays")).toBe("2026-12-14");
    // Jan 31 -> Feb 28 (non-leap year 2027)
    expect(nextRecurrenceDate("2027-01-31", "monthly")).toBe("2027-02-28");
    expect(nextRecurrenceDate("2026-12-13", "weekly")).toBe("2026-12-20");
    expect(nextRecurrenceDate("2026-12-13", "biweekly")).toBe("2026-12-27");
    expect(nextRecurrenceDate("2026-12-13", "yearly")).toBe("2027-12-13");
  });

  test("computeRecurringCompletionPatch rolls Date forward and resets completion field", () => {
    const task = mkNode({
      id: 1,
      title: "Pay Rent",
      props: { Date: "2026-12-01", Recurrence: "monthly", done: false },
    });
    const roll = computeRecurringCompletionPatch(task, "done", true);
    expect(roll).not.toBeNull();
    expect(roll!.nextDate).toBe("2027-01-01");
    expect(roll!.patch).toEqual({ Date: "2027-01-01", done: false });

    const statusTask = mkNode({
      id: 2,
      title: "Weekly Review",
      props: { Date: "2026-12-13", Repeat: "weekly", Status: "Todo" },
    });
    const roll2 = computeRecurringCompletionPatch(statusTask, "Status", "Done");
    expect(roll2).not.toBeNull();
    expect(roll2!.patch).toEqual({ Date: "2026-12-20", Status: "Todo" });

    // Non-recurring task returns null
    const plain = mkNode({ id: 3, title: "One-off", props: { Date: "2026-12-13", done: false } });
    expect(computeRecurringCompletionPatch(plain, "done", true)).toBeNull();
  });

  test("Daily Note agenda includes projected recurring occurrences", () => {
    const nodes: TrackrNode[] = [
      mkNode({ id: 10, title: "2026-12-20" }),
      mkNode({
        id: 11,
        title: "Church Service",
        props: { Date: "2026-12-06", Time: "10:00 AM", Recurrence: "weekly" },
      }),
    ];
    const agenda = buildDailyAgendaEntries(nodes, "2026-12-20", false);
    expect(agenda.length).toBe(1);
    expect(agenda[0].node.title).toBe("Church Service");
    expect(agenda[0].recurring).toBe(true);
    expect(agenda[0].timeLabel).toBe("10:00 AM");
  });

  test("Quick Capture parses natural recurrence tokens cleanly", () => {
    const p1 = parseQuickCaptureInput("Standup every weekday 9am #work", [], [], null, null);
    expect(p1.title).toBe("Standup");
    expect(p1.recurrence).toBe("weekdays");
    expect(p1.time).toBe("9:00 AM");
    expect(p1.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(p1.tags).toEqual(["work"]);

    const p2 = parseQuickCaptureInput("Pay rent every month Dec 25", [], [], null, null);
    expect(p2.title).toBe("Pay rent");
    expect(p2.recurrence).toBe("monthly");
    expect(p2.due).toMatch(/-12-25$/);
  });
});

describe("v0.7.0 PWA shortcuts & Web Share Target", () => {
  test("parses #daily and #search shortcut hashes", () => {
    expect(parseShortcutHash("#daily")).toBe("daily");
    expect(parseShortcutHash("#search")).toBe("search");
    expect(parseShortcutHash("#admin")).toBe("admin");
    expect(parseShortcutHash("#node/42")).toBeNull();
  });

  test("parses Web Share Target query params without duplicating URLs", () => {
    const shared = parseShareSearch(
      "?share_title=Cool+Article&share_text=Worth+reading&share_url=https%3A%2F%2Fexample.com",
    );
    expect(shared).toEqual({
      title: "Cool Article",
      body: "Source: https://example.com\n\nWorth reading",
    });

    const urlInText = parseShareSearch("?share_title=Link&share_text=https%3A%2F%2Fexample.com%2Fa");
    expect(urlInText).toEqual({
      title: "Link",
      body: "Source: https://example.com/a",
    });

    expect(parseShareSearch("")).toBeNull();
  });
});
