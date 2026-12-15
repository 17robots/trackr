import { describe, expect, test } from "bun:test";
import type { TrackrNode } from "../src/api/types";
import {
  computeChronicleLayout,
  extractChronicleExcerpt,
  findNearestCluster,
  layoutChronicleViewport,
  parseChronicleAxisValue,
  prepareChronicleData,
} from "../src/chronicleEngine";

function makeNode(
  id: number,
  title: string,
  props: Record<string, string | number | boolean> = {},
  body_md = "",
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md,
    view_mode: "doc",
    models: [],
    props,
    updated_at: "2026-12-14T00:00:00Z",
  };
}

describe("chronicleEngine", () => {
  test("parses ISO dates, BCE/CE historical years, fantasy multi-era strings, and prefixed numbers", () => {
    const iso = parseChronicleAxisValue("1969-07-20");
    expect(iso?.kind).toBe("date");
    expect(iso?.displayLabel).toBe("Jul 20, 1969");

    const bce = parseChronicleAxisValue("44 BC");
    expect(bce?.kind).toBe("year");
    expect(bce?.value).toBe(-44);

    const ad = parseChronicleAxisValue("1066 AD");
    expect(ad?.kind).toBe("year");
    expect(ad?.value).toBe(1066);

    const f1 = parseChronicleAxisValue("4E 201");
    expect(f1?.kind).toBe("fantasy_era");
    expect(f1?.eraRank).toBe(4);
    expect(f1?.eraLabel).toBe("4E");
    expect(f1?.value).toBe(201);

    const f2 = parseChronicleAxisValue("Third Age 3019");
    expect(f2?.kind).toBe("fantasy_era");
    expect(f2?.eraRank).toBe(3);
    expect(f2?.value).toBe(3019);

    const f3 = parseChronicleAxisValue("Age 2, Year 14");
    expect(f3?.kind).toBe("fantasy_era");
    expect(f3?.eraRank).toBe(2);
    expect(f3?.value).toBe(14);

    const sess = parseChronicleAxisValue("Session 12");
    expect(sess?.kind).toBe("number");
    expect(sess?.prefix).toBe("Session");
    expect(sess?.value).toBe(12);
  });

  test("orders multi-era fantasy timelines monotonically across eras and builds era bands", () => {
    const nodes = [
      makeNode(1, "Treaty of Ember", { Epoch: "2E 40" }),
      makeNode(2, "Founding of Oasia", { Epoch: "1E 100" }),
      makeNode(3, "Shattering", { Epoch: "1E 500" }),
      makeNode(4, "Return of the Star", { Epoch: "3E 12" }),
    ];

    const layout = computeChronicleLayout({
      nodes,
      dateField: "Epoch",
      scale: "proportional",
      orientation: "horizontal",
      zoom: 1,
      viewportSpan: 800,
    });

    expect(layout.axisKind).toBe("fantasy_era");
    expect(layout.items.map((i) => i.node.title)).toEqual([
      "Founding of Oasia",
      "Shattering",
      "Treaty of Ember",
      "Return of the Star",
    ]);
    // Coordinates strictly increase across eras even though 40 < 500
    for (let i = 1; i < layout.items.length; i++) {
      expect(layout.items[i].coord).toBeGreaterThan(layout.items[i - 1].coord);
    }
    expect(layout.eraBands.map((b) => b.label)).toEqual(["1E", "2E", "3E"]);
  });

  test("clusters nearby events into minimized stacks when zoomed out and separates them when zoomed in", () => {
    const nodes = [
      makeNode(1, "Event A", { Year: 1969 }),
      makeNode(2, "Event B", { Year: 1970 }),
      makeNode(3, "Event C", { Year: 1971 }),
      makeNode(4, "Far Future", { Year: 2050 }),
    ];

    const zoomedOut = computeChronicleLayout({
      nodes,
      dateField: "Year",
      scale: "proportional",
      orientation: "horizontal",
      zoom: 0.4,
      viewportSpan: 720,
    });
    // 1969, 1970, 1971 should collapse into one minimized stack at 0.4x zoom
    expect(zoomedOut.clusters.length).toBe(2);
    expect(zoomedOut.clusters[0].items.length).toBe(3);
    expect(zoomedOut.clusters[0].label).toBe("1969 – 1971");

    const zoomedIn = computeChronicleLayout({
      nodes,
      dateField: "Year",
      scale: "proportional",
      orientation: "horizontal",
      zoom: 16,
      viewportSpan: 720,
    });
    // Zooming in separates the 3 events into individual branches
    expect(zoomedIn.clusters.length).toBe(4);
  });

  test("supports separate display label field, unscheduled tray, and clean markdown excerpts", () => {
    const nodes = [
      makeNode(
        1,
        "Battle of Dusk",
        { Order: 10, FantasyDate: "14th of Frostfall, 4E 201", Era: "Fourth Era" },
        "# Battle of Dusk\n\n**Heroic** stand at [[North Gate|the North Gate]] with `300` riders.",
      ),
      makeNode(2, "Undated Rumor", { Era: "Fourth Era" }),
    ];

    const layout = computeChronicleLayout({
      nodes,
      dateField: "Order",
      labelField: "FantasyDate",
      eraField: "Era",
      scale: "proportional",
      orientation: "horizontal",
      zoom: 1,
      viewportSpan: 720,
    });

    expect(layout.items.length).toBe(1);
    expect(layout.items[0].dateLabel).toBe("14th of Frostfall, 4E 201");
    expect(layout.items[0].era).toBe("Fourth Era");
    expect(layout.items[0].excerpt).toBe("Heroic stand at the North Gate with 300 riders.");
    expect(layout.unscheduled.length).toBe(1);
    expect(layout.unscheduled[0].title).toBe("Undated Rumor");

    // Explicit summary field overrides body excerpt
    const customSummary = extractChronicleExcerpt(
      makeNode(3, "Test", { Summary: "Short chronicle blurb." }, "Long body text"),
      "Summary",
    );
    expect(customSummary).toBe("Short chronicle blurb.");
  });

  test("prepareChronicleData + windowed layoutChronicleViewport + O(log N) findNearestCluster", () => {
    const nodes = Array.from({ length: 100 }, (_, i) =>
      makeNode(i + 1, `Year ${1900 + i * 2}`, { Year: 1900 + i * 2 }),
    );
    const prepared = prepareChronicleData({
      nodes,
      dateField: "Year",
      scale: "proportional",
    });
    const full = layoutChronicleViewport(prepared, {
      orientation: "horizontal",
      zoom: 8,
      viewportSpan: 800,
    });
    const windowed = layoutChronicleViewport(prepared, {
      orientation: "horizontal",
      zoom: 8,
      viewportSpan: 800,
      winMinPx: 2000,
      winMaxPx: 3200,
    });
    expect(windowed.ticks.length).toBeLessThan(full.ticks.length);
    expect(windowed.ticks.length).toBeGreaterThan(0);
    // Binary search matches exact nearest cluster
    const target = full.clusters[42];
    const hit = findNearestCluster(full.clusters, target.px + 2);
    expect(hit?.id).toBe(target.id);
  });
});
