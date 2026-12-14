import { describe, expect, test } from "bun:test";
import type { TrackrNode } from "../src/api";
import {
  getSearchIndex,
  parseSearchQuery,
  searchWorkspaceMatches,
} from "../src/searchEngine";
import { parseQuickCaptureInput } from "../src/paletteHelpers";
import { buildDailyAgendaEntries } from "../src/dailyAgenda";
import { isNewerServerVersion, parseSemver } from "../src/app/versionWatcher";
import {
  clearCompletedChecklistLines,
  sortChecklistLinesUncheckedFirst,
} from "../src/markdownHelpers";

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

describe("v0.6.0 instant search index & query syntax", () => {
  const sampleNodes: TrackrNode[] = [
    mkNode({
      id: 1,
      title: "BSF Fellowship",
      models: ["Event"],
      props: { Date: "2026-12-07", Tags: "Bible Study, Food Required", Status: "planned" },
      body_md: "Bring snacks and review #study notes.\nExact phrase: golden sunset over Erganhelm.",
    }),
    mkNode({
      id: 2,
      title: "Sprint Roadmap",
      models: ["Task"],
      props: { status: "done", priority: "high" },
      body_md: "Ship #search optimization and #mobile polish.",
    }),
    mkNode({
      id: 3,
      title: "Erganhelm Atlas",
      parent_id: 2,
      body_md: "Aarako live near the high cliffs. #lore #worldbuilding",
    }),
  ];

  test("WeakMap caches search index by array reference", () => {
    const idx1 = getSearchIndex(sampleNodes);
    const idx2 = getSearchIndex(sampleNodes);
    expect(idx1).toBe(idx2);
    expect(idx1.entries.length).toBe(3);
    expect(idx1.topTags.includes("lore")).toBe(true);
  });

  test("parses #tag, model:, in:, key:val, and quoted phrases", () => {
    const q = parseSearchQuery('#study model:Event status:planned "golden sunset" fellowship');
    expect(q.tags).toEqual(["study"]);
    expect(q.modelFilter).toBe("event");
    expect(q.propFilters).toEqual([{ key: "status", val: "planned" }]);
    expect(q.terms).toEqual(["golden sunset", "fellowship"]);
  });

  test("filters by structured tokens + multi-word terms accurately", () => {
    const hits1 = searchWorkspaceMatches(sampleNodes, '#study model:Event "golden sunset"');
    expect(hits1.length).toBe(1);
    expect(hits1[0].node.id).toBe(1);

    const hits2 = searchWorkspaceMatches(sampleNodes, "status:done #mobile");
    expect(hits2.length).toBe(1);
    expect(hits2[0].node.id).toBe(2);

    const hits3 = searchWorkspaceMatches(sampleNodes, "in:Sprint #lore");
    expect(hits3.length).toBe(1);
    expect(hits3[0].node.id).toBe(3);
  });

  test("searches 1,000 nodes rapidly with cached index", () => {
    const big: TrackrNode[] = [];
    for (let i = 1; i <= 1000; i++) {
      big.push(
        mkNode({
          id: i,
          title: i === 777 ? "Secret Quantum Compass" : `Document Note #${i}`,
          models: i % 5 === 0 ? ["Task"] : ["Note"],
          props: { status: i % 2 === 0 ? "done" : "open" },
          body_md:
            i === 777
              ? "Hidden clue inside #vault regarding quantum compass calibration."
              : `Routine log entry ${i} covering daily planning and archive details #daily.`,
        }),
      );
    }
    // Warm index once (just like when workspace loads)
    getSearchIndex(big);

    const t0 = performance.now();
    const hits = searchWorkspaceMatches(big, "quantum compass #vault");
    const elapsedMs = performance.now() - t0;

    expect(hits.length).toBe(1);
    expect(hits[0].node.id).toBe(777);
    expect(elapsedMs).toBeLessThan(50);
  });
});

