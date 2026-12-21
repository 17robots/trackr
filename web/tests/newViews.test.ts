import { describe, expect, test } from "bun:test";
import {
  collectionFieldToFormField,
  computeBacklinks,
  displayWikilinkLabel,
  formatRelationIds,
  formatWikilinkOption,
  getUnresolvedWikilinkTargets,
  isBackingList,
  isSidebarHidden,
  listSelectableCollections,
  parseRelationIds,
  parseWikilinkValue,
  relationCandidatesAny,
  resolveCollectionNodes,
  resolveDynamicSelectChoices,
  resolveRelationNodes,
  selectSourceCollectionIdOf,
  type PageBlock,
  type TrackrNode,
} from "../src/api";
import { pageRowCount } from "../src/pageView";
import { VIEW_TYPES } from "../src/collectionEngine";
import { recommendViewsForCollection, VIEW_PRESETS } from "../src/collection/viewPresets";
import {
  atlasPinVisibleAtZoom,
  buildCollectionGraph,
  buildMatrixGrid,
  buildTreeHierarchy,
  buildYearHeatmap,
  detectDefaultAtlasLodField,
  matrixCellKey,
  parseAtlasLod,
  resolveAtlasPins,
  resolveLightboxMedia,
} from "../src/collectionViewsEngine";

function mkNode(
  id: number,
  title: string,
  props: Record<string, string | number | boolean> = {},
  extra: Partial<TrackrNode> = {},
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md: "",
    view_mode: "text",
    updated_at: "2026-06-15T12:00:00Z",
    models: [],
    props,
    ...extra,
  };
}

