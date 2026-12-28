import { describe, expect, test } from "bun:test";
import type { TrackrNode } from "../src/api";
import {
  buildIcsCalendar,
  extractNodeTime,
  parseSingleTimeMinutes,
  parseTimeRangeMinutes,
} from "../src/calendarIcal";
import { findDueReminders } from "../src/app/reminders";
import {
  extractFirstBodyImage,
  resolveCardThumbnail,
  resolveCoverValue,
} from "../src/pageCovers";
import { extractOutlineHeadings } from "../src/pageOutlineParser";
import { renderMermaidSvg } from "../src/mermaidRender";
import { classifyRichMediaUrl, parseStandaloneMediaLine } from "../src/mediaEmbeds";
import {
  clearOfflineBodyEdit,
  countOfflineEditsFor,
  queueOfflineBodyEdit,
  queueOfflinePropEdit,
} from "../src/app/offlineEdits";

function makeNode(overrides: Partial<TrackrNode> = {}): TrackrNode {
  return {
    id: 1,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title: "Test Page",
    body_md: "",
    view_mode: "text",
    models: [],
    props: {},
    updated_at: "2026-12-13T10:00:00Z",
    ...overrides,
  };
}

describe("v0.5.0 Calendar time parsing, iCal & reminders", () => {
  test("parses 12h and 24h times and ranges", () => {
    expect(parseSingleTimeMinutes("9:30 AM")).toBe(570);
    expect(parseSingleTimeMinutes("2:15pm")).toBe(855);
    expect(parseSingleTimeMinutes("14:00")).toBe(840);
    expect(parseTimeRangeMinutes("09:00 - 10:30")).toEqual({ startMin: 540, endMin: 630 });
    expect(parseTimeRangeMinutes("3pm")).toEqual({ startMin: 900, endMin: null });
  });

  test("extracts time from node props and generates valid RFC-5545 .ics", () => {
    const n = makeNode({
      id: 42,
      title: "Team Standup",
      props: { Date: "2026-12-14", Time: "9:30 AM - 10:00 AM", Location: "Room A" },
    });
    const tm = extractNodeTime(n);
    expect(tm.startMin).toBe(570);
    expect(tm.endMin).toBe(600);
    const ics = buildIcsCalendar([n], "Date", "", "My Day");
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("SUMMARY:Team Standup");
    expect(ics).toContain("DTSTART:20261214T093000");
    expect(ics).toContain("DTEND:20261214T100000");
    expect(ics).toContain("LOCATION:Room A");
    expect(ics).toContain("END:VCALENDAR");
  });

  test("finds due reminders within 15-minute lead window", () => {
    const now = new Date(2026, 11, 14, 9, 20, 0); // 09:20 local
    const dueNode = makeNode({
      id: 7,
      title: "Doctor Visit",
      props: { Date: "2026-12-14", Time: "09:30" },
    });
    const farNode = makeNode({
      id: 8,
      title: "Dinner",
      props: { Date: "2026-12-14", Time: "19:00" },
    });
    const hits = findDueReminders([dueNode, farNode], now, 15);
    expect(hits.map((h) => h.node.id)).toEqual([7]);
  });
});

describe("v0.5.0 Page covers & Gallery thumbnails", () => {
  test("resolves gradient presets and image URLs safely", () => {
    const grad = resolveCoverValue("gradient:aurora");
    expect(grad?.kind).toBe("gradient");
    const img = resolveCoverValue("/api/v1/blobs/abc123", "http://127.0.0.1:7331");
    expect(img).toEqual({
      kind: "image",
      url: "http://127.0.0.1:7331/api/v1/blobs/abc123",
      raw: "/api/v1/blobs/abc123",
    });
    expect(resolveCoverValue("javascript:alert(1)")).toBeNull();
  });

  test("falls back to first markdown body image for gallery card thumbnails", () => {
    const n = makeNode({
      body_md: "Intro\n\n![Cover photo](/api/v1/blobs/photo1)\nMore text",
    });
    expect(extractFirstBodyImage(n.body_md)).toBe("/api/v1/blobs/photo1");
    const thumb = resolveCardThumbnail(n);
    expect(thumb?.kind).toBe("image");
  });
});

describe("v0.5.0 Document Outline, Mermaid & Rich Media", () => {
  test("extracts headings while skipping fenced code blocks and embed markers", () => {
    const md = [
      "# Overview",
      "```bash",
      "# not a heading",
      "```",
      "<!-- trackr:block:1 -->",
      "## Architecture",
      "### Details",
    ].join("\n");
    const headings = extractOutlineHeadings(md);
    expect(headings.map((h) => [h.level, h.text])).toEqual([
      [1, "Overview"],
      [2, "Architecture"],
      [3, "Details"],
    ]);
  });

  test("renders flowchart, sequenceDiagram, stateDiagram, and pie to SVG", () => {
    expect(renderMermaidSvg("flowchart TD\n  A[Start] --> B[End]").svg).toContain("<svg");
    expect(renderMermaidSvg("sequenceDiagram\n  Alice->>Bob: Hi").svg).toContain("<svg");
    expect(renderMermaidSvg("stateDiagram-v2\n  [*] --> Running").svg).toContain("<svg");
    expect(renderMermaidSvg('pie title Split\n  "A" : 60\n  "B" : 40').svg).toContain("<svg");
  });

  test("classifies audio, video, and PDF embeds cleanly", () => {
    expect(classifyRichMediaUrl("/api/v1/blobs/clip.mp3")).toBe("audio");
    expect(classifyRichMediaUrl("/api/v1/blobs/demo.mp4")).toBe("video");
    expect(classifyRichMediaUrl("/api/v1/blobs/spec.pdf")).toBe("pdf");
    const parsed = parseStandaloneMediaLine("![Voice note](/api/v1/blobs/note.m4a)");
    expect(parsed?.kind).toBe("audio");
    expect(parsed?.label).toBe("Voice note");
  });
});

describe("v0.5.0 Offline edit queue", () => {
  test("queues and clears body and property edits cleanly", () => {
    const origDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
    try {
      queueOfflineBodyEdit("http://localhost:7331", 1, 10, "offline text");
      queueOfflinePropEdit("http://localhost:7331", 1, 10, "Status", "Done");
      expect(countOfflineEditsFor("http://localhost:7331", 1)).toBe(1);
      clearOfflineBodyEdit("http://localhost:7331", 1, 10);
      // Prop edit remains queued
      expect(countOfflineEditsFor("http://localhost:7331", 1)).toBe(1);
    } finally {
      if (origDesc) Object.defineProperty(globalThis, "localStorage", origDesc);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