describe("v0.6.0 natural-language Quick Capture", () => {
  test("extracts natural dates and times cleanly", () => {
    const p1 = parseQuickCaptureInput("Dentist tomorrow 2pm #health", [], [], null, null);
    expect(p1.title).toBe("Dentist");
    expect(p1.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(p1.time).toBe("2:00 PM");
    expect(p1.tags).toEqual(["health"]);

    const p2 = parseQuickCaptureInput("Team standup next fri 9:30am-10:15am", [], [], null, null);
    expect(p2.title).toBe("Team standup");
    expect(p2.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(p2.time).toBe("9:30 AM - 10:15 AM");

    const p3 = parseQuickCaptureInput("Christmas dinner Dec 25 at 6pm", [], [], null, null);
    expect(p3.title).toBe("Christmas dinner");
    expect(p3.due).toMatch(/-12-25$/);
    expect(p3.time).toBe("6:00 PM");

    const p4 = parseQuickCaptureInput("Follow up in 3 days !high", [], [], null, null);
    expect(p4.title).toBe("Follow up");
    expect(p4.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(p4.priority).toBe("high");
  });
});

describe("v0.6.0 Daily Note auto-agenda", () => {
  test("sorts events chronologically and surfaces overdue unfinished items", () => {
    const nodes: TrackrNode[] = [
      mkNode({ id: 10, title: "2026-12-13" }),
      mkNode({ id: 11, title: "Afternoon Sync", props: { Date: "2026-12-13", Time: "2:00 PM", Location: "Zoom" } }),
      mkNode({ id: 12, title: "Morning Coffee", props: { Date: "2026-12-13", Time: "08:30" } }),
      mkNode({ id: 13, title: "All Day Errand", props: { Date: "2026-12-13" } }),
      mkNode({ id: 14, title: "Pay Electric Bill", props: { Date: "2026-12-11", status: "todo" } }),
      mkNode({ id: 15, title: "Finished Yesterday", props: { Date: "2026-12-12", status: "done" } }),
    ];

    const agenda = buildDailyAgendaEntries(nodes, "2026-12-13", true);
    expect(agenda.map((a) => a.node.title)).toEqual([
      "Pay Electric Bill",
      "Morning Coffee",
      "Afternoon Sync",
      "All Day Errand",
    ]);
    expect(agenda[0].overdue).toBe(true);
    expect(agenda[1].timeLabel).toBe("8:30 AM");
    expect(agenda[2].timeLabel).toBe("2:00 PM");
    expect(agenda[2].location).toBe("Zoom");
  });
});

describe("v0.6.0 checklist quick actions", () => {
  test("sortChecklistLinesUncheckedFirst moves open tasks to top while preserving nested sub-lines", () => {
    const src = [
      "## Packing",
      "- [x] Passport",
      "  - Check expiry date",
      "- [ ] Charger",
      "- [X] Toothbrush",
      "- [ ] Jacket",
      "",
      "```md",
      "- [x] Keep code fences untouched",
      "- [ ] Do not reorder inside code",
      "```",
    ].join("\n");

    const sorted = sortChecklistLinesUncheckedFirst(src);
    expect(sorted).toBe(
      [
        "## Packing",
        "- [ ] Charger",
        "- [ ] Jacket",
        "- [x] Passport",
        "  - Check expiry date",
        "- [X] Toothbrush",
        "",
        "```md",
        "- [x] Keep code fences untouched",
        "- [ ] Do not reorder inside code",
        "```",
      ].join("\n"),
    );
  });

  test("clearCompletedChecklistLines removes checked items and their nested sub-lines only", () => {
    const src = [
      "- [x] Done item",
      "  - Nested detail",
      "- [ ] Open item",
      "  - Keep this note",
      "- [X] Another done",
    ].join("\n");

    expect(clearCompletedChecklistLines(src)).toBe(
      ["- [ ] Open item", "  - Keep this note"].join("\n"),
    );
  });
});

describe("v0.6.0 version watcher", () => {
  test("compares semver strings accurately", () => {
    expect(parseSemver("0.6.0")).toEqual([0, 6, 0]);
    expect(parseSemver("v1.2.10")).toEqual([1, 2, 10]);
    expect(isNewerServerVersion("0.5.3", "0.6.0")).toBe(true);
    expect(isNewerServerVersion("0.6.0", "0.6.0")).toBe(false);
    expect(isNewerServerVersion("0.6.1", "0.6.0")).toBe(false);
  });
});

describe("v0.13.0 incremental search index & low-RAM matching", () => {
  test("getSearchIndex reuses untouched IndexedNodeEntry instances when one note changes", () => {
    const a: TrackrNode = {
      id: 101,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Alpha",
      body_md: "Alpha body text #keep",
      view_mode: "text",
      updated_at: "2026-12-14T00:00:00Z",
      models: ["Note"],
      props: { status: "open" },
    };
    const b: TrackrNode = {
      id: 102,
      workspace_id: 1,
      parent_id: 101,
      kind: "page",
      title: "Beta",
      body_md: "Beta initial content",
      view_mode: "text",
      updated_at: "2026-12-14T00:00:00Z",
      models: [],
      props: {},
    };
    const idx1 = getSearchIndex([a, b]);
    const bEdited: TrackrNode = { ...b, body_md: "Beta updated content #fresh" };
    const idx2 = getSearchIndex([a, bEdited]);
    expect(idx2.byId.get(101)).toBe(idx1.byId.get(101));
    expect(idx2.byId.get(102)).not.toBe(idx1.byId.get(102));
    expect(idx2.topTags).toContain("fresh");
    expect(idx2.topTags).toContain("keep");
    const hits = searchWorkspaceMatches([a, bEdited], "updated");
    expect(hits.map((h) => h.node.id)).toEqual([102]);
  });
});