describe("collectionViewsEngine (v0.19.0 views)", () => {
  test("buildMatrixGrid groups on 2 axes and computes Pivot metrics & totals", () => {
    const nodes = [
      mkNode(1, "A", { priority: "High", status: "Todo", points: 5 }),
      mkNode(2, "B", { priority: "High", status: "Done", points: 8 }),
      mkNode(3, "C", { priority: "High", status: "Done", points: 2 }),
      mkNode(4, "D", { priority: "Low", status: "Todo", points: 3 }),
    ];
    const res = buildMatrixGrid({
      nodes,
      rowField: "priority",
      colField: "status",
      rowChoices: ["High", "Low"],
      colChoices: ["Todo", "Done"],
      labelOf: (n, f) => String(n.props[f] ?? ""),
      numberOf: (n, f) => (typeof n.props[f] === "number" ? (n.props[f] as number) : undefined),
      metric: "sum",
      valueField: "points",
    });
    expect(res.rowKeys).toEqual(["High", "Low"]);
    expect(res.colKeys).toEqual(["Todo", "Done"]);
    expect(res.cells.get(matrixCellKey("High", "Done"))?.items.length).toBe(2);
    expect(res.cells.get(matrixCellKey("High", "Done"))?.metricValue).toBe(10);
    expect(res.cells.get(matrixCellKey("High", "Done"))?.intensity).toBe(1);
    expect(res.rowTotals.get("High")).toBe(15);
    expect(res.colTotals.get("Todo")).toBe(8);
    expect(res.grandTotal).toBe(18);
  });

  test("buildTreeHierarchy nests by parent_id and by self-relation prop while breaking cycles", () => {
    const world = mkNode(1, "Aurelia");
    const region = mkNode(2, "Eastern Reach", { parent_ref: "1" }, { parent_id: 1 });
    const city = mkNode(3, "Oasia", { parent_ref: "Eastern Reach" }, { parent_id: 2 });
    const outpost = mkNode(4, "North Outpost", { parent_ref: "Oasia" }, { parent_id: 3 });

    const byParentId = buildTreeHierarchy([world, region, city, outpost], "");
    expect(byParentId.map((r) => [r.node.title, r.depth])).toEqual([
      ["Aurelia", 0],
      ["Eastern Reach", 1],
      ["Oasia", 2],
      ["North Outpost", 3],
    ]);

    const collapsed = buildTreeHierarchy([world, region, city, outpost], "parent_ref", new Set([2]));
    expect(collapsed.map((r) => r.node.title)).toEqual(["Aurelia", "Eastern Reach"]);

    // Cycle safety: A -> B -> A must not infinite-loop or drop nodes
    const cycA = mkNode(10, "CycA", { p: "CycB" });
    const cycB = mkNode(11, "CycB", { p: "CycA" });
    const cycRows = buildTreeHierarchy([cycA, cycB], "p");
    expect(cycRows.length).toBe(2);
  });

  test("buildCollectionGraph extracts wikilinks, relations, and supports force & hierarchy layouts", () => {
    const n1 = mkNode(1, "Oasia", { rival: "Iron Syndicate" }, { body_md: "Protected by [[Captain Vael]]." });
    const n2 = mkNode(2, "Captain Vael");
    const n3 = mkNode(3, "Iron Syndicate");

    const force = buildCollectionGraph({
      nodes: [n1, n2, n3],
      layout: "force",
      labelOf: (n, f) => String(n.props[f] ?? ""),
    });
    expect(force.nodes.length).toBe(3);
    expect(force.edges.some((e) => e.sourceId === 1 && e.targetId === 2 && e.kind === "wikilink")).toBe(true);

    const relOnly = buildCollectionGraph({
      nodes: [n1, n2, n3],
      edgeField: "rival",
      layout: "hierarchy",
      labelOf: (n, f) => String(n.props[f] ?? ""),
    });
    expect(relOnly.edges.length).toBe(1);
    expect(relOnly.edges[0].sourceId).toBe(1);
    expect(relOnly.edges[0].targetId).toBe(3);
    const pos1 = relOnly.nodes.find((g) => g.node.id === 1)!;
    const pos3 = relOnly.nodes.find((g) => g.node.id === 3)!;
    expect(pos3.y).toBeGreaterThan(pos1.y);
  });

  test("buildYearHeatmap aggregates dates, completed_dates, streaks, and totals", () => {
    const nodes = [
      mkNode(1, "Session 1", { date: "2026-03-10" }),
      mkNode(2, "Session 2", { date: "2026-03-11" }),
      mkNode(3, "Session 3", { date: "2026-03-12" }),
      mkNode(4, "Session 4", { date: "2026-03-12" }),
    ];
    const hm = buildYearHeatmap({
      nodes,
      year: 2026,
      dateField: "date",
      metric: "count",
    });
    expect(hm.totalEntries).toBe(4);
    expect(hm.activeDays).toBe(3);
    expect(hm.longestStreak).toBe(3);
    expect(hm.maxValue).toBe(2);
    const mar12 = hm.cells.find((c) => c.inYear && c.iso === "2026-03-12");
    expect(mar12?.items.length).toBe(2);
    expect(mar12?.level).toBe(4);

    // Habit completed_dates support
    const habit = mkNode(5, "Run", { completed_dates: "2026-01-01,2026-01-02,2026-01-04" });
    const hHm = buildYearHeatmap({
      nodes: [habit],
      year: 2026,
      dateField: "completed_dates",
      metric: "count",
    });
    expect(hHm.activeDays).toBe(3);
    expect(hHm.longestStreak).toBe(2);
  });

  test("resolveAtlasPins splits placed vs unplaced and clamps coordinates", () => {
    const nodes = [
      mkNode(1, "Oasia", { map_x: 47.5, map_y: 62 }),
      mkNode(2, "Unplaced City", {}),
      mkNode(3, "Edge", { map_x: 150, map_y: -5 }),
    ];
    const { placed, unplaced } = resolveAtlasPins({
      nodes,
      xField: "map_x",
      yField: "map_y",
      labelOf: (n, f) => String(n.props[f] ?? ""),
    });
    expect(placed.length).toBe(2);
    expect(unplaced.map((n) => n.title)).toEqual(["Unplaced City"]);
    expect(placed[1].xPct).toBe(99);
    expect(placed[1].yPct).toBe(1);
  });

  test("resolveLightboxMedia resolves custom image field, cover gradient, and first body image", () => {
    const nodes = [
      mkNode(1, "Custom", { art: "/api/v1/blobs/a.png" }),
      mkNode(2, "BodyImg", {}, { body_md: "Look:\n\n![citadel](https://example.com/c.jpg)" }),
      mkNode(3, "Gradient", { cover: "gradient:aurora" }),
    ];
    const items = resolveLightboxMedia(nodes, "art", "http://127.0.0.1:7331");
    expect(items[0].cover?.kind).toBe("image");
    expect(items[1].cover?.kind).toBe("image");
    expect(items[2].cover?.kind).toBe("gradient");
  });

  test("VIEW_TYPES and VIEW_PRESETS are alphabetized A-Z with descriptions", () => {
    const labels = VIEW_TYPES.map((v) => v.label);
    const sortedLabels = [...labels].sort((a, b) => a.localeCompare(b));
    expect(labels).toEqual(sortedLabels);
    expect(VIEW_TYPES.length).toBe(17);
    expect(VIEW_TYPES.every((v) => v.description.trim().length > 10)).toBe(true);

    const presetLabels = VIEW_PRESETS.map((p) => p.label);
    const sortedPresets = [...presetLabels].sort((a, b) => a.localeCompare(b));
    expect(presetLabels).toEqual(sortedPresets);
  });

  test("Atlas Level of Detail (LOD) parses tiers, numeric zoom, and filters pins by zoom", () => {
    expect(detectDefaultAtlasLodField(["Status", "tier", "map_x"])).toBe("tier");
    expect(parseAtlasLod("Major")).toEqual({ lodTier: 1, minZoom: 0.5, lodLabel: "Major" });
    expect(parseAtlasLod("City")).toEqual({ lodTier: 2, minZoom: 1.35, lodLabel: "Mid" });
    expect(parseAtlasLod("POI")).toEqual({ lodTier: 3, minZoom: 2.1, lodLabel: "Detail" });
    expect(parseAtlasLod("180%")).toEqual({ lodTier: 2, minZoom: 1.8, lodLabel: "180%+" });
    expect(parseAtlasLod("2.5x")).toEqual({ lodTier: 3, minZoom: 2.5, lodLabel: "2.5x+" });

    const nodes = [
      mkNode(1, "Capital", { map_x: 50, map_y: 50, tier: "Major" }),
      mkNode(2, "Harbor", { map_x: 52, map_y: 52, tier: "Mid" }),
      mkNode(3, "Tavern", { map_x: 52.5, map_y: 52.5, tier: "Detail" }),
    ];
    const { placed } = resolveAtlasPins({
      nodes,
      xField: "map_x",
      yField: "map_y",
      lodField: "tier",
      labelOf: (n, f) => String(n.props[f] ?? ""),
    });
    expect(placed.filter((p) => atlasPinVisibleAtZoom(p, 1.0, true)).map((p) => p.node.title)).toEqual([
      "Capital",
    ]);
    expect(placed.filter((p) => atlasPinVisibleAtZoom(p, 1.5, true)).map((p) => p.node.title)).toEqual([
      "Capital",
      "Harbor",
    ]);
    expect(placed.filter((p) => atlasPinVisibleAtZoom(p, 2.2, true)).map((p) => p.node.title)).toEqual([
      "Capital",
      "Harbor",
      "Tavern",
    ]);
    // Disabling LOD shows every pin regardless of zoom
    expect(placed.filter((p) => atlasPinVisibleAtZoom(p, 0.8, false)).length).toBe(3);
  });

  test("Relations support linking anything (pages, collections, canvases, rows) and multi-links", () => {
    expect(parseRelationIds("12, 34, 12")).toEqual([12, 34]);
    expect(formatRelationIds([])).toBe("");
    expect(formatRelationIds([7])).toBe(7);
    expect(formatRelationIds([7, 9])).toBe("7,9");

    const nodes = [
      mkNode(1, "Alpha Project", {}, { models: ["Project"] }),
      mkNode(2, "Standalone Note", {}, { view_mode: "text" }),
      mkNode(3, "Architecture Canvas", {}, { view_mode: "canvas" }),
      mkNode(4, "Tasks DB", {}, { view_mode: "collection" }),
      mkNode(5, "Trashed", { _trashed: "true" }),
      mkNode(6, "Template", { _page_template: "true" }),
    ];

    const cands = relationCandidatesAny(nodes, "Project", 2);
    // Excludes self (2), trashed (5), template (6); keeps Project first + canvas & collection!
    expect(cands.map((n) => n.id)).toEqual([1, 3, 4]);
    expect(resolveRelationNodes(nodes, "1,3").map((n) => n.title)).toEqual([
      "Alpha Project",
      "Architecture Canvas",
    ]);
  });

  test("recommendViewsForCollection suggests views matching columns and deprioritizes existing views", () => {
    const atlasRecs = recommendViewsForCollection({
      allColumns: ["map_x", "map_y", "Region", "tier"],
      numericColumns: ["map_x", "map_y"],
      existingViewTypes: ["table"],
    });
    expect(atlasRecs[0]?.type).toBe("atlas");
    expect(atlasRecs[0]?.patch.atlasLodField).toBe("tier");

    const pmRecs = recommendViewsForCollection({
      allColumns: ["Status", "Start Date", "End Date", "Hours"],
      numericColumns: ["Hours"],
      existingViewTypes: ["table", "board"],
      fieldTypes: { Status: "select", "Start Date": "date", "End Date": "date", Hours: "number" },
    });
    expect(pmRecs.some((r) => r.type === "timeline")).toBe(true);
    expect(pmRecs.some((r) => r.type === "chart")).toBe(true);
    // Board already exists so Timeline & Calendar/Chart should outrank it
    expect(pmRecs[0]?.type).toBe("timeline");
  });

  test("parseWikilinkValue, formatWikilinkOption, and displayWikilinkLabel handle linkable select values", () => {
    expect(parseWikilinkValue("[[Acme Corp]]")).toEqual({ target: "Acme Corp", label: "Acme Corp" });
    expect(parseWikilinkValue("[[Acme Corp|Acme]]")).toEqual({ target: "Acme Corp", label: "Acme" });
    expect(parseWikilinkValue("[[Acme Corp#Overview]]")).toEqual({
      target: "Acme Corp",
      label: "Acme Corp",
    });
    expect(parseWikilinkValue("Plain Label")).toBeNull();
    expect(formatWikilinkOption("Acme Corp")).toBe("[[Acme Corp]]");
    expect(formatWikilinkOption("[[Acme Corp]]")).toBe("[[Acme Corp]]");
    expect(displayWikilinkLabel("[[Acme Corp]]")).toBe("Acme Corp");
    expect(displayWikilinkLabel("Work for [[Acme Corp|Acme]] on [[Project Apollo]]")).toBe(
      "Work for Acme on Project Apollo",
    );
  });

  test("getUnresolvedWikilinkTargets indexes phantom links across props and body, and backlinks connect once page is created", () => {
    const existing = mkNode(1, "Existing Note");
    const entry1 = mkNode(2, "Shipped v1", {
      company: "[[Acme Corp]]",
      project: "[[Project Apollo]]",
    }, { body_md: "Worked with [[Existing Note]] and [[Photo.png]]" });
    const entry2 = mkNode(3, "Design review", {
      company: "[[Acme Corp]]",
      tags: "[[Project Apollo]], [[Q4 Launch]]",
    });

    const unresolved = getUnresolvedWikilinkTargets([existing, entry1, entry2]);
    expect(unresolved.map((u) => [u.title, u.count])).toEqual([
      ["Acme Corp", 2],
      ["Project Apollo", 2],
      ["Q4 Launch", 1],
    ]);
    expect(unresolved[0]?.propCols.has("company")).toBe(true);
    expect(unresolved[1]?.propCols.has("project")).toBe(true);
    expect(unresolved[1]?.propCols.has("tags")).toBe(true);

    // Later, when the user finally creates "Acme Corp", all prior chronicle rows show up as backlinks!
    const acmePage = mkNode(4, "Acme Corp");
    const afterNodes = [existing, entry1, entry2, acmePage];
    expect(getUnresolvedWikilinkTargets(afterNodes).map((u) => u.title)).toEqual([
      "Project Apollo",
      "Q4 Launch",
    ]);
    const backlinks = computeBacklinks(acmePage, afterNodes, {});
    expect(backlinks.map((b) => b.node.id).sort()).toEqual([2, 3]);
  });

  test("Select / Multi-select fields dynamically resolve choices from hidden or embedded collections", () => {
    const refPage = mkNode(10, "Reference Lists", {}, { view_mode: "text" });
    const companiesColPage = mkNode(
      20,
      "Companies",
      { _sidebar_hidden: "true" },
      { view_mode: "collection" },
    );
    expect(isSidebarHidden(companiesColPage)).toBe(true);
    expect(isSidebarHidden(refPage)).toBe(false);

    const acme = mkNode(21, "Acme Corp", { _collection: "col_companies" }, { parent_id: 20 });
    const globex = mkNode(22, "Globex", { _collection: "col_companies" }, { parent_id: 20 });
    const projA = mkNode(11, "Apollo", { _collection: "col_embedded_proj" }, { parent_id: 10 });

    const blocks: PageBlock[] = [
      {
        id: 100,
        workspace_id: 1,
        container_id: 20,
        kind: "collection",
        config_dcf: 'title = "Companies"\ncollection_tag = "col_companies"\n',
      },
      {
        id: 101,
        workspace_id: 1,
        container_id: 10,
        kind: "collection",
        config_dcf: 'title = "Projects"\ncollection_tag = "col_embedded_proj"\n',
      },
    ];
    const allNodes = [refPage, companiesColPage, acme, globex, projA];

    const selectable = listSelectableCollections(allNodes, blocks);
    expect(selectable.map((s) => [s.blockId, s.hidden, s.embedded, s.itemCount])).toEqual([
      [100, true, false, 2],
      [101, false, true, 1],
    ]);

    const companyField = collectionFieldToFormField({
      name: "Company",
      type: "select",
      sourceCollectionId: 100,
    });
    expect(selectSourceCollectionIdOf(companyField)).toBe(100);

    const resolved = resolveDynamicSelectChoices(companyField, allNodes, blocks);
    expect(resolved.sourceTitle).toBe("Companies");
    expect(resolved.choices).toEqual(["[[Acme Corp]]", "[[Globex]]"]);

    const embeddedField = collectionFieldToFormField({
      name: "Project",
      type: "multiselect",
      sourceCollectionId: 101,
    });
    expect(resolveDynamicSelectChoices(embeddedField, allNodes, blocks).choices).toEqual([
      "[[Apollo]]",
    ]);
  });

  test("private child backing lists stay isolated from parent collection rows and row counts", () => {
    const chronicle = mkNode(1, "Work Chronicle", {}, { view_mode: "collection" });
    const entry1 = mkNode(2, "Shipped v1", {}, { parent_id: 1 });
    const companiesBacking = mkNode(
      3,
      "Companies",
      { _sidebar_hidden: "true", _backing_list: "true" },
      { parent_id: 1, view_mode: "collection" },
    );
    const acme = mkNode(4, "Acme Corp", {}, { parent_id: 3 });
    expect(isBackingList(companiesBacking)).toBe(true);
    expect(isBackingList(chronicle)).toBe(false);

    const blocks: PageBlock[] = [
      {
        id: 200,
        workspace_id: 1,
        container_id: 1,
        kind: "collection",
        config_dcf: 'title = "Work Chronicle"\nitem_surface = "collection"\n',
      },
      {
        id: 201,
        workspace_id: 1,
        container_id: 3,
        kind: "collection",
        config_dcf: 'title = "Companies"\n',
      },
    ];
    const allNodes = [chronicle, entry1, companiesBacking, acme];

    // Even when parent collection has item_surface = "collection", private backing list never leaks as a row
    expect(resolveCollectionNodes(blocks[0], allNodes, blocks).map((n) => n.id)).toEqual([2]);
    expect(pageRowCount(chronicle, allNodes)).toBe(1);

    // Backing list itself resolves its items and shows as (private) in selectable collections
    expect(resolveCollectionNodes(blocks[1], allNodes, blocks).map((n) => n.id)).toEqual([4]);
    const selectable = listSelectableCollections(allNodes, blocks, 200);
    expect(selectable).toHaveLength(1);
    expect(selectable[0]).toMatchObject({
      blockId: 201,
      backing: true,
      hidden: true,
      embedded: false,
      itemCount: 1,
    });
    expect(selectable[0].label).toContain("(private)");
  });
});
