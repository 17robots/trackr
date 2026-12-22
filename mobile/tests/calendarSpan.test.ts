import { describe, expect, it } from "bun:test";
import {
  expandSpanDays,
  extractNodeDateSpan,
  formatMultiDayAgendaLabel,
  nodeCoversIsoDate,
  parseDateRangeStr,
  resolveCalendarEndDateField,
} from "../src/calendarSpan";
import type { TrackrNode } from "../src/types";

function makeNode(id: number, title: string, props: TrackrNode["props"] = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    title,
    body_md: "",
    view_mode: "text",
    models: [],
    props,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };
}

describe("Mobile Calendar multi-day span helpers", () => {
  it("parses single dates and inline ranges with various separators and times", () => {
    expect(parseDateRangeStr("2026-12-22")).toEqual({ start: "2026-12-22", end: "" });
    expect(parseDateRangeStr("2026-12-22 -> 2026-12-25")).toEqual({
      start: "2026-12-22",
      end: "2026-12-25",
    });
    expect(parseDateRangeStr("2026-12-22T09:00 -> 2026-12-25T17:30")).toEqual({
      start: "2026-12-22",
      end: "2026-12-25",
    });
    expect(parseDateRangeStr("2026-12-22..2026-12-24")).toEqual({
      start: "2026-12-22",
      end: "2026-12-24",
    });
    expect(parseDateRangeStr("2026-12-22 → 2026-12-26")).toEqual({
      start: "2026-12-22",
      end: "2026-12-26",
    });
    expect(parseDateRangeStr("2026-12-22 to 2026-12-23")).toEqual({
      start: "2026-12-22",
      end: "2026-12-23",
    });
    // Same-day or reversed end collapses to single day
    expect(parseDateRangeStr("2026-12-22 -> 2026-12-22")).toEqual({
      start: "2026-12-22",
      end: "",
    });
    expect(parseDateRangeStr("2026-12-25 -> 2026-12-22")).toEqual({
      start: "2026-12-25",
      end: "",
    });
  });

  it("auto-resolves endDateField from schema or prop names and respects explicit config", () => {
    expect(
      resolveCalendarEndDateField(
        [
          { name: "Start", kind: "date" },
          { name: "End", kind: "date" },
        ],
        "Start",
      ),
    ).toBe("End");

    expect(
      resolveCalendarEndDateField(
        [
          { name: "start_date", kind: "text" },
          { name: "end_date", kind: "text" },
        ],
        "start_date",
      ),
    ).toBe("end_date");

    expect(
      resolveCalendarEndDateField(
        [
          { name: "Date", kind: "date" },
          { name: "Finish", kind: "date" },
          { name: "Review", kind: "date" },
        ],
        "Date",
        "Review",
      ),
    ).toBe("Review");

    expect(resolveCalendarEndDateField([{ name: "Date", kind: "date" }], "Date", "Date")).toBe("");
  });

  it("extracts spans from both inline ranges and separate start/end properties", () => {
    const separate = makeNode(1, "Conference", {
      Start: "2026-12-22",
      End: "2026-12-25",
    });
    expect(extractNodeDateSpan(separate, "Start", "End")).toEqual({
      start: "2026-12-22",
      end: "2026-12-25",
    });

    const inline = makeNode(2, "Trip", {
      Date: "2026-12-28 -> 2027-01-02",
    });
    expect(extractNodeDateSpan(inline, "Date", "")).toEqual({
      start: "2026-12-28",
      end: "2027-01-02",
    });
  });

  it("expands every day across month/year boundaries and clamps to visible window", () => {
    expect(expandSpanDays("2026-12-30", "2027-01-02")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);

    // A 3-month event clamped to a single week renders every day of that week
    expect(
      expandSpanDays("2026-11-01", "2027-02-01", "2026-12-20", "2026-12-26"),
    ).toEqual([
      "2026-12-20",
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
    ]);
  });

  it("formats multi-day agenda labels and matches daily note coverage", () => {
    expect(formatMultiDayAgendaLabel("2026-12-22", "2026-12-25", "2026-12-23")).toBe(
      "Dec 22 → Dec 25 · Day 2 of 4",
    );

    expect(nodeCoversIsoDate({ Start: "2026-12-22", End: "2026-12-25" }, "2026-12-24")).toBe(true);
    expect(nodeCoversIsoDate({ Start: "2026-12-22", End: "2026-12-25" }, "2026-12-26")).toBe(false);
    expect(nodeCoversIsoDate({ Date: "2026-12-22 -> 2026-12-25" }, "2026-12-23")).toBe(true);
    expect(nodeCoversIsoDate({ _trashed_at: "2026-12-23T00:00:00Z" }, "2026-12-23")).toBe(false);
  });
});
