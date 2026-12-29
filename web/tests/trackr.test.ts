import { describe, expect, test } from "bun:test";
import { createEffect, createRoot, createSignal, flush } from "solid-js";
import { createKeySelector, shallowArrayEqual } from "../src/reactive";
import {
  BUILTIN_TEMPLATES,
  encodeFlatDcf,
  formatDateRangeDisplay,
  formatDateRangeValue,
  formatFileSize,
  isImageMime,
  mergeCollectionForm,
  parseCollectionFields,
  parseDateRange,
  rowTemplatesOf,
  templateList,
  parseFlatDcf,
  parseSavedViews,
  resolveBlobUrl,
  resolveCollectionNodes,
  resolveModelsForScope,
  type PageBlock,
  type FormField,
  type Model,
  type SavedBaseView,
  type TrackrNode,
} from "../src/api";
import { compileFilterScript, evaluateExpr, evaluateFormula, evaluateRollup, type ExprEnv, type FormulaVal } from "../src/formulas";
import { addDays, isoDate, isoDayPrefix, monthStartIso, pad2, parseIsoDay, todayIso } from "../src/dates";
import { renderMathHtml } from "../src/mathRender";
import { componentOwnsKey, resolveShortcutScope, type ShortcutFacts } from "../src/shortcuts";
import { pageKeyAction, siblingStep } from "../src/pageKeys";
import { peekBlockItem, peekCanvasSummary, peekCollectionRows } from "../src/pagePeekPreview";
import { uniqueTitle } from "../src/app/workspaceHelpers";
import { isPageTile, pageTileTarget, pageTileTargetId } from "../src/pageTile";
import {
  evalReportExpr,
  evaluateStudioSpec,
  firstUnusedName,
  renderStudioDocument,
  type ReportDocSpec,
} from "../src/reportStudio";
import { renderReportDocument } from "../src/reportRunner";
import { encodeReportConfig, parseReportBlock, type ReportDef } from "../src/reports";
import { defaultDocStyle, defaultReportSpec } from "../src/reportStudio/spec";
import {
  blankAutomation,
  describeTrigger,
  encodeAutomationConfig,
  parseAutomationBlock,
} from "../src/automations/model";
import {
  inferCsvPropValue,
  parseCsvForCollection,
  parseMarkdownWithFrontmatter,
} from "../src/vaultTransfer";
import {
  buildWorkspaceZip,
  collectionToCsv,
  collectionToJson,
  collectionToMarkdown,
  markdownToHtml,
  nodeToMarkdown,
  pageToHtml,
  safeUrl,
  sanitizeZipSegment,
} from "../src/exporting";
import { detectRecurrenceRule, expandRecurrenceInRange } from "../src/calendarRecurrence";
import {
  boardGrouping,
  collectColumns,
  groupValueForColumn,
  matchesFilters,
  parseHttpUrl,
  UNASSIGNED_GROUP,
} from "../src/collectionEngine";
import { followWikilink } from "../src/markdownHelpers";
import { collectionCreateOpts } from "../src/canvas/collectionBlocks";
import {
  cleanQuickAddProps,
  groupNodesByValue,
  inferQuickAddProps,
  pastedListItems,
  removeFieldFromViews,
  renameFieldInViews,
  sortByManualOrder,
  sortByRules,
  sortFieldLabel,
  summarizeColumn,
  VIRTUAL_TABLE_MIN_ROWS,
  virtualRowWindow,
} from "../src/collection/collectionHelpers";
import {
  normalizeObsidianWikilinks,
  parseNotionDateValue,
  planNotionImport,
  planObsidianImport,
  stripNotionId,
} from "../src/importers";
import {
  anchorPointForSide,
  bestSidesForEdge,
  cardsInsideGroup,
  computeCanvasBounds,
  computeEdgeCurve,
  isCanvasPageNode,
  parseCanvasDocument,
  serializeCanvasDocument,
} from "../src/canvasDiagram";

import { EditorState, Text, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  duplicateLinesDown,
  handleSmartBackspace,
  handleSmartEnter,
  indentListLine,
  moveLinesVertically,
  toggleLinePrefix,
  toggleTaskLine,
  toggleWrapSelection,
  wrapAsLink,
} from "../src/editor/commands";
import { findWikilinkAtPos, formatAttachmentMarkdown } from "../src/editor/editorHelpers";
import { resolveTransclusionData } from "../src/editor/transclusion";

function makeNode(partial: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    id: partial.id,
    workspace_id: 1,
    parent_id: partial.parent_id === undefined ? 1 : partial.parent_id,
    kind: "page",
    title: partial.title,
    body_md: partial.body_md ?? "",
    view_mode: partial.view_mode ?? "",
    updated_at: partial.updated_at ?? "2026-12-06T00:00:00Z",
    models: partial.models ?? [],
    props: partial.props ?? {},
  };
}

function makeBlock(partial: Partial<PageBlock> & { id: number; kind: string }): PageBlock {
  return {
    id: partial.id,
    workspace_id: 1,
    container_id: partial.container_id ?? 1,
    kind: partial.kind,
    config_dcf: partial.config_dcf ?? "",
  };
}

describe("DCF parsing & collection resolution", () => {
  test("encodeFlatDcf / parseFlatDcf round-trips colons, quotes, and values", () => {
    const input = {
      title: "Q4 Sprint: Core",
      model: "New Name",
      collection_tag: "col_123",
      default_template_id: "node_42",
    };
    const encoded = encodeFlatDcf(input);
    const decoded = parseFlatDcf(encoded);
    expect(decoded.title).toBe("Q4 Sprint: Core");
    expect(decoded.model).toBe("New Name");
    expect(decoded.collection_tag).toBe("col_123");
    expect(decoded.default_template_id).toBe("node_42");
  });

  test("resolveCollectionNodes isolates by collection_tag and excludes templates & trashed nodes", () => {
    const colA = makeBlock({
      id: 10,
      kind: "collection",
      container_id: 1,
      config_dcf: encodeFlatDcf({ title: "Tasks", model: "Task", collection_tag: "tag_a" }),
    });
    const colB = makeBlock({
      id: 11,
      kind: "collection",
      container_id: 1,
      config_dcf: encodeFlatDcf({ title: "Other Tasks", model: "Task", collection_tag: "tag_b" }),
    });
    const nodes: TrackrNode[] = [
      makeNode({ id: 1, kind: "page", parent_id: null, title: "Home" }),
      makeNode({ id: 2, title: "Task A1", models: ["Task"], props: { _collection: "tag_a" } }),
      makeNode({ id: 3, title: "Task B1", models: ["Task"], props: { _collection: "tag_b" } }),
      makeNode({
        id: 4,
        title: "Template",
        models: ["Task"],
        props: { _collection: "tag_a", _page_template: "true", _template_collection: "10" },
      }),
      makeNode({
        id: 5,
        title: "Trashed",
        models: ["Task"],
        props: { _collection: "tag_a", _trashed: "true" },
      }),
    ];

    const resA = resolveCollectionNodes(colA, nodes, [colA, colB]);
    expect(resA.map((n) => n.id)).toEqual([2]);

    const resB = resolveCollectionNodes(colB, nodes, [colA, colB]);
    expect(resB.map((n) => n.id)).toEqual([3]);
  });

  test("parseSavedViews & mergeCollectionForm handle custom fields and defaults", () => {
    const cfg = parseFlatDcf(
      encodeFlatDcf({
        fields_json: JSON.stringify([
          { name: "Hours", type: "number" },
          { name: "Due", type: "date" },
        ]),
      }),
    );
    const specs = parseCollectionFields(cfg);
    expect(specs.length).toBe(2);
    const form = mergeCollectionForm(undefined, specs, "Logs")!;
    expect(form.fields.map((f) => f.name)).toEqual(["Hours", "Due"]);
    const views = parseSavedViews(cfg, "table");
    expect(views.length).toBeGreaterThanOrEqual(1);
    expect(views[0].type).toBe("table");
  });
});

describe("Formulas & filter scripts", () => {
  test("evaluateFormula handles arithmetic, rounding, conditionals, and string helpers", () => {
    const n = makeNode({
      id: 10,
      title: "Build Actuator",
      props: { hours: 3.5, rate: 120, status: "done" },
    });
    const total = evaluateFormula(n, "round(hours * rate, 2)", [n]);
    expect(total.numeric).toBe(420);
    expect(total.display).toBe("420");

    const badge = evaluateFormula(n, 'if(status == "done", "Complete", "Open")', [n]);
    expect(badge.display).toBe("Complete");
  });

  test("compileFilterScript filters rows by expression", () => {
    const a = makeNode({ id: 1, title: "Alpha", props: { score: 90, status: "active" } });
    const b = makeNode({ id: 2, title: "Beta", props: { score: 40, status: "archived" } });
    const compiled = compileFilterScript('score >= 80 && status == "active"');
    if (!compiled.ok) throw new Error(compiled.error);
    const ctx = {
      allNodes: [a, b],
      resolveField: (node: TrackrNode, name: string) =>
        name === "title" ? node.title : node.props[name],
    };
    expect(compiled.test(a, ctx)).toBe(true);
    expect(compiled.test(b, ctx)).toBe(false);
  });
});

describe("Output Studio math & expression engine", () => {
  test("renderMathHtml handles empty input safely and renders fractions & Greek", () => {
    expect(renderMathHtml("")).toBe("");
    const html = renderMathHtml("\\frac{\\alpha + \\beta}{2}");
    expect(html).toContain("α");
    expect(html).toContain("β");
    expect(html).toContain("math-frac");
  });

  test("evalReportExpr computes chained totals", () => {
    const res = evalReportExpr("round(subtotal * (1 + tax_rate), 2)", {
      vars: { subtotal: 250, tax_rate: 0.08 },
      sourcesByName: {},
      currencySymbol: "$",
    });
    if (!res.ok) throw new Error(res.error);
    expect(res.value).toBe(270);
  });
});

describe("CSV & Markdown vault transfer", () => {
  test("parseCsvForCollection parses quoted commas, escaped quotes, and infers types", () => {
    const csv = [
      'Title,Hours,Billable,Notes,Date',
      '"Design, Rev 2",4.5,true,"Said ""ship it""",2026-12-15',
      'QA Pass,2,false,Clean,2026-12-16',
    ].join("\r\n");

    const parsed = parseCsvForCollection(csv);
    expect(parsed.rows.length).toBe(2);
    expect(parsed.rows[0].title).toBe("Design, Rev 2");
    expect(parsed.rows[0].props.Hours).toBe(4.5);
    expect(parsed.rows[0].props.Billable).toBe(true);
    expect(parsed.rows[0].props.Notes).toBe('Said "ship it"');
    expect(parsed.rows[0].props.Date).toBe("2026-12-15");
    expect(inferCsvPropValue("no")).toBe("no");
  });

  test("collectionToCsv -> parseCsvForCollection round-trips cleanly", () => {
    const nodes = [
      makeNode({ id: 1, title: "Sprint 1, Part A", props: { Status: "Done", Points: 8 } }),
      makeNode({ id: 2, title: "Sprint 2", props: { Status: "Todo", Points: 5 } }),
    ];
    const csv = collectionToCsv(nodes, ["Status", "Points", "_internal"]);
    expect(csv).not.toContain("_internal");
    const back = parseCsvForCollection(csv);
    expect(back.rows.length).toBe(2);
    expect(back.rows[0].title).toBe("Sprint 1, Part A");
    expect(back.rows[0].props.Points).toBe(8);
  });

  test("nodeToMarkdown emits clean YAML frontmatter without internal keys", () => {
    const md = nodeToMarkdown(
      makeNode({
        id: 7,
        title: "Design Doc",
        kind: "page",
        models: ["Spec"],
        props: { status: "review", priority: 1, _collection: "col_7" },
        body_md: "# Overview\nDetails here.",
      }),
    );
    expect(md).toContain('title: "Design Doc"');
    expect(md).toContain('models: ["Spec"]');
    expect(md).toContain('status: "review"');
    expect(md).toContain("priority: 1");
    expect(md).not.toContain("_collection");
    expect(md).toContain("# Overview\nDetails here.");
  });
});

describe("Extracted collectionEngine modules", () => {
  test("matchesFilters & boardGrouping filter and group items cleanly", () => {
    const n1 = makeNode({ id: 1, title: "Fix motor", props: { status: "Todo", hours: 4 } });
    const n2 = makeNode({ id: 2, title: "Ship UI", props: { status: "Done", hours: 1 } });
    const pass = matchesFilters(
      n1,
      [{ id: "f1", field: "hours", op: "gt", value: "2" }],
      [n1, n2],
    );
    expect(pass).toBe(true);
    const fail = matchesFilters(
      n2,
      [{ id: "f1", field: "hours", op: "gt", value: "2" }],
      [n1, n2],
    );
    expect(fail).toBe(false);

    const grouped = boardGrouping([n1, n2], undefined, "status", [n1, n2]);
    expect(grouped.groupKey).toBe("status");
    expect(grouped.columns.map(([k]) => k)).toEqual(["Todo", "Done"]);
  });
});

describe("Markdown frontmatter import & Calendar recurrence", () => {
  test("parseMarkdownWithFrontmatter parses single notes and multi-note bundles", () => {
    const single = `---
title: "Q4 Architecture"
models: ["Spec"]
priority: 2
billable: true
due: 2026-12-20
---

# Architecture Notes
Details here.`;
    const parsed = parseMarkdownWithFrontmatter(single, "fallback.md");
    expect(parsed.length).toBe(1);
    expect(parsed[0].title).toBe("Q4 Architecture");
    expect(parsed[0].models).toEqual(["Spec"]);
    expect(parsed[0].props.priority).toBe(2);
    expect(parsed[0].props.billable).toBe(true);
    expect(parsed[0].props.due).toBe("2026-12-20");
    expect(parsed[0].body_md).toContain("Details here.");

    const bundle = `<!-- trackr-node-id: 1 -->\n---\ntitle: "First"\n---\nBody 1\n\n<!-- trackr-node-id: 2 -->\n---\ntitle: "Second"\n---\nBody 2`;
    const multi = parseMarkdownWithFrontmatter(bundle);
    expect(multi.map((x) => x.title)).toEqual(["First", "Second"]);
    expect(multi[1].body_md).toBe("Body 2");
  });

  test("detectRecurrenceRule & expandRecurrenceInRange project weekly, weekdays, and monthly events", () => {
    const ev = makeNode({ id: 9, title: "Standup", props: { repeat: "weekly" } });
    expect(detectRecurrenceRule(ev)).toBe("weekly");

    const weekly = expandRecurrenceInRange("2026-12-01", "weekly", "2026-12-01", "2026-12-31");
    expect(weekly).toEqual(["2026-12-08", "2026-12-15", "2026-12-22", "2026-12-29"]);

    const weekdays = expandRecurrenceInRange("2026-12-03", "weekdays", "2026-12-01", "2026-12-08");
    // 2026-12-04 (Fri), skips Dec 5 (Sat) & Dec 6 (Sun), includes Dec 7 (Mon) & Dec 8 (Tue)
    expect(weekdays).toEqual(["2026-12-04", "2026-12-07", "2026-12-08"]);

    const monthly = expandRecurrenceInRange("2026-01-31", "monthly", "2026-02-01", "2026-04-30");
    expect(monthly).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
  });
});

describe("Reactive redraw minimization", () => {
  test("shallowArrayEqual compares arrays by element identity", () => {
    const a = { id: 1 };
    const b = { id: 2 };
    expect(shallowArrayEqual([a, b], [a, b])).toBe(true);
    expect(shallowArrayEqual(["Todo", "Done"], ["Todo", "Done"])).toBe(true);
    expect(shallowArrayEqual(["Todo", "Done"], ["Todo", "Doing"])).toBe(false);
    expect(shallowArrayEqual([a], [a, b])).toBe(false);
  });

  test("createKeySelector notifies only the 2 affected rows out of 50 on focus change", () => {
    let dispose!: () => void;
    const runs = new Array<number>(50).fill(0);
    const states = new Array<boolean>(50).fill(false);

    createRoot((d) => {
      dispose = d;
      const [active, setActive] = createSignal<number | null>(0);
      const isSelected = createKeySelector(active);

      for (let i = 0; i < 50; i++) {
        const idx = i;
        createEffect(
          () => isSelected(idx),
          (v) => {
            runs[idx]++;
            states[idx] = v;
          },
        );
      }

      flush();
      expect(states[0]).toBe(true);
      expect(states[1]).toBe(false);
      // Reset counts after initial mount
      runs.fill(0);

      // Move focus from row 0 -> row 17: ONLY rows 0 and 17 should re-run!
      setActive(17);
      flush();
      expect(states[0]).toBe(false);
      expect(states[17]).toBe(true);
      expect(runs[0]).toBe(1);
      expect(runs[17]).toBe(1);
      const totalOtherRuns = runs.reduce(
        (acc, r, idx) => (idx === 0 || idx === 17 ? acc : acc + r),
        0,
      );
      expect(totalOtherRuns).toBe(0);
    });

    dispose();
  });
});

describe("Local blob & attachment helpers", () => {
  test("isImageMime detects image MIME types and image filename extensions", () => {
    expect(isImageMime("image/png")).toBe(true);
    expect(isImageMime("image/webp", "file.bin")).toBe(true);
    expect(isImageMime("application/octet-stream", "diagram.JPG")).toBe(true);
    expect(isImageMime("application/pdf", "spec.pdf")).toBe(false);
  });

  test("formatFileSize formats bytes, KB, and MB cleanly", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(48 * 1024)).toBe("48 KB");
    expect(formatFileSize(3.5 * 1024 * 1024)).toBe("3.5 MB");
  });

  test("resolveBlobUrl prefixes /api/v1/blobs/ with server baseUrl and preserves absolute URLs", () => {
    expect(resolveBlobUrl("http://127.0.0.1:7331/", "/api/v1/blobs/abc123")).toBe(
      "http://127.0.0.1:7331/api/v1/blobs/abc123",
    );
    expect(resolveBlobUrl("http://127.0.0.1:7331", "https://example.com/pic.png")).toBe(
      "https://example.com/pic.png",
    );
    expect(resolveBlobUrl(undefined, "/api/v1/blobs/abc123")).toBe("/api/v1/blobs/abc123");
  });

  test("parseDateRange, formatDateRangeValue, and formatDateRangeDisplay handle single dates and ranges", () => {
    expect(parseDateRange("2026-12-10")).toEqual({ start: "2026-12-10", end: "" });
    expect(parseDateRange("2026-12-10 -> 2026-12-14")).toEqual({
      start: "2026-12-10",
      end: "2026-12-14",
    });
    expect(parseDateRange("2026-12-10 → 2026-12-12")).toEqual({
      start: "2026-12-10",
      end: "2026-12-12",
    });
    expect(formatDateRangeValue("2026-12-10", "")).toBe("2026-12-10");
    expect(formatDateRangeValue("2026-12-10", "2026-12-10")).toBe("2026-12-10");
    expect(formatDateRangeValue("2026-12-10", "2026-12-14")).toBe("2026-12-10 -> 2026-12-14");
    expect(formatDateRangeDisplay("2026-12-10 -> 2026-12-14")).toBe("2026-12-10 → 2026-12-14");
  });
});

describe("Obsidian & Notion importers", () => {
  test("planObsidianImport converts hub + ```base``` views, multi-line YAML lists, path links, and .canvas", () => {
    expect(normalizeObsidianWikilinks("[[Campaigns/Summer 2026/Session 9|Session 9]]")).toBe(
      "[[Session 9]]",
    );
    expect(normalizeObsidianWikilinks("[[Worlds/Erganhelm/Articles/Arboros|Realm Tree]]")).toBe(
      "[[Arboros|Realm Tree]]",
    );

    const plan = planObsidianImport([
      {
        path: "Erganhelm/Erganhelm.md",
        name: "Erganhelm.md",
        text: `---
type: world
---
\`\`\`meta-bind-button
label: New article
\`\`\`
# Erganhelm
Outline: [[Arboros]]

\`\`\`base
views:
  - type: table
    name: All Articles
    order:
      - file.name
      - type
      - status
    sort:
      - property: file.name
        direction: ASC
  - type: table
    name: Timeline
    filters: file.hasProperty("year")
    order:
      - year
      - file.name
    sort:
      - property: year
        direction: ASC
  - type: table
    name: Places
    filters: (type == "place" || type == "polity")
    groupBy:
      property: subtype
\`\`\`
`,
      },
      {
        path: "Erganhelm/Articles/The Bastion.md",
        name: "The Bastion.md",
        text: `---
world: Erganhelm
type: place
subtype: settlement
status: stub
year: 7000
affiliations:
  - "[[Plo Thait]]"
  - "[[House Arbessan]]"
---
# History
- [[Campaigns/Summer 2026/Session 9|Session 9]]: takeover began.`,
      },
      {
        path: "Erganhelm/Outpost Chart.canvas",
        name: "Outpost Chart.canvas",
        text: JSON.stringify({
          nodes: [
            { id: "a", type: "text", text: "[[Outpost 1]]\nRelay" },
            { id: "b", type: "text", text: "~~[[Outpost 2]]~~\nBurned" },
          ],
          edges: [{ id: "e1", fromNode: "a", toNode: "b" }],
        }),
      },
      {
        path: "Erganhelm/_templates/World.md",
        name: "World.md",
        text: "# Template",
      },
    ]);

    expect(plan.stats.docs).toBe(2); // Erganhelm hub + Outpost Chart canvas doc
    expect(plan.stats.skipped).toBe(1); // _templates skipped
    const hub = plan.docs.find((d) => d.title === "Erganhelm")!;
    expect(hub.body_md).not.toContain("meta-bind-button");
    expect(hub.body_md).not.toContain("```base");
    expect(hub.embeddedCollections?.length).toBe(1);
    const col = hub.embeddedCollections![0];
    expect(col.views.map((v) => v.name)).toEqual(["All Articles", "Timeline", "Places"]);
    expect(col.views[1].filterScript).toBe('year != ""');
    expect(col.views[2].groupBy).toBe("subtype");
    expect(col.items.length).toBe(1);
    expect(col.items[0].props.affiliations).toBe("[[Plo Thait]], [[House Arbessan]]");
    expect(col.items[0].props.year).toBe(7000);
    expect(col.items[0].body_md).toContain("[[Session 9]]");

    const canvasDoc = plan.docs.find((d) => d.title === "Outpost Chart")!;
    expect(canvasDoc.view).toBe("canvas");
    expect(canvasDoc.props.icon).toBe("❖");
    const parsedCanvas = parseCanvasDocument(canvasDoc.body_md);
    expect(parsedCanvas.nodes.length).toBe(2);
    expect(parsedCanvas.edges.length).toBe(1);
    expect(parsedCanvas.edges[0].fromNode).toBe("a");
    expect(parsedCanvas.edges[0].toNode).toBe("b");

    // Deepest-first hub resolution + folders become Collections (with .base views applied!)
    const multiHub = planObsidianImport([
      {
        path: "Main/Home.md",
        name: "Home.md",
        text: "# Home\n```base\nviews:\n  - type: table\n    name: Inbox\n```\n",
      },
      {
        path: "Main/Inbox/Idea.md",
        name: "Idea.md",
        text: "# Idea",
      },
      {
        path: "Main/Worlds/Worlds.base",
        name: "Worlds.base",
        text: "views:\n  - type: cards\n    name: World Gallery\n",
      },
      {
        path: "Main/Worlds/Erganhelm/Erganhelm.md",
        name: "Erganhelm.md",
        text: "# Erganhelm\n```base\nviews:\n  - type: table\n    name: All Articles\n```\n",
      },
      {
        path: "Main/Worlds/Erganhelm/Articles/Oasia.md",
        name: "Oasia.md",
        text: "---\ntype: place\n---\nOasis town.",
      },
    ]);
    const worldsCol = multiHub.standaloneCollections.find((c) => c.title === "Worlds")!;
    expect(worldsCol.views[0].name).toBe("World Gallery");
    expect(worldsCol.views[0].type).toBe("cards");
    const ergHub = worldsCol.items.find((d) => d.title === "Erganhelm")!;
    const homeHub = multiHub.docs.find((d) => d.title === "Home")!;
    expect(ergHub.embeddedCollections?.[0].items.map((i) => i.title)).toEqual(["Oasia"]);
    expect(homeHub.embeddedCollections?.[0].items.map((i) => i.title)).toEqual(["Idea"]);
  });

  test("planNotionImport strips UUIDs, converts dates & callouts, and merges CSV rows with MD page bodies", () => {
    expect(stripNotionId("Project Hub 1a2b3c4d5e6f7890abcdef1234567890.md")).toBe("Project Hub");
    expect(stripNotionId("Tasks 9f8e7d6c5b4a3210fedcba0987654321_all.csv")).toBe("Tasks");
    expect(parseNotionDateValue("December 10, 2026 → December 14, 2026")).toBe(
      "2026-12-10 -> 2026-12-14",
    );

    const plan = planNotionImport([
      {
        path: "Export/Tasks 9f8e7d6c5b4a3210fedcba0987654321_all.csv",
        name: "Tasks 9f8e7d6c5b4a3210fedcba0987654321_all.csv",
        text: `Name,Status,Due,Done\nShip Release,In Progress,"December 10, 2026 → December 14, 2026",No\n`,
      },
      {
        path: "Export/Tasks 9f8e7d6c5b4a3210fedcba0987654321/Ship Release 11112222333344445555666677778888.md",
        name: "Ship Release 11112222333344445555666677778888.md",
        text: `# Ship Release

Status: In Progress
Due: December 10, 2026 → December 14, 2026

<aside>
Remember to tag the release!
</aside>

See [Design Spec](Design%20Spec%20aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.md).`,
      },
      {
        path: "Export/Design Spec aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.md",
        name: "Design Spec aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.md",
        text: `# Design Spec

Owner: Alice

Architecture overview.`,
      },
    ]);

    expect(plan.standaloneCollections.length).toBe(1);
    const db = plan.standaloneCollections[0];
    expect(db.title).toBe("Tasks");
    expect(db.items.length).toBe(1);
    expect(db.items[0].props.Due).toBe("2026-12-10 -> 2026-12-14");
    expect(db.items[0].props.Done).toBe(false);
    expect(db.items[0].body_md).toContain("> [!note]");
    expect(db.items[0].body_md).toContain("[[Design Spec]]");

    expect(plan.docs.length).toBe(1);
    expect(plan.docs[0].title).toBe("Design Spec");
    expect(plan.docs[0].props.Owner).toBe("Alice");
  });
});

describe("Block rows in the text (docEmbeds)", () => {
  const blk = (id: number) => ({
    id,
    workspace_id: 1,
    container_id: 5,
    kind: "collection",
    config_dcf: "",
  });
  const body = "A\n\n:::trackr-embed 1:::\n\nB\n\n:::trackr-embed 2:::\n\nC";

  test("a row marker writes and reads back; one full-width block keeps the embed form", async () => {
    const { formatBlockRow, parseBlockLine, isBlockMarkerLine } = await import("../src/docEmbeds");
    const row = [{ w: 6, items: [12, 13] }, { w: 6, items: [14] }];
    expect(formatBlockRow(row)).toBe(":::trackr-row 6:12,13 6:14:::");
    expect(parseBlockLine(":::trackr-row 6:12,13 6:14:::")).toEqual(row);
    expect(formatBlockRow([{ w: 12, items: [7] }])).toBe(":::trackr-embed 7:::");
    expect(parseBlockLine(":::trackr-embed 7:::")).toEqual([{ w: 12, items: [7] }]);
    expect(isBlockMarkerLine(":::trackr-row 6:1 6:2:::")).toBe(true);
    expect(parseBlockLine("Some text")).toBeNull();
  });

  test("the reader is forgiving: unknown ids go, widths rebalance, more than 4 columns clamp, duplicates keep the first", async () => {
    const { bodyRows, sanitizeRow } = await import("../src/docEmbeds");
    const valid = (id: number) => [1, 2, 3].includes(id);
    // An unknown id is dropped from its stack; a column left empty goes and the rest even out.
    expect(bodyRows("x\n:::trackr-row 6:1,99 6:2:::", valid)[0].row).toEqual([{ w: 6, ids: [1] }, { w: 6, ids: [2] }]);
    expect(bodyRows(":::trackr-row 4:1 4:99 4:2:::", valid)[0].row).toEqual([{ w: 6, ids: [1] }, { w: 6, ids: [2] }]);
    // Widths that don't sum to 12 are made even; widths that do are kept.
    expect(bodyRows(":::trackr-row 5:1 5:2:::", valid)[0].row).toEqual([{ w: 6, ids: [1] }, { w: 6, ids: [2] }]);
    expect(bodyRows(":::trackr-row 8:1 4:2:::", valid)[0].row).toEqual([{ w: 8, ids: [1] }, { w: 4, ids: [2] }]);
    // A fifth column stacks into the fourth.
    const five = [1, 2, 3, 4, 5].map((id) => ({ w: 2, items: [id] }));
    expect(sanitizeRow(five, () => true, new Set())).toEqual([
      { w: 3, items: [1] },
      { w: 3, items: [2] },
      { w: 3, items: [3] },
      { w: 3, items: [4, 5] },
    ]);
    // A block named twice is kept the first time only; a line left with nothing goes.
    const dup = bodyRows(":::trackr-row 1 2 1:::\n:::trackr-embed 2:::", valid);
    expect(dup.map((r) => r.row)).toEqual([[{ w: 6, ids: [1] }, { w: 6, ids: [2] }]]);
    // No widths at all reads as even columns.
    expect(bodyRows(":::trackr-row 1 2 3:::", valid)[0].row.map((c) => c.w)).toEqual([4, 4, 4]);
  });

  test("the editor's text writes rows the clean way and adds nothing for blocks it doesn't name", async () => {
    const { normalizeBlockMarkers } = await import("../src/docEmbeds");
    const blocks = [blk(1), blk(2), blk(3)];
    // Every block is placed by core add_block: a block the text doesn't name is not appended.
    expect(normalizeBlockMarkers("Intro", blocks)).toBe("Intro");
    // A row naming an unknown block is cleaned up.
    expect(normalizeBlockMarkers("Intro\n\n:::trackr-row 5:1,99 5:2:::\n\nOutro", blocks)).toBe(
      "Intro\n\n:::trackr-row 6:1 6:2:::\n\nOutro",
    );
    // A marker for a block that is gone is dropped; a trailing row gets a line to type on.
    expect(normalizeBlockMarkers("Intro\n\n:::trackr-embed 999:::", [blk(1)])).toBe("Intro\n");
    expect(normalizeBlockMarkers("Intro\n\n:::trackr-embed 1:::", [blk(1)])).toBe("Intro\n\n:::trackr-embed 1:::\n");
  });

  test("drops, resizes and removals rewrite the rows and rebalance their columns", async () => {
    const {
      dropBlockOnBlock,
      dropBlockAtLine,
      resizeRowColumns,
      equalizeRow,
      removeBlockFromBody,
      insertBlockRowAfter,
      stripAllEmbedMarkers,
      markedBlockIds,
    } = await import("../src/docEmbeds");
    const two = dropBlockOnBlock(body, 2, 1, "right");
    expect(two).toBe("A\n\n:::trackr-row 6:1 6:2:::\n\nB\n\nC");
    expect(dropBlockOnBlock(body, 2, 1, "below")).toBe(
      "A\n\n:::trackr-embed 1:::\n\n:::trackr-embed 2:::\n\nB\n\nC",
    );
    const resized = resizeRowColumns(two, 1, 0, 8, 4);
    expect(resized).toBe("A\n\n:::trackr-row 8:1 4:2:::\n\nB\n\nC");
    expect(equalizeRow(resized, 1)).toBe(two);
    expect(removeBlockFromBody(two, 2)).toBe("A\n\n:::trackr-embed 1:::\n\nB\n\nC");
    expect(dropBlockAtLine(two, 2, 0)).toBe(":::trackr-embed 2:::\n\nA\n\n:::trackr-embed 1:::\n\nB\n\nC");
    expect(insertBlockRowAfter(two, 1, 3)).toBe(
      "A\n\n:::trackr-row 6:1 6:2:::\n\n:::trackr-embed 3:::\n\nB\n\nC",
    );
    expect(stripAllEmbedMarkers(two)).toBe("A\n\nB\n\nC");
    expect(markedBlockIds(two)).toEqual([1, 2]);
  });

  test("a lone block moves up and down one paragraph or one row at a time; the text never changes", async () => {
    const { moveBlockVertically: move, stripAllEmbedMarkers } = await import("../src/docEmbeds");
    // Down: past paragraph B, then trades places with row 2, then past C; at the end nothing moves.
    const d1 = move(body, 1, 1);
    expect(d1).toBe("A\n\nB\n\n:::trackr-embed 1:::\n\n:::trackr-embed 2:::\n\nC");
    const d2 = move(d1, 1, 1);
    expect(d2).toBe("A\n\nB\n\n:::trackr-embed 2:::\n\n:::trackr-embed 1:::\n\nC");
    const d3 = move(d2, 1, 1);
    expect(d3).toBe("A\n\nB\n\n:::trackr-embed 2:::\n\nC\n\n:::trackr-embed 1:::");
    expect(move(d3, 1, 1)).toBe(d3);
    expect(move(`${d3}\n\n`, 1, 1)).toBe(`${d3}\n\n`);
    // Up: past A to the top; at the top nothing moves.
    const u1 = move(body, 1, -1);
    expect(u1).toBe(":::trackr-embed 1:::\n\nA\n\nB\n\n:::trackr-embed 2:::\n\nC");
    expect(move(u1, 1, -1)).toBe(u1);
    // Back up the same steps brings back the body.
    expect(move(move(move(d3, 1, -1), 1, -1), 1, -1)).toBe(body);
    for (const x of [d1, d2, d3, u1]) expect(stripAllEmbedMarkers(x)).toBe("A\n\nB\n\nC");
    // A row right against its text keeps no blank line it didn't have.
    expect(move("A\n:::trackr-embed 1:::\nB", 1, 1)).toBe("A\nB\n:::trackr-embed 1:::");
    expect(move("one\ntwo\n\n:::trackr-embed 1:::", 1, -1)).toBe(":::trackr-embed 1:::\n\none\ntwo");
  });

  test("a heading with its lines, a list and a whole code fence each count as one step", async () => {
    const { moveBlockVertically: move } = await import("../src/docEmbeds");
    const fence = "```js\nx\n\n:::trackr-embed 2:::\n```";
    const doc = `# Title\nIntro line\n\n- one\n- two\n\n${fence}\n\n:::trackr-embed 1:::`;
    const u1 = move(doc, 1, -1);
    expect(u1).toBe(`# Title\nIntro line\n\n- one\n- two\n\n:::trackr-embed 1:::\n\n${fence}`);
    const u2 = move(u1, 1, -1);
    expect(u2).toBe(`# Title\nIntro line\n\n:::trackr-embed 1:::\n\n- one\n- two\n\n${fence}`);
    const u3 = move(u2, 1, -1);
    expect(u3).toBe(`:::trackr-embed 1:::\n\n# Title\nIntro line\n\n- one\n- two\n\n${fence}`);
    expect(move(u1, 1, 1)).toBe(doc);
    // A row line inside a code block is the code's own text: it doesn't move.
    expect(move(doc, 2, 1)).toBe(doc);
    expect(move("~~~\n:::trackr-embed 1:::\n~~~\n\nP", 1, 1)).toBe("~~~\n:::trackr-embed 1:::\n~~~\n\nP");
    // A tilde fence and an unclosed fence are one step too.
    expect(move(":::trackr-embed 1:::\n\n~~~\na\n\nb\n~~~\n\nend", 1, 1)).toBe("~~~\na\n\nb\n~~~\n\n:::trackr-embed 1:::\n\nend");
    expect(move(":::trackr-embed 1:::\n\n```\na\n\nb", 1, 1)).toBe("```\na\n\nb\n\n:::trackr-embed 1:::");
  });

  test("stacked and shared-row blocks move as before: through the stack, then onto a row of their own", async () => {
    const { moveBlockVertically: move } = await import("../src/docEmbeds");
    const stacked = "A\n\n:::trackr-row 6:1,3 6:2:::\n\nB";
    expect(move(stacked, 3, -1)).toBe("A\n\n:::trackr-row 6:3,1 6:2:::\n\nB");
    expect(move(stacked, 1, 1)).toBe("A\n\n:::trackr-row 6:3,1 6:2:::\n\nB");
    expect(move(stacked, 3, 1)).toBe("A\n\n:::trackr-row 6:1 6:2:::\n\n:::trackr-embed 3:::\n\nB");
    expect(move(stacked, 1, -1)).toBe("A\n\n:::trackr-embed 1:::\n\n:::trackr-row 6:3 6:2:::\n\nB");
    expect(move(stacked, 2, -1)).toBe("A\n\n:::trackr-embed 2:::\n\n:::trackr-row 12:1,3:::\n\nB");
    expect(move(stacked, 2, 1)).toBe("A\n\n:::trackr-row 12:1,3:::\n\n:::trackr-embed 2:::\n\nB");
    expect(move(stacked, 99, 1)).toBe(stacked);
  });

  test("a lone block pairs with the nearest row; a full nearest row takes nothing", async () => {
    const { moveBlockHorizontally: side, pairRowColumns } = await import("../src/docEmbeds");
    // The row below is right there; the row above is past two paragraphs.
    const doc = "P\n\n:::trackr-row 6:1 6:2:::\n\nlong text\n\nmore\n\n:::trackr-embed 3:::\n\n:::trackr-embed 4:::";
    expect(side(doc, 3, 1)).toBe("P\n\n:::trackr-row 6:1 6:2:::\n\nlong text\n\nmore\n\n:::trackr-row 6:4 6:3:::");
    expect(side(doc, 3, -1)).toBe("P\n\n:::trackr-row 6:1 6:2:::\n\nlong text\n\nmore\n\n:::trackr-row 6:3 6:4:::");
    expect(pairRowColumns(doc, 3)).toBe(1);
    expect(pairRowColumns(doc, 1)).toBeNull();
    // A tie, or no row below, goes to the row above, past the text between.
    expect(side("a\n\n:::trackr-embed 1:::\n\nq\n\n:::trackr-embed 2:::", 2, 1)).toBe("a\n\n:::trackr-row 6:1 6:2:::\n\nq");
    expect(side(":::trackr-embed 1:::\n\n:::trackr-embed 2:::\n\n:::trackr-embed 3:::", 2, 1)).toBe(
      ":::trackr-row 6:1 6:2:::\n\n:::trackr-embed 3:::",
    );
    // The nearest row has four columns: nothing moves, even with room in a farther row.
    const full = ":::trackr-embed 9:::\n\nfar\n\n:::trackr-embed 3:::\n\n:::trackr-row 3:4 3:5 3:6 3:7:::";
    expect(side(full, 3, 1)).toBe(full);
    expect(pairRowColumns(full, 3)).toBe(4);
    // Columns still swap, and a stacked block still makes a new column while there is room.
    expect(side(":::trackr-row 6:1 6:2:::", 1, 1)).toBe(":::trackr-row 6:2 6:1:::");
    expect(side(":::trackr-row 6:1,3 6:2:::", 3, -1)).toBe(":::trackr-row 4:3 4:1 4:2:::");
  });
});

describe("Text cells in rows (docEmbeds)", () => {
  test("the shared vectors read and write the same here as in core/rows.dyn", async () => {
    const { readBody, writeBody, describeBody } = await import("../src/docEmbeds");
    const vectors = (await Bun.file(new URL("../../core/testdata/row_vectors.json", import.meta.url)).json()) as {
      name: string;
      body: string;
      valid?: number[];
      parsed: string;
      written: string;
    }[];
    expect(vectors.length).toBeGreaterThanOrEqual(20);
    for (const v of vectors) {
      const valid = v.valid ? (id: number) => v.valid!.includes(id) : undefined;
      const parts = readBody(v.body, valid);
      expect(`${v.name}\n${describeBody(parts)}`).toBe(`${v.name}\n${v.parsed}`);
      const written = writeBody(parts);
      expect(`${v.name}\n${written}`).toBe(`${v.name}\n${v.written}`);
      // Round trip: what is written reads and writes the same again.
      expect(describeBody(readBody(written, valid))).toBe(v.parsed);
      expect(writeBody(readBody(written, valid))).toBe(written);
    }
  });

  const row = ":::trackr-row 8:12 4:text\n\nNotes [[A]].\n\n:::";
  const doc = `Intro\n\n${row}\n\nOutro`;

  test("a row's text cells get ids after its blocks' and can be read and rewritten", async () => {
    const { bodyRows, textCellOf, setTextCell, markedBlockIds, stripAllEmbedMarkers, proseOutsideRows } = await import("../src/docEmbeds");
    const rows = bodyRows(doc);
    expect(rows.map((r) => [r.line, r.end, r.lead])).toEqual([[2, 6, 12]]);
    expect(rows[0].row).toEqual([{ w: 8, ids: [12] }, { w: 4, ids: [-1] }]);
    expect(rows[0].texts.get(-1)).toBe("Notes [[A]].");
    expect(textCellOf(doc, -1)).toBe("Notes [[A]].");
    expect(markedBlockIds(doc)).toEqual([12]);
    // Typing in the cell changes only the cell.
    expect(setTextCell(doc, -1, "New\n\ntwo")).toBe("Intro\n\n:::trackr-row 8:12 4:text\n\nNew\n\ntwo\n\n:::\n\nOutro");
    // Emptied, the row is one line again; text typed into it opens it.
    const empty = setTextCell(doc, -1, "");
    expect(empty).toBe("Intro\n\n:::trackr-row 8:12 4:text:::\n\nOutro");
    expect(setTextCell(empty, -1, "x")).toBe("Intro\n\n:::trackr-row 8:12 4:text\n\nx\n\n:::\n\nOutro");
    // Exports keep a cell's text where its row was; a prose-only page hides the row whole.
    expect(stripAllEmbedMarkers(doc)).toBe("Intro\n\nNotes [[A]].\n\nOutro");
    expect(proseOutsideRows(doc)).toBe("Intro\n\nOutro");
  });

  test("a text cell moves like a block: columns swap, stacks split, and alone it is plain text again", async () => {
    const { moveItemHorizontally: side, moveItemVertically: move } = await import("../src/docEmbeds");
    // Alt+h: the columns trade places, the cell keeps its id.
    expect(side(doc, -1, -1)).toEqual({ body: "Intro\n\n:::trackr-row 4:text 8:12\n\nNotes [[A]].\n\n:::\n\nOutro", item: -1, line: null });
    // Alt+l past the edge: the cell would be alone, so it leaves the row as plain text below.
    expect(side(doc, -1, 1)).toEqual({ body: "Intro\n\n:::trackr-embed 12:::\n\nNotes [[A]].\n\nOutro", item: null, line: 4 });
    // Alt+j / Alt+k: out of a row of several columns, as plain text below or above.
    expect(move(doc, -1, 1)).toEqual({ body: "Intro\n\n:::trackr-embed 12:::\n\nNotes [[A]].\n\nOutro", item: null, line: 4 });
    expect(move(doc, -1, -1)).toEqual({ body: "Intro\n\nNotes [[A]].\n\n:::trackr-embed 12:::\n\nOutro", item: null, line: 2 });
    // In a stack it trades places with the block above, then splits off as a new column.
    const stacked = ":::trackr-row 6:12,text 6:13\n\nT\n\n:::";
    expect(move(stacked, -1, -1).body).toBe(":::trackr-row 6:text,12 6:13\n\nT\n\n:::");
    expect(side(stacked, -1, -1).body).toBe(":::trackr-row 4:text 4:12 4:13\n\nT\n\n:::");
    // The block leaves and the cell would be alone: the row is plain text again.
    expect(move(doc, 12, 1)).toEqual({ body: "Intro\n\nNotes [[A]].\n\n:::trackr-embed 12:::\n\nOutro", item: 12, line: null });
    // A block stepping past a paragraph never joins that paragraph to the text beside it.
    expect(move("one\n:::trackr-embed 7:::\n\ntwo\n\n:::trackr-embed 8:::", 7, 1).body).toBe("one\n\ntwo\n:::trackr-embed 7:::\n\n:::trackr-embed 8:::");
    expect(move("one\n\n:::trackr-embed 7:::\ntwo", 7, -1).body).toBe(":::trackr-embed 7:::\none\n\ntwo");
    // A text cell's id follows it when cells change order.
    const two = ":::trackr-row 4:text 4:12 4:text\n\nL\n\n:::trackr-text:::\n\nR\n\n:::";
    expect(side(two, -1, 1)).toEqual({ body: ":::trackr-row 4:12 4:text 4:text\n\nL\n\n:::trackr-text:::\n\nR\n\n:::", item: -1, line: null });
    expect(side(two, -2, -1)).toEqual({ body: ":::trackr-row 4:text 4:text 4:12\n\nL\n\n:::trackr-text:::\n\nR\n\n:::", item: -2, line: null });
    expect(side(side(two, -2, -1).body, -2, -1)).toEqual({ body: ":::trackr-row 4:text 4:text 4:12\n\nR\n\n:::trackr-text:::\n\nL\n\n:::", item: -1, line: null });
  });

  test("Alt+h / Alt+l on a paragraph makes it a text cell in the nearest row, while the row has room", async () => {
    const { moveTextIntoRow: into } = await import("../src/docEmbeds");
    expect(into(doc, 0, 1)).toEqual({
      body: ":::trackr-row 4:12 4:text 4:text\n\nNotes [[A]].\n\n:::trackr-text:::\n\nIntro\n\n:::\n\nOutro",
      item: -2,
      line: null,
      cellLine: 0,
    });
    expect(into(doc, 8, -1)).toEqual({
      body: "Intro\n\n:::trackr-row 4:text 4:12 4:text\n\nOutro\n\n:::trackr-text:::\n\nNotes [[A]].\n\n:::",
      item: -1,
      line: null,
      cellLine: 0,
    });
    // A single-Enter plain line is its own separable block; an explicit range (selection or
    // folded heading) or a multi-line construct moves together, and the nearest row wins.
    const two = "A\n\n:::trackr-embed 1:::\n\nfirst\nsecond\n\nfar\n\n:::trackr-embed 2:::";
    expect(into(two, 5, 1)).toEqual({
      body: "A\n\n:::trackr-row 6:1 6:text\n\nsecond\n\n:::\n\nfirst\n\nfar\n\n:::trackr-embed 2:::",
      item: -1,
      line: null,
      cellLine: 0,
    });
    expect(into(two, 4, 1, 5)).toEqual({
      body: "A\n\n:::trackr-row 6:1 6:text\n\nfirst\nsecond\n\n:::\n\nfar\n\n:::trackr-embed 2:::",
      item: -1,
      line: null,
      cellLine: 0,
    });
    // A row line moved into a text cell is escaped so it stays text in the cell.
    expect(into("P\n:::\n\n:::trackr-embed 1:::", 0, 1, 1).body).toBe(":::trackr-row 6:1 6:text\n\nP\n\\:::\n\n:::");
    expect(into(":::\n\n:::trackr-embed 1:::", 0, 1).body).toBe(":::trackr-row 6:1 6:text\n\n\\:::\n\n:::");
    // A whole code fence is one chunk.
    const fence = ":::trackr-embed 1:::\n\n```\na\n\nb\n```";
    expect(into(fence, 3, 1).body).toBe(":::trackr-row 6:1 6:text\n\n```\na\n\nb\n```\n\n:::");
    // A blank line gives the nearest row a new empty cell, and stays.
    expect(into(doc, 1, 1)).toEqual({
      body: "Intro\n\n:::trackr-row 4:12 4:text 4:text\n\nNotes [[A]].\n\n:::trackr-text:::\n\n:::\n\nOutro",
      item: -2,
      line: null,
      cellLine: 0,
    });
    // With no existing row, a non-blank paragraph splits into a 2-column text row;
    // a blank line with no rows still does nothing, and a full 4-column nearest row stays unchanged.
    expect(into("just text", 0, 1)).toEqual({
      body: ":::trackr-row 6:text 6:text\n\n:::trackr-text:::\n\njust text\n\n:::",
      item: -2,
      line: null,
      cellLine: 0,
    });
    expect(into("just text\n", 1, 1).body).toBe("just text\n");
    const full = "P\n\n:::trackr-row 3:1 3:2 3:3 3:4:::";
    expect(into(full, 0, 1).body).toBe(full);
  });

  test("Add text, drops and removal work on text cells as on blocks", async () => {
    const { addTextCell, dropBlockOnBlock, dropBlockAtLine, removeBlockFromBody, mergeProseWithPreservedEmbeds } = await import("../src/docEmbeds");
    expect(addTextCell("A\n\n:::trackr-embed 5:::\n\nB", 5)).toEqual({ body: "A\n\n:::trackr-row 6:5 6:text:::\n\nB", item: -1, line: null });
    // A full row takes the new cell below the block in its stack.
    expect(addTextCell(":::trackr-row 3:1 3:2 3:3 3:4:::", 2).body).toBe(":::trackr-row 3:1 3:2,text 3:3 3:4:::");
    // A cell dropped beside a block, or a block dropped below a cell.
    const loose = ":::trackr-embed 7:::\n\n" + row;
    expect(dropBlockOnBlock(loose, -1, 7, "left")).toBe(":::trackr-row 6:text 6:7\n\nNotes [[A]].\n\n:::\n\n:::trackr-embed 12:::");
    expect(dropBlockOnBlock(loose, 7, -1, "below")).toBe(":::trackr-row 8:12 4:text,7\n\nNotes [[A]].\n\n:::");
    // A cell dropped on the text is plain text there.
    expect(dropBlockAtLine(doc, -1, 0)).toBe("Notes [[A]].\n\nIntro\n\n:::trackr-embed 12:::\n\nOutro");
    expect(removeBlockFromBody(doc, -1)).toBe("Intro\n\n:::trackr-embed 12:::\n\nOutro");
    // A prose-only page's text saves around its rows, text cells and all.
    expect(mergeProseWithPreservedEmbeds("Intro changed\n\nOutro", doc)).toBe(`Intro changed\n\n${row}\n\nOutro`);
  });
});

describe("Deleting in rows (docEmbeds)", () => {
  test("the keys go to the next item in the column, else the column beside, else the nearest text or row", async () => {
    const { landingAfterDelete: land, removeBlockFromBody: remove } = await import("../src/docEmbeds");
    const at = (body: string, id: number) => land(body, remove(body, id), id);
    const row = "Top\n\n:::trackr-row 4:1 4:2,3 4:text\n\nNote\n\n:::\n\nEnd";
    // Same column: the one below, else the one above.
    expect(at(row, 2)).toEqual({ item: 3 });
    expect(at(row, 3)).toEqual({ item: 2 });
    // A column of one: the column to its right, at the same height, else to its left.
    expect(at(row, 1)).toEqual({ item: 2 });
    expect(at(row, -1)).toEqual({ item: 2 });
    expect(at(":::trackr-row 6:1,2 6:3,4:::", 4)).toEqual({ item: 3 });
    expect(at(":::trackr-row 6:1 6:3,4:::\n\nx", 1)).toEqual({ item: 3 });
    // A text cell's id after a deleted cell before it moves up by one.
    const cells = ":::trackr-row 6:text 6:1,text\n\nL\n\n:::trackr-text:::\n\nR\n\n:::";
    expect(at(cells, -1)).toEqual({ item: 1 });
    expect(at(":::trackr-row 6:1,text 6:text,2\n\na\n\n:::trackr-text:::\n\nb\n\n:::", 1)).toEqual({ item: -1 });
    // The row's last block goes and its text is body text again: the cursor on it.
    expect(at("Top\n\n:::trackr-row 6:1 6:text\n\nKept\n\n:::\n\nEnd", 1)).toEqual({ line: 2 });
    // A lone block: the next text or row down, else the nearest one up.
    expect(at("Top\n\n:::trackr-embed 1:::\n\nEnd", 1)).toEqual({ line: 2 });
    expect(at("Top\n\n:::trackr-embed 1:::\n\n:::trackr-row 6:2 6:3:::", 1)).toEqual({ item: 2 });
    expect(at("Top\n\n:::trackr-embed 1:::", 1)).toEqual({ line: 0 });
    expect(at(":::trackr-row 6:2 6:3:::\n\n:::trackr-embed 1:::", 1)).toEqual({ item: 2 });
    expect(at(":::trackr-embed 1:::", 1)).toEqual({ line: 0 });
  });

  test("a delete leaves no id the page lost and no empty row", async () => {
    const { removeBlockFromBody: remove, markedBlockIds } = await import("../src/docEmbeds");
    const body = "A\n\n:::trackr-row 4:1 4:2,3 4:text\n\nNote\n\n:::\n\n:::trackr-embed 4:::\n\nB";
    // A block in a stack, a whole column, then the row's text cell.
    expect(remove(body, 2)).toBe("A\n\n:::trackr-row 4:1 4:3 4:text\n\nNote\n\n:::\n\n:::trackr-embed 4:::\n\nB");
    expect(remove(body, 1)).toBe("A\n\n:::trackr-row 6:2,3 6:text\n\nNote\n\n:::\n\n:::trackr-embed 4:::\n\nB");
    expect(remove(body, -1)).toBe("A\n\n:::trackr-row 6:1 6:2,3:::\n\n:::trackr-embed 4:::\n\nB");
    // A lone block's row goes with one of the blank lines around it.
    expect(remove(body, 4)).toBe("A\n\n:::trackr-row 4:1 4:2,3 4:text\n\nNote\n\n:::\n\nB");
    // A row left with no block is its text again; one left with only empty cells goes.
    const lone = "A\n\n:::trackr-row 6:1 6:text\n\nKept\n\n:::\n\nB";
    expect(remove(lone, 1)).toBe("A\n\nKept\n\nB");
    expect(remove("A\n\n:::trackr-row 6:1 6:text:::\n\nB", 1)).toBe("A\n\nB");
    for (const id of [1, 2, 3, 4]) expect(markedBlockIds(remove(body, id))).not.toContain(id);
  });

  test("the shared remove vectors take a block's place out here as in core/rows.dyn", async () => {
    const { removeBlockFromBody } = await import("../src/docEmbeds");
    const vectors = (await Bun.file(new URL("../../core/testdata/remove_vectors.json", import.meta.url)).json()) as {
      name: string;
      body: string;
      remove: number;
      after: string;
    }[];
    expect(vectors.length).toBeGreaterThanOrEqual(10);
    for (const v of vectors) expect(`${v.name}\n${removeBlockFromBody(v.body, v.remove)}`).toBe(`${v.name}\n${v.after}`);
  });

  test("the shared collection vectors list the same rows here as core collection_members", async () => {
    type VNode = { id: number; title: string; parent_id?: number; view_mode: string; models: string[]; props: Record<string, string> };
    type VBlock = { id: number; container_id: number; kind: string; config_dcf: string };
    const v = (await Bun.file(new URL("../../core/testdata/collection_vectors.json", import.meta.url)).json()) as {
      nodes: VNode[];
      blocks: VBlock[];
      cases: { name: string; block: number; rows: number[] }[];
    };
    const nodes: TrackrNode[] = v.nodes.map((n) => ({
      id: n.id,
      workspace_id: 1,
      parent_id: n.parent_id ?? null,
      kind: "page",
      title: n.title,
      body_md: "",
      view_mode: n.view_mode,
      updated_at: "",
      models: n.models,
      props: n.props,
    }));
    const blocks: PageBlock[] = v.blocks.map((b) => ({ ...b, workspace_id: 1 }));
    expect(v.cases.length).toBeGreaterThanOrEqual(8);
    for (const c of v.cases) {
      const block = blocks.find((b) => b.id === c.block)!;
      const rows = resolveCollectionNodes(block, nodes, blocks).map((n) => n.id).sort((a, b) => a - b);
      expect(`${c.name}: ${rows.join(",")}`).toBe(`${c.name}: ${c.rows.join(",")}`);
    }
  });
});

describe("URL property parsing", () => {
  test("parseHttpUrl formats clean domain/path labels and rejects non-http values", () => {
    expect(parseHttpUrl("https://www.felixcloutier.com/x86/index.html")).toEqual({
      href: "https://www.felixcloutier.com/x86/index.html",
      label: "felixcloutier.com/x86/index.html",
    });
    expect(parseHttpUrl("https://lisyarus.github.io/blog/")).toEqual({
      href: "https://lisyarus.github.io/blog/",
      label: "lisyarus.github.io/blog",
    });
    expect(parseHttpUrl("https://badlogic-list.lakebed.app/")).toEqual({
      href: "https://badlogic-list.lakebed.app/",
      label: "badlogic-list.lakebed.app",
    });
    expect(parseHttpUrl("http://example.com/a%20b/doc.pdf")).toEqual({
      href: "http://example.com/a%20b/doc.pdf",
      label: "example.com/a b/doc.pdf",
    });
    expect(parseHttpUrl("javascript:alert(1)")).toBeNull();
    expect(parseHttpUrl("See https://example.com for details")).toBeNull();
    expect(parseHttpUrl("not a url")).toBeNull();
  });
});

describe("Extended Markdown helpers (markdownHelpers)", () => {
  test("parses foldable callouts, table alignments, math blocks, nested lists, footnotes, transclusions, and comments", async () => {
    const {
      extractDocumentHeadings,
      extractFootnoteDefs,
      extractHeadingSection,
      highlightCodeLine,
      parseCalloutHeader,
      parseMarkdownBlocks,
      parseTableAlignments,
      parseWikilinkRef,
      toggleCalloutFoldLine,
      tokenizeInline,
    } = await import("../src/markdownHelpers");

    // 1. Foldable callouts
    const ch = parseCalloutHeader("> [!warning]- Secret Lore");
    expect(ch?.tone).toBe("warning");
    expect(ch?.fold).toBe("closed");
    expect(ch?.title).toBe("Secret Lore");
    expect(toggleCalloutFoldLine("> [!warning]- Secret Lore")).toBe("> [!warning]+ Secret Lore");
    expect(toggleCalloutFoldLine("> [!note] Plain")).toBe("> [!note]- Plain");

    // 2. Table column alignments
    expect(parseTableAlignments("| :--- | :---: | ---: |")).toEqual(["left", "center", "right"]);

    // 3. Heading refs, outline extraction & section slicing
    expect(parseWikilinkRef("Erganhelm#History")).toEqual({ page: "Erganhelm", heading: "History" });
    expect(parseWikilinkRef("#Overview")).toEqual({ page: "", heading: "Overview" });

    const doc = [
      "# Overview",
      "Intro with ***bold italic***, _ital_, __bold__, `code`, $E = mc^2$, #world/lore, https://example.com/a., %%secret%%, and [^1].",
      "1. First",
      "  2. Nested ordered",
      "  - Nested bullet",
      "    - [x] Deep task",
      "## History",
      "Ancient lore line.",
      "$$",
      "\\frac{a}{b}",
      "$$",
      "| Col A | Col B |",
      "| :--- | ---: |",
      "| 1 | 2 |",
      "![[Arboros#Origins]]",
      "> [!tip]- Spoiler",
      "> Hidden tip",
      "%%",
      "Hidden multi-line block",
      "%%",
      "[^1]: Footnote body",
    ].join("\n");

    const headings = extractDocumentHeadings(doc);
    expect(headings.map((h) => `${h.level}:${h.slug}`)).toEqual(["1:overview", "2:history"]);
    expect(extractHeadingSection(doc, "History")).toContain("Ancient lore line.");

    const fnDefs = extractFootnoteDefs(doc);
    expect(fnDefs.get("1")?.text).toBe("Footnote body");

    // 4. Inline tokenizer handles full syntax without breaking snake_case
    const toks = tokenizeInline(
      "foo_bar_baz ***bi*** _em_ __st__ $x^2$ #lore/era https://a.dev/p. %%hide%% [^1] ![[Page]]",
    );
    expect(toks.map((t) => t.kind)).toContain("bolditalic");
    expect(toks.map((t) => t.kind)).toContain("italic");
    expect(toks.map((t) => t.kind)).toContain("bold");
    expect(toks.map((t) => t.kind)).toContain("math");
    expect(toks.map((t) => t.kind)).toContain("tag");
    expect(toks.map((t) => t.kind)).toContain("autolink");
    expect(toks.map((t) => t.kind)).toContain("comment");
    expect(toks.map((t) => t.kind)).toContain("footnote");
    expect(toks.map((t) => t.kind)).toContain("transclusion");
    // snake_case stays plain text
    expect(toks[0]).toEqual({ kind: "text", text: "foo_bar_baz " });

    // 5. Block parser covers all new block kinds
    const blocks = parseMarkdownBlocks(doc);
    const kinds = blocks.map((b) => b.kind);
    expect(kinds).toContain("ordered");
    expect(kinds).toContain("bullet");
    expect(kinds).toContain("task");
    expect(kinds).toContain("math");
    expect(kinds).toContain("table");
    expect(kinds).toContain("transclusion");
    expect(kinds).toContain("callout");
    expect(kinds).toContain("footnotes");
    // Multi-line comment was stripped
    expect(JSON.stringify(blocks)).not.toContain("Hidden multi-line block");

    // 6. Lightweight code syntax highlighter
    const codeToks = highlightCodeLine('const x = compute(42, "hi") // note', "ts");
    expect(codeToks.some((t) => t.kind === "kw" && t.text === "const")).toBe(true);
    expect(codeToks.some((t) => t.kind === "fn" && t.text === "compute")).toBe(true);
    expect(codeToks.some((t) => t.kind === "num" && t.text === "42")).toBe(true);
    expect(codeToks.some((t) => t.kind === "str" && t.text === '"hi"')).toBe(true);
    expect(codeToks.some((t) => t.kind === "comment")).toBe(true);
  });
});

describe("Page Export, Page History Diff & Global Full-Text Search", () => {
  test("page export: nodeToMarkdown and pageToHtml strip embed markers and render rich HTML", () => {
    const node = makeNode({
      id: 42,
      kind: "page",
      title: "Erganhelm",
      props: { type: "world", status: "draft" },
      body_md: "# History\n\n> [!note] Lore\n> $E = mc^2$\n\n:::trackr-embed 9:::\n\nClosing notes.",
    });

    const md = nodeToMarkdown(node);
    expect(md).toContain('type: "world"');
    expect(md).toContain("Closing notes.");
    expect(md).not.toContain(":::trackr-embed");

    const html = pageToHtml(node);
    expect(html).toContain("<title>Erganhelm</title>");
    expect(html).toContain("callout-note");
    expect(html).toContain("<sup>2</sup>");
    expect(html).toContain("Closing notes.");
    expect(html).not.toContain(":::trackr-embed");
  });

  test("computeLineDiff and diffStats compute exact line additions and deletions", async () => {
    const { computeLineDiff, diffStats } = await import("../src/pageHistory");
    const diff = computeLineDiff("alpha\nbeta\ngamma", "alpha\nbeta updated\ngamma\ndelta");
    const stats = diffStats(diff);
    expect(stats).toEqual({ added: 2, removed: 1 });
    expect(diff.some((l) => l.kind === "del" && l.text === "beta")).toBe(true);
    expect(diff.some((l) => l.kind === "add" && l.text === "delta")).toBe(true);
  });

  test("searchWorkspaceMatches finds title, property, and body hits with breadcrumbs and heading context", async () => {
    const { searchWorkspaceMatches } = await import("../src/searchEngine");
    const world = makeNode({ id: 1, parent_id: null, kind: "page", title: "Worlds" });
    const ergan = makeNode({ id: 2, parent_id: 1, kind: "page", title: "Erganhelm" });
    const doc = makeNode({
      id: 3,
      parent_id: 2,
      kind: "page",
      title: "Arboros",
      models: ["Deity"],
      props: { domain: "Primordial Tree" },
      body_md: "# Origins\nThe primordial realm tree stands at the center.",
    });

    const hits = searchWorkspaceMatches([world, ergan, doc], "primordial");
    expect(hits.length).toBe(1);
    expect(hits[0].breadcrumb).toBe("Worlds / Erganhelm");
    expect(hits[0].totalMatches).toBe(2);
    expect(hits[0].matches.some((m) => m.kind === "prop" && m.propKey === "domain")).toBe(true);
    expect(
      hits[0].matches.some((m) => m.kind === "body" && m.headingContext === "Origins"),
    ).toBe(true);

    // Case-sensitive mode distinguishes case cleanly
    expect(
      searchWorkspaceMatches([world, ergan, doc], "Primordial", { caseSensitive: true })[0]
        ?.totalMatches,
    ).toBe(1);
  });
});

describe("Knowledge Graph, Vault Health & Unlinked Mentions (vaultGraph)", () => {
  test("buildWorkspaceGraph, extractLocalSubgraph, analyzeVaultHealth, and findUnlinkedMentions work cleanly", async () => {
    const {
      analyzeVaultHealth,
      buildWorkspaceGraph,
      extractLocalSubgraph,
      findUnlinkedMentions,
      linkUnlinkedMentionInBody,
    } = await import("../src/vaultGraph");

    const n1 = makeNode({
      id: 10,
      kind: "page",
      title: "Beios",
      props: { type: "deity", status: "draft" },
      body_md: "Partner of [[Ikreos]]. Mentions [[Missing Realm]].",
    });
    const n2 = makeNode({
      id: 11,
      kind: "page",
      title: "Ikreos",
      props: { type: "deity", status: "canon", pair: "[[Beios]]" },
      body_md: "Creator of Aarakocra and ally of [[Missing Realm]].",
    });
    const n3 = makeNode({
      id: 12,
      kind: "page",
      title: "Aarakocra",
      props: { type: "people", status: "stub", creators: "[[Beios]], [[Ikreos]]" },
      body_md: "Born in Year 18.",
    });
    const n4 = makeNode({
      id: 13,
      kind: "page",
      title: "Lonely Island",
      props: { type: "place", status: "stub" },
      body_md: "No links here.",
    });

    const graph = buildWorkspaceGraph([n1, n2, n3, n4]);
    expect(graph.vertices.length).toBe(4);
    expect(graph.edges.length).toBe(3); // Beios-Ikreos, Aarakocra-Beios, Aarakocra-Ikreos
    expect(graph.byId.get(10)?.degree).toBe(2);
    expect(graph.byId.get(13)?.degree).toBe(0);

    const local = extractLocalSubgraph(graph, 12, 1);
    expect(local.vertices.map((v) => v.id).sort()).toEqual([10, 11, 12]);

    const health = analyzeVaultHealth([n1, n2, n3, n4]);
    expect(health.unresolvedLinks.length).toBe(1);
    expect(health.unresolvedLinks[0].target).toBe("Missing Realm");
    expect(health.unresolvedLinks[0].count).toBe(2);
    expect(health.orphans.map((o) => o.title)).toEqual(["Lonely Island"]);
    expect(health.statusCounts).toEqual({ canon: 1, draft: 1, stub: 2, other: 0 });

    const mentions = findUnlinkedMentions(n3, [n1, n2, n3, n4]);
    expect(mentions.length).toBe(1);
    expect(mentions[0].node.id).toBe(11);
    expect(mentions[0].matchText).toBe("Aarakocra");

    const linked = linkUnlinkedMentionInBody(n2.body_md, mentions[0], n3.title);
    expect(linked).toBe("Creator of [[Aarakocra]] and ally of [[Missing Realm]].");
  });

  test("reconcileNodesById, reconcileBlocksById, and O(1) WeakMap title/backlink caches preserve references", async () => {
    const { reconcileBlocksById, reconcileNodesById } = await import("../src/reactive");
    const { computeBacklinks, getNodeTitleSet } = await import("../src/api");

    const a = makeNode({ id: 1, title: "Alpha", body_md: "Links to [[Beta]]." });
    const b = makeNode({ id: 2, title: "Beta", body_md: "Plain text." });
    const prev = [a, b];
    const clonedSame = [
      { ...a, models: [...a.models], props: { ...a.props } },
      { ...b, models: [...b.models], props: { ...b.props } },
    ];
    // Identical data returns the exact same array reference (0 downstream redraws!)
    expect(reconcileNodesById(prev, clonedSame)).toBe(prev);

    // Changing only node 2 preserves node 1's exact object identity
    const clonedChanged = [
      { ...a, models: [...a.models], props: { ...a.props } },
      { ...b, title: "Beta Updated", models: [...b.models], props: { ...b.props } },
    ];
    const next = reconcileNodesById(prev, clonedChanged);
    expect(next).not.toBe(prev);
    expect(next[0]).toBe(a);
    expect(next[1].title).toBe("Beta Updated");

    // Block reconciliation returns exact same array when unchanged
    const blk1 = { id: 10, workspace_id: 1, container_id: 1, kind: "collection", config_dcf: "title = A" };
    const prevBlocks = [blk1];
    expect(reconcileBlocksById(prevBlocks, [{ ...blk1 }])).toBe(prevBlocks);

    // WeakMap titleSet returns the exact same Set instance for the same allNodes array
    const s1 = getNodeTitleSet(prev);
    const s2 = getNodeTitleSet(prev);
    expect(s1).toBe(s2);
    expect(s1.has("alpha")).toBe(true);

    // Cached computeBacklinks finds body wikilinks accurately
    const bls = computeBacklinks(b, prev, {});
    expect(bls.length).toBe(1);
    expect(bls[0].node.id).toBe(1);
  });

  test("JSON Canvas parsing, serialization, bounds, Bezier geometry, and group containment", () => {
    const raw = JSON.stringify({
      nodes: [
        { id: "g1", type: "group", label: "Northern Line", x: -100, y: -100, width: 500, height: 300 },
        { id: "n1", type: "text", text: "[[Outpost 9]]\nRelay", x: 0, y: 0, width: 200, height: 100, color: "5" },
        { id: "n2", type: "text", text: "~~[[Outpost 1]]~~\nDestroyed", x: 0, y: 300, width: 200, height: 100 },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromSide: "bottom", toNode: "n2", toSide: "top", label: "signal" },
      ],
    });
    const doc = parseCanvasDocument(raw);
    expect(doc.nodes.length).toBe(3);
    expect(doc.edges.length).toBe(1);
    expect(doc.edges[0].label).toBe("signal");

    // Round-trip serialization preserves nodes, edges, sides, and colors
    const roundTripped = parseCanvasDocument(serializeCanvasDocument(doc));
    expect(roundTripped.nodes.length).toBe(3);
    expect(roundTripped.nodes[1].color).toBe("5");
    expect(roundTripped.edges[0].fromSide).toBe("bottom");

    // Bounds & group containment
    const bounds = computeCanvasBounds(doc.nodes)!;
    expect(bounds.minX).toBe(-100);
    expect(bounds.maxY).toBe(400);
    expect(cardsInsideGroup(doc.nodes[0], doc.nodes)).toEqual(["n1"]);

    // Edge anchor + Bezier curve
    const sides = bestSidesForEdge(doc.nodes[1], doc.nodes[2]);
    expect(sides).toEqual({ fromSide: "bottom", toSide: "top" });
    const p1 = anchorPointForSide(doc.nodes[1], "bottom");
    const p2 = anchorPointForSide(doc.nodes[2], "top");
    expect(p1).toEqual({ x: 100, y: 100 });
    expect(p2).toEqual({ x: 100, y: 300 });
    const curve = computeEdgeCurve(p1, "bottom", p2, "top");
    expect(curve.path.startsWith("M 100.0 100.0 C")).toBe(true);
    expect(curve.mx).toBe(100);
    expect(curve.my).toBe(200);

    // Canvas node detection
    expect(isCanvasPageNode(makeNode({ id: 9, title: "Map", view_mode: "canvas" }))).toBe(true);
    expect(isCanvasPageNode(makeNode({ id: 9, title: "Map", props: { source_format: "obsidian_canvas" } }))).toBe(false);
    expect(isCanvasPageNode(makeNode({ id: 10, title: "Note", props: {} }))).toBe(false);
  });
});

describe("Lexically Scoped Models (resolveModelsForScope)", () => {
  test("innermost ancestor shadows outer/global same-named model and sibling hubs stay isolated", () => {
    const hubA = makeNode({ id: 100, title: "D&D Campaign", kind: "page", parent_id: null });
    const hubAChild = makeNode({ id: 101, title: "Session 1", kind: "page", parent_id: 100 });
    const hubB = makeNode({ id: 200, title: "Cyberpunk Campaign", kind: "page", parent_id: null });
    const hubBChild = makeNode({ id: 201, title: "Gigs", kind: "page", parent_id: 200 });
    const globalNote = makeNode({ id: 300, title: "Loose Note", kind: "page", parent_id: null });

    const byId = new Map<number, TrackrNode>(
      [hubA, hubAChild, hubB, hubBChild, globalNote].map((n) => [n.id, n]),
    );

    const models: Model[] = [
      { id: 1, workspace_id: 1, scope_node_id: null, name: "character", schema_dcf: "role?: string", version: 1, updated_at: "" },
      { id: 2, workspace_id: 1, scope_node_id: null, name: "note_meta", schema_dcf: "tag?: string", version: 1, updated_at: "" },
      { id: 3, workspace_id: 1, scope_node_id: 100, name: "character", schema_dcf: "hp: i64\nclass: string", version: 1, updated_at: "" },
      { id: 4, workspace_id: 1, scope_node_id: 100, name: "spell", schema_dcf: "level: i64", version: 1, updated_at: "" },
      { id: 5, workspace_id: 1, scope_node_id: 200, name: "character", schema_dcf: "cyberware: string", version: 1, updated_at: "" },
    ];

    // Inside hubA's child doc: sees hubA's "character" (id 3), hubA's "spell" (id 4), and global "note_meta" (id 2), NOT hubB's "character"
    const resA = resolveModelsForScope(models, hubAChild.id, byId);
    expect(resA.map((m) => `${m.name}:${m.id}`)).toEqual(["character:3", "note_meta:2", "spell:4"]);

    // Inside hubB's child doc: sees hubB's "character" (id 5) and global "note_meta" (id 2), NOT hubA's "spell"
    const resB = resolveModelsForScope(models, hubBChild.id, byId);
    expect(resB.map((m) => `${m.name}:${m.id}`)).toEqual(["character:5", "note_meta:2"]);

    // Root note with no scoped ancestor: sees only global models (id 1 & id 2)
    const resGlobal = resolveModelsForScope(models, globalNote.id, byId);
    expect(resGlobal.map((m) => `${m.name}:${m.id}`)).toEqual(["character:1", "note_meta:2"]);
  });
});

describe("Interactive Markdown Tables (markdownHelpers)", () => {
  test("parses escaped pipes, mutates rows/cols/alignments, and serializes clean GFM", async () => {
    const {
      mutateMarkdownTable,
      serializeMarkdownTable,
      splitMarkdownTableRow,
    } = await import("../src/markdownHelpers");

    expect(splitMarkdownTableRow("| A \\| B | C |")).toEqual(["A | B", "C"]);

    let t = {
      headers: ["Name", "HP"],
      alignments: ["left", "right"] as Array<"left" | "center" | "right">,
      rows: [
        ["Alice", "42"],
        ["Bob", "35"],
      ],
    };

    t = mutateMarkdownTable(t, { kind: "insertCol", at: 2 });
    t = mutateMarkdownTable(t, { kind: "setCell", row: -1, col: 2, value: "Notes" });
    t = mutateMarkdownTable(t, { kind: "setAlign", col: 2, align: "center" });
    t = mutateMarkdownTable(t, { kind: "setCell", row: 0, col: 2, value: "Line 1\nA | B" });
    t = mutateMarkdownTable(t, { kind: "duplicateRow", row: 1 });
    t = mutateMarkdownTable(t, { kind: "moveRow", row: 0, delta: 1 });
    t = mutateMarkdownTable(t, { kind: "moveCol", col: 1, delta: 1 });

    const md = serializeMarkdownTable(t.headers, t.alignments, t.rows);
    expect(md).toBe(
      [
        "| Name | Notes | HP |",
        "| :--- | :---: | ---: |",
        "| Bob |  | 35 |",
        "| Alice | Line 1<br>A \\| B | 42 |",
        "| Bob |  | 35 |",
      ].join("\n"),
    );

    // Deleting row & col works and protects against dropping the last remaining row/col
    t = mutateMarkdownTable(t, { kind: "deleteRow", row: 2 });
    expect(t.rows.length).toBe(2);
    t = mutateMarkdownTable(t, { kind: "deleteCol", col: 1 });
    expect(t.headers).toEqual(["Name", "HP"]);

    // Preserving inline embeds when editing prose in Layout / Container view
    const { mergeProseWithPreservedEmbeds, stripAllEmbedMarkers } = await import("../src/docEmbeds");
    const rawWithEmbeds = "# Erganhelm\n\nIntro\n\n:::trackr-embed 114:::\n:::trackr-embed 122:::\n";
    expect(stripAllEmbedMarkers(rawWithEmbeds)).toBe("# Erganhelm\n\nIntro");
    const merged = mergeProseWithPreservedEmbeds("# Erganhelm\n\nUpdated intro", rawWithEmbeds);
    expect(merged).toBe("# Erganhelm\n\nUpdated intro\n\n:::trackr-embed 114:::\n:::trackr-embed 122:::\n");
  });
});

describe("Workspace Tab & Split Persistence (workspacePrefs)", () => {
  test("reconcileSavedTabs makes each tab one page and falls back to the nearest live ancestor", async () => {
    const { reconcileSavedTabs } = await import("../src/workspacePrefs");
    const saved = {
      url: "http://127.0.0.1:7331",
      workspaceId: 1,
      activeTabId: "t2",
      splitTabId: "t3",
      splitRatio: 42,
      tabs: [
        // Old two-level tab whose page is gone for good: back to its hub.
        { id: "t1", containerId: 10, containerTab: "page" as const, expandedBlockId: null, openNodeId: 999 },
        // Old two-level tab: the page wins, and the hub's expanded block is dropped.
        { id: "t2", containerId: 10, containerTab: "page" as const, expandedBlockId: 50, openNodeId: 20 },
        { id: "t3", containerId: 10, containerTab: "health" as const, expandedBlockId: null, openNodeId: null },
        { id: "t4", containerId: 888, containerTab: "empty" as const, expandedBlockId: null, openNodeId: null },
        // A trashed page (30, under 20) gives way to its live parent.
        { id: "t5", containerId: 30, containerTab: "page" as const, expandedBlockId: null, openNodeId: null },
        // A one-page tab keeps the block expanded on that page.
        { id: "t6", containerId: 10, containerTab: "page" as const, expandedBlockId: 50, openNodeId: null },
      ],
    };
    const parentOf = new Map<number, number | null>([[10, null], [20, 10], [30, 20]]);
    const res = reconcileSavedTabs(saved, new Set([10, 20]), parentOf, new Map([[50, 10]]), 10)!;
    expect(res.tabs.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5", "t6"]);
    expect(res.tabs.map((t) => t.containerId)).toEqual([10, 20, 10, 10, 20, 10]);
    expect(res.tabs.every((t) => t.openNodeId === null)).toBe(true);
    expect(res.tabs.map((t) => t.expandedBlockId)).toEqual([null, null, null, null, null, 50]);
    expect(res.activeTabId).toBe("t2");
    expect(res.splitTabId).toBe("t3");
    expect(res.splitRatio).toBe(42);
  });

  test("tabPageId, normalizeTab and moveTabsOffPages keep a tab on one page", async () => {
    const { tabPageId, normalizeTab, moveTabsOffPages } = await import("../src/workspacePrefs");
    const old: import("../src/workspacePrefs").WorkspaceTab = { id: "a", containerId: 10, containerTab: "page", expandedBlockId: 7, openNodeId: 20 };
    expect(tabPageId(old)).toBe(20);
    expect(normalizeTab(old)).toEqual({ ...old, containerId: 20, openNodeId: null });
    const fresh = { ...old, openNodeId: null };
    expect(normalizeTab(fresh)).toBe(fresh);
    expect(tabPageId(fresh)).toBe(10);

    const parents = new Map<number, number | null>([[1, null], [2, 1], [3, 2], [9, null]]);
    const tabs = [
      { ...fresh, id: "x", containerId: 3 },
      { ...fresh, id: "y", containerId: 1 },
      { ...fresh, id: "z", containerId: 9 },
    ];
    const moved = moveTabsOffPages(tabs, new Set([2, 3, 9]), (id) => parents.get(id));
    expect(moved.map((t) => [t.containerId, t.containerTab, t.expandedBlockId])).toEqual([
      [1, "page", null],
      [1, "page", 7],
      [9, "empty", null],
    ]);
    expect(moved[1]).toBe(tabs[1]);
  });

  test("loadSavedTabsState reopens an old settings or layout tab as the page", async () => {
    const { loadSavedTabsState } = await import("../src/workspacePrefs");
    const store = new Map<string, string>();
    const prev = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    try {
      store.set("trackr.tabs.v1", JSON.stringify({
        url: "http://localhost:1",
        workspaceId: 1,
        activeTabId: "t1",
        splitTabId: null,
        splitRatio: 50,
        tabs: [
          { id: "t1", containerId: 10, containerTab: "settings", expandedBlockId: null, openNodeId: null },
          { id: "t2", containerId: 10, containerTab: "health", expandedBlockId: null, openNodeId: null },
          { id: "t3", containerId: 10, containerTab: "layout", expandedBlockId: null, openNodeId: null },
        ],
      }));
      const res = loadSavedTabsState("http://localhost:1", 1)!;
      expect(res.tabs.map((t) => t.containerTab)).toEqual(["page", "health", "page"]);
    } finally {
      (globalThis as { localStorage?: unknown }).localStorage = prev;
    }
  });

  test("each vault keeps its own tabs, recent pages and history; values once shared are taken once", async () => {
    const { loadSavedTabsState, saveTabsState, loadVaultItem, saveVaultItem, setStorageVault } = await import("../src/workspacePrefs");
    const store = new Map<string, string>();
    const prev = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    try {
      const tab = { id: "t1", containerId: 10, containerTab: "page" as const, expandedBlockId: null, openNodeId: null };
      saveTabsState({ url: "http://a:1/", workspaceId: 1, tabs: [tab], activeTabId: "t1", splitTabId: null, splitRatio: 50 });
      expect(loadSavedTabsState("http://a:1", 1)?.tabs[0].containerId).toBe(10);
      expect(loadSavedTabsState("http://a:1", 2)).toBeNull();
      expect(loadSavedTabsState("http://b:1", 1)).toBeNull();

      // Before: one shared key for every vault. Its vault takes it, once.
      store.set("trackr.tabs.v1", JSON.stringify({ url: "http://c:1", workspaceId: 3, tabs: [{ ...tab, containerId: 30 }], activeTabId: "t1" }));
      expect(loadSavedTabsState("http://b:1", 1)).toBeNull();
      expect(store.has("trackr.tabs.v1")).toBe(true);
      expect(loadSavedTabsState("http://c:1", 3)?.tabs[0].containerId).toBe(30);
      expect(store.has("trackr.tabs.v1")).toBe(false);

      store.set("trackr.recent.v1", "[5,6]");
      setStorageVault("http://a:1", 1);
      expect(loadVaultItem("trackr.recent.v1")).toBe("[5,6]");
      expect(store.has("trackr.recent.v1")).toBe(false);
      saveVaultItem("trackr.recent.v1", "[7]");
      setStorageVault("http://a:1", 2);
      expect(loadVaultItem("trackr.recent.v1")).toBeNull();
      setStorageVault("http://a:1/", 1);
      expect(loadVaultItem("trackr.recent.v1")).toBe("[7]");
    } finally {
      (globalThis as { localStorage?: unknown }).localStorage = prev;
    }
  });

  test("createTabManager isolates split tab from primaryTabs and opens blank tab on last close", async () => {
    const { createTabManager } = await import("../src/app/useTabManager");
    createRoot((dispose) => {
      const tm = createTabManager({
        getFallbackPageId: () => 10,
        getPersistContext: () => ({ connected: false, workspaceId: 0, url: "" }),
      });
      tm.setCurrentPageId(10);
      flush();
      expect(tm.primaryTabs().length).toBe(1);
      const firstId = tm.activeTabId();

      // Opening split pane keeps primaryTabs at 1 (split tab hidden from top tab bar)
      tm.toggleSplitView();
      flush();
      expect(tm.splitTabId()).not.toBeNull();
      expect(tm.primaryTabs().length).toBe(1);
      expect(tm.tabs().length).toBe(2);
      expect(tm.activePane()).toBe("split");

      // Closing the only primary tab replaces it with a blank tab while preserving split
      tm.closeTab(firstId);
      flush();
      expect(tm.primaryTabs().length).toBe(1);
      expect(tm.activeTab()?.containerTab).toBe("empty");
      expect(tm.splitTabId()).not.toBeNull();

      // Closing the split pane removes its hidden tab cleanly
      tm.closeSplitPane();
      flush();
      expect(tm.splitTabId()).toBeNull();
      expect(tm.tabs().length).toBe(1);
      expect(tm.primaryTabs().length).toBe(1);

      // Opening a second primary tab and cycling via stepOpenTab
      tm.openBlankTab();
      flush();
      expect(tm.primaryTabs().length).toBe(2);
      const secondId = tm.activeTabId();
      tm.stepOpenTab(-1);
      flush();
      expect(tm.activeTabId()).not.toBe(secondId);
      dispose();
    });
  });

  test("buildWorkspaceZip packages hierarchy into a valid PKZIP archive without embed markers", () => {
    const hub = makeNode({ id: 1, title: "Erganhelm", kind: "page", parent_id: null, body_md: "World intro" });
    const doc = makeNode({
      id: 2,
      title: "Godshards",
      kind: "page",
      parent_id: 1,
      body_md: "# Godshards\n\nBody text.\n\n:::trackr-embed 42:::\n",
      props: { status: "canon" },
    });
    const trashed = makeNode({ id: 3, title: "Deleted", kind: "page", parent_id: 1, props: { _trashed: true } });
    const res = buildWorkspaceZip([hub, doc, trashed], "My Vault");
    expect(res.fileCount).toBe(2);
    expect(res.filename.endsWith(".zip")).toBe(true);
    // PKZIP local file header magic bytes "PK\x03\x04"
    expect(res.bytes[0]).toBe(0x50);
    expect(res.bytes[1]).toBe(0x4b);
    expect(res.bytes[2]).toBe(0x03);
    expect(res.bytes[3]).toBe(0x04);
    const decoded = new TextDecoder().decode(res.bytes);
    expect(decoded).toContain("My Vault/Erganhelm/Godshards.md");
    expect(decoded).toContain('status: "canon"');
    expect(decoded).not.toContain(":::trackr-embed");
    expect(decoded).not.toContain("Deleted.md");
  });

  test("buildWorkspaceZip makes a folder for any page with children, whatever its view", () => {
    const notes = makeNode({ id: 1, title: "Notes", kind: "page", view_mode: "text", parent_id: null, body_md: "Notes body" });
    const child = makeNode({ id: 2, title: "Child", kind: "page", view_mode: "text", parent_id: 1, body_md: "child" });
    const board = makeNode({ id: 3, title: "Board", kind: "page", view_mode: "layout", parent_id: null });
    const tpl = makeNode({ id: 4, title: "Tpl", kind: "page", parent_id: 3, props: { _page_template: "true" } });
    const decoded = new TextDecoder().decode(buildWorkspaceZip([notes, child, board, tpl], "Vault").bytes);
    expect(decoded).toContain("Vault/Notes/Notes.md");
    expect(decoded).toContain("Vault/Notes/Child.md");
    // A layout page whose only child is a template has no pages under it.
    expect(decoded).toContain("Vault/Board.md");
    expect(decoded).not.toContain("Vault/Board/Board.md");
  });

  test("fuzzyMatch scores exact > prefix > fuzzy subsequence and returns highlight indices", async () => {
    const { fuzzyMatch } = await import("../src/paletteHelpers");
    const exact = fuzzyMatch("godshards", "Godshards");
    const prefix = fuzzyMatch("god", "Godshards");
    const fuzzy = fuzzyMatch("gdsh", "Godshards");
    const miss = fuzzyMatch("xyz", "Godshards");
    expect(exact).not.toBeNull();
    expect(prefix).not.toBeNull();
    expect(fuzzy).not.toBeNull();
    expect(miss).toBeNull();
    expect(exact!.score).toBeGreaterThan(prefix!.score);
    expect(prefix!.score).toBeGreaterThan(fuzzy!.score);
    expect(fuzzy!.indices).toEqual([0, 2, 3, 4]);
  });

  test("orderCommandsWithMru pins last-used command at index 0 with Recent group & Last used badge", async () => {
    const { orderCommandsWithMru } = await import("../src/paletteHelpers");
    const cmds: { id: string; group: string; badge?: string }[] = [
      { id: "cmd:a", group: "Create" },
      { id: "cmd:b", group: "Actions" },
      { id: "cmd:c", group: "Appearance" },
    ];
    const ordered = orderCommandsWithMru(cmds, ["cmd:c", "cmd:b"], false);
    expect(ordered[0].id).toBe("cmd:c");
    expect(ordered[0].group).toBe("Recent");
    expect(ordered[0].badge).toBe("Last used");
    expect(ordered[1].id).toBe("cmd:b");
    expect(ordered[1].group).toBe("Recent");
    expect(ordered[2].id).toBe("cmd:a");
    expect(ordered[2].group).toBe("Create");
  });

  test("parseQuickCaptureInput routes @Page, @workspace root, #tags, and priority cleanly", async () => {
    const { parseQuickCaptureInput } = await import("../src/paletteHelpers");
    const page = makeNode({ id: 10, title: "Erganhelm", kind: "page", parent_id: null });
    const routed = parseQuickCaptureInput("New Lore @Erganhelm !high #canon tomorrow", [page], [], null, null);
    expect(routed.title).toBe("New Lore");
    expect(routed.targetPageId).toBe(10);
    expect(routed.priority).toBe("high");
    expect(routed.tags).toEqual(["canon"]);
    expect(routed.due).toBeTruthy();

    const rootRouted = parseQuickCaptureInput("Top Note @workspace", [page], [], 10, null);
    expect(rootRouted.title).toBe("Top Note");
    expect(rootRouted.targetPageId).toBeNull();
  });

  test("formatSmartUrlPaste & computeSelectionWrap improve markdown editing ergonomics", async () => {
    const { formatSmartUrlPaste, computeSelectionWrap } = await import("../src/markdownHelpers");
    expect(formatSmartUrlPaste("Godshards", "https://example.com/lore")).toBe(
      "[Godshards](https://example.com/lore)",
    );
    expect(formatSmartUrlPaste("Godshards", "not a url")).toBeNull();
    expect(formatSmartUrlPaste("https://a.com", "https://b.com")).toBeNull();
    expect(formatSmartUrlPaste("line 1\nline 2", "https://example.com")).toBeNull();

    const w1 = computeSelectionWrap("Godshards", 0, 9, "[");
    expect(w1).toEqual({ insert: "[Godshards]", nextFrom: 1, nextTo: 10 });
    const w2 = computeSelectionWrap("bold", 5, 9, "*");
    expect(w2).toEqual({ insert: "*bold*", nextFrom: 6, nextTo: 10 });
    expect(computeSelectionWrap("word", 0, 4, "a")).toBeNull();
  });

  test("parseNodeIdFromHash & tab manager reopen/reorder/direct-jump/close-others work cleanly", async () => {
    const { parseNodeIdFromHash, buildNodeHash } = await import("../src/paletteHelpers");
    expect(parseNodeIdFromHash(buildNodeHash(42))).toBe(42);
    expect(parseNodeIdFromHash("#/node/7")).toBe(7);
    expect(parseNodeIdFromHash("#other")).toBeNull();

    const { createTabManager } = await import("../src/app/useTabManager");
    createRoot((dispose) => {
      const tm = createTabManager({
        getFallbackPageId: () => 1,
        getPersistContext: () => ({ connected: false, workspaceId: 0, url: "" }),
      });
      tm.setCurrentPageId(10);
      flush();
      tm.openInNewTab({ containerId: 21 });
      flush();
      // A tab written in the old two-level shape shows its page.
      tm.setTabs((prev) => [...prev, { id: "old", containerId: 30, containerTab: "page", expandedBlockId: null, openNodeId: 31 }]);
      flush();
      expect(tm.tabs().find((t) => t.id === "old")).toMatchObject({ containerId: 31, openNodeId: null });
      expect(tm.primaryTabs().length).toBe(3);

      // Direct index jump (Alt+1 -> tab 0)
      tm.activatePrimaryTabByIndex(0);
      flush();
      expect(tm.activeTab()?.containerId).toBe(10);

      // Reorder: move tab 2 before tab 0
      const id0 = tm.primaryTabs()[0].id;
      const id2 = tm.primaryTabs()[2].id;
      tm.reorderPrimaryTab(id2, id0);
      flush();
      expect(tm.primaryTabs()[0].containerId).toBe(31);

      // Close active tab (10) -> reopenClosedTab brings it back!
      const id10 = tm.primaryTabs().find((t) => t.containerId === 10)!.id;
      tm.closeTab(id10);
      flush();
      expect(tm.primaryTabs().length).toBe(2);
      expect(tm.canReopenClosedTab()).toBe(true);

      tm.reopenClosedTab();
      flush();
      expect(tm.primaryTabs().length).toBe(3);
      expect(tm.activeTab()?.containerId).toBe(10);

      // Duplicate & Close Other Tabs
      const keepId = tm.activeTabId();
      tm.duplicateTab(keepId);
      flush();
      expect(tm.primaryTabs().length).toBe(4);
      tm.closeOtherTabs(keepId);
      flush();
      expect(tm.primaryTabs().length).toBe(1);
      expect(tm.activeTabId()).toBe(keepId);
      dispose();
    });
  });

  test("rewriteWikilinksInMarkdown updates links, headings, aliases & transclusions while skipping fenced code", async () => {
    const { rewriteWikilinksInMarkdown, findAllMatchesInText } = await import(
      "../src/markdownHelpers"
    );
    const sample = [
      "See [[Godshards]], [[godshards#Origins]], [[Godshards|the shards]], and ![[Godshards#Myth|Myth]].",
      "Keep [[Other Page]] intact.",
      "```md",
      "[[Godshards]] inside code should not change",
      "```",
    ].join("\n");
    const res = rewriteWikilinksInMarkdown(sample, "Godshards", "Aether Shards");
    expect(res.count).toBe(4);
    expect(res.next).toContain("[[Aether Shards]]");
    expect(res.next).toContain("[[Aether Shards#Origins]]");
    expect(res.next).toContain("[[Aether Shards|the shards]]");
    expect(res.next).toContain("![[Aether Shards#Myth|Myth]]");
    expect(res.next).toContain("[[Other Page]]");
    expect(res.next).toContain("[[Godshards]] inside code should not change");

    const hits = findAllMatchesInText("Alpha [beta] alpha [BETA]", "[beta]", false);
    expect(hits).toEqual([
      { from: 6, to: 12 },
      { from: 19, to: 25 },
    ]);
    expect(findAllMatchesInText("Alpha [beta] alpha [BETA]", "[beta]", true).length).toBe(1);
  });

  test("collectColumns hides internal metadata keys (_collection, _page_template, source_format, full_width)", () => {
    const sampleNodes = [
      makeNode({
        id: 10,
        title: "Work Note",
        view_mode: "canvas",
        props: {
          type: "note",
          category: "faith",
          _collection: "notebook",
          _page_template: "",
          source_format: "obsidian_canvas",
          full_width: true,
        },
      }),
    ];
    const cols = collectColumns(sampleNodes, undefined, ["_collection", "priority"]);
    expect(cols).toEqual(["priority", "type", "category"]);
  });

  test("a collection over several pages names each row's page in the built-in page column", () => {
    const home = makeNode({ id: 1, title: "Home" });
    const work = makeNode({ id: 2, title: "Work" });
    const a = makeNode({ id: 3, title: "A", parent_id: 1, props: { status: "Todo" } });
    const b = makeNode({ id: 4, title: "B", parent_id: 2, props: { status: "Done" } });
    const all = [home, work, a, b];
    const cols = collectColumns([a, b], undefined, [], true);
    expect(cols[0]).toBe("page");
    expect(cols).not.toContain("container");
    const grouped = boardGrouping([a, b], undefined, "page", all);
    expect(grouped.isEditableProp).toBe(false);
    expect(grouped.columns.map(([k, rows]) => [k, rows.map((r) => r.title)])).toEqual([
      ["Home", ["A"]],
      ["Work", ["B"]],
    ]);
    // Formulas and filters read it by the same name; the old name is just an unknown field.
    expect(evaluateFormula(a, "page", all).display).toBe("Home");
    const byPage = compileFilterScript('page == "Work"');
    expect(byPage.ok && [a, b].filter((n) => byPage.test(n, { allNodes: all })).map((n) => n.title)).toEqual(["B"]);
    expect(evaluateFormula(a, "container", all).display).toBe("");
  });

  test("nodeInheritance resolves the collection's row view & width with per-item overrides", async () => {
    const {
      collectionDefaultFullWidthForNode,
      collectionRowViewForNode,
      effectiveFullWidthForNode,
    } = await import("../src/app/nodeInheritance");
    const colBlock: PageBlock = {
      id: 50,
      workspace_id: 1,
      container_id: 1,
      kind: "collection",
      config_dcf: encodeFlatDcf({
        title: "Hubs",
        collection_tag: "hubs",
        item_surface: "collection",
        item_width: "full",
      }),
    };
    const inherited = makeNode({ id: 2, parent_id: 1, kind: "page", title: "Alpha", props: { _collection: "hubs" } });
    const overriddenPage = makeNode({
      id: 3,
      parent_id: 1,
      kind: "page",
      title: "Beta",
      props: { _collection: "hubs", full_width: false },
    });
    expect(collectionRowViewForNode(inherited, [colBlock])).toBe("collection");
    expect(collectionDefaultFullWidthForNode(inherited, [colBlock])).toBe(true);
    expect(effectiveFullWidthForNode(inherited, [colBlock])).toBe(true);
    expect(effectiveFullWidthForNode(overriddenPage, [colBlock])).toBe(false);
  });

  test("rowOrderSiblings follows the view's row order and falls back when the page is not in it", async () => {
    const { rowOrderSiblings } = await import("../src/app/nodeInheritance");
    const a = makeNode({ id: 1, title: "A" });
    const b = makeNode({ id: 2, title: "B" });
    const c = makeNode({ id: 3, title: "C" });
    const all = [a, b, c];
    expect(rowOrderSiblings(b, [3, 1, 2], all)?.map((n) => n.id)).toEqual([3, 1, 2]);
    // A row deleted while the peek is open drops out of the order.
    expect(rowOrderSiblings(a, [3, 9, 1], all)?.map((n) => n.id)).toEqual([3, 1]);
    expect(rowOrderSiblings(b, [3, 1], all)).toBeNull();
    expect(rowOrderSiblings(b, undefined, all)).toBeNull();
  });
});

describe("Single-key shortcut routing (shortcuts)", () => {
  const none: ShortcutFacts = {
    typing: false,
    overlayOpen: false,
    inPopover: false,
    focusInCollection: false,
    collectionExpanded: false,
    fullPageDatabase: false,
    pageSurface: false,
  };

  test("resolveShortcutScope picks the most specific surface first", () => {
    expect(resolveShortcutScope(none)).toBe("none");
    expect(resolveShortcutScope({ ...none, pageSurface: true })).toBe("page");
    expect(resolveShortcutScope({ ...none, focusInCollection: true, pageSurface: true })).toBe("collection");
    expect(resolveShortcutScope({ ...none, fullPageDatabase: true, pageSurface: true })).toBe("collection");
    expect(resolveShortcutScope({ ...none, fullPageDatabase: true })).toBe("collection");
    expect(resolveShortcutScope({ ...none, collectionExpanded: true })).toBe("collection");
    expect(resolveShortcutScope({ ...none, typing: true, focusInCollection: true })).toBe("blocked");
    expect(resolveShortcutScope({ ...none, overlayOpen: true })).toBe("blocked");
    expect(resolveShortcutScope({ ...none, inPopover: true })).toBe("blocked");
  });

  test("componentOwnsKey: every page owns its page keys and leaves the block keys to the app", () => {
    for (const k of ["n", "i", "a", "c", "m", "[", "]", "1", "s", "u", "R", "T", "A", "j"]) {
      expect(componentOwnsKey("page", k)).toBe(true);
    }
    for (const k of ["C", "D", "B", "O", "H"]) {
      expect(componentOwnsKey("page", k)).toBe(false);
    }
    expect(componentOwnsKey("page", "/")).toBe(true);
    expect(componentOwnsKey("none", "n")).toBe(false);
    expect(componentOwnsKey("collection", "n")).toBe(true);
    expect(componentOwnsKey("blocked", "n")).toBe(true);
  });
});

describe("Page keys (pageKeys)", () => {
  const key = (k: string, shiftKey = false) => pageKeyAction({ key: k, shiftKey });

  test("the same key names the same page action on every page", () => {
    expect(key("i")).toBe("editText");
    expect(key("a")).toBe("editText");
    expect(key("o")).toBe("editText");
    expect(key("c")).toBe("addChecklist");
    expect(key("m")).toBe("openModelPicker");
    expect(key("[")).toBe("stepSibling");
    expect(key("]")).toBe("stepSibling");
    expect(key("1")).toBe("changeDisplayMode");
    expect(key("3")).toBe("changeDisplayMode");
    expect(key("A", true)).toBe("addProperty");
    expect(key("+", true)).toBe("addProperty");
    expect(key("s")).toBe("togglePin");
    expect(key("*", true)).toBe("togglePin");
    expect(key("T", true)).toBe("rename");
    expect(key("R", true)).toBe("rename");
    expect(key("Delete", true)).toBe("deletePage");
    expect(key("n")).toBe("newChildPage");
    expect(key("u")).toBe("openParent");
    expect(key("Backspace")).toBe("openParent");
  });

  test("block keys, plain Delete and the hub's old keys are not page keys", () => {
    for (const k of ["C", "D", "B", "O", "H", "N", "W", "P"]) expect(key(k, true)).toBeNull();
    for (const k of ["Delete", "e", "j", "k", "4", "p", "/"]) expect(key(k)).toBeNull();
  });

  test("siblingStep wraps at the ends and stays put without siblings", () => {
    const list = [{ id: 1 }, { id: 2 }, { id: 3 }];
    expect(siblingStep(list, 1, 1)?.id).toBe(2);
    expect(siblingStep(list, 1, -1)?.id).toBe(3);
    expect(siblingStep(list, 3, 1)?.id).toBe(1);
    expect(siblingStep([{ id: 1 }], 1, 1)).toBeNull();
    expect(siblingStep(list, 9, 1)).toBeNull();
  });
});

describe("Local date helpers (dates)", () => {
  test("isoDate formats local days with zero padding", () => {
    expect(pad2(3)).toBe("03");
    expect(pad2(12)).toBe("12");
    expect(isoDate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  test("addDays crosses month and year ends at local midnight", () => {
    expect(isoDate(addDays(new Date(2026, 11, 30, 15), 3))).toBe("2027-01-02");
    expect(isoDate(addDays(new Date(2026, 2, 1), -1))).toBe("2026-02-28");
    expect(addDays(new Date(2026, 5, 1, 15, 30), 0).getHours()).toBe(0);
  });

  test("todayIso and monthStartIso use the local calendar", () => {
    const now = new Date();
    expect(todayIso()).toBe(isoDate(now));
    expect(monthStartIso()).toBe(`${isoDate(now).slice(0, 8)}01`);
  });

  test("isoDayPrefix and parseIsoDay read the leading day", () => {
    expect(isoDayPrefix(" 2026-12-08T10:00 ")).toBe("2026-12-08");
    expect(isoDayPrefix("2026-12-08 -> 2026-12-10")).toBe("2026-12-08");
    expect(isoDayPrefix("next week")).toBeNull();
    expect(isoDayPrefix(null)).toBeNull();
    expect(isoDate(parseIsoDay("2026-02-03 -> 2026-02-04")!)).toBe("2026-02-03");
    expect(parseIsoDay(undefined)).toBeNull();
    expect(parseIsoDay("soon")).toBeNull();
  });
});

// The editor commands only read view.state and call view.dispatch, so a real
// EditorState behind a minimal stand-in view exercises them without a DOM.
// `|` marks the cursor, or `«` and `»` mark a selection.
function commandView(marked: string) {
  const anchor = marked.includes("«") ? marked.indexOf("«") : marked.indexOf("|");
  const doc = marked.replace(/[|«»]/g, "");
  const head = marked.includes("»") ? marked.indexOf("»") - 1 : anchor;
  let state = EditorState.create({ doc, selection: { anchor, head } });
  const view = {
    get state() {
      return state;
    },
    dispatch(spec: TransactionSpec) {
      state = state.update(spec).state;
    },
  };
  const show = () => {
    const { from, to } = state.selection.main;
    const text = state.doc.toString();
    return from === to
      ? `${text.slice(0, from)}|${text.slice(from)}`
      : `${text.slice(0, from)}«${text.slice(from, to)}»${text.slice(to)}`;
  };
  return { view: view as unknown as EditorView, show };
}

describe("Editor commands (editor/commands)", () => {
  test("toggleWrapSelection wraps a selection and unwraps it again", () => {
    const ed = commandView("say «hello» now");
    expect(toggleWrapSelection(ed.view, "**")).toBe(true);
    expect(ed.show()).toBe("say **«hello»** now");
    toggleWrapSelection(ed.view, "**");
    expect(ed.show()).toBe("say «hello» now");
  });

  test("handleSmartEnter continues lists and clears an empty item", () => {
    const bullet = commandView("- one|");
    expect(handleSmartEnter(bullet.view)).toBe(true);
    expect(bullet.show()).toBe("- one\n- |");
    handleSmartEnter(bullet.view);
    expect(bullet.show()).toBe("- one\n|");

    const ordered = commandView("  3. three|");
    handleSmartEnter(ordered.view);
    expect(ordered.show()).toBe("  3. three\n  4. |");

    const task = commandView("- [x] done|");
    handleSmartEnter(task.view);
    expect(task.show()).toBe("- [x] done\n- [ ] |");

    const quote = commandView("> said|");
    handleSmartEnter(quote.view);
    expect(quote.show()).toBe("> said\n> |");

    expect(handleSmartEnter(commandView("plain|").view)).toBe(false);
    expect(handleSmartEnter(commandView("- «a»b").view)).toBe(false);
  });

  test("handleSmartBackspace drops an empty list prefix but keeps indent", () => {
    const ed = commandView("  - [ ] |");
    expect(handleSmartBackspace(ed.view)).toBe(true);
    expect(ed.show()).toBe("  |");
    expect(handleSmartBackspace(commandView("- item|").view)).toBe(false);
  });

  test("indentListLine indents by two spaces and outdents by up to two", () => {
    const ed = commandView("- a|");
    indentListLine(ed.view, false);
    expect(ed.show()).toBe("  - a|");
    indentListLine(ed.view, true);
    expect(ed.show()).toBe("- a|");
    expect(indentListLine(ed.view, true)).toBe(true);
    expect(ed.show()).toBe("- a|");
  });

  test("toggleTaskLine cycles plain line, task, and done", () => {
    const ed = commandView("buy milk|");
    toggleTaskLine(ed.view);
    expect(ed.view.state.doc.toString()).toBe("- [ ] buy milk");
    toggleTaskLine(ed.view);
    expect(ed.view.state.doc.toString()).toBe("- [x] buy milk");
    toggleTaskLine(ed.view);
    expect(ed.view.state.doc.toString()).toBe("- [ ] buy milk");

    const bullet = commandView("- milk|");
    toggleTaskLine(bullet.view);
    expect(bullet.view.state.doc.toString()).toBe("- [ ] milk");
  });

  test("toggleLinePrefix adds, swaps and removes heading or quote prefixes", () => {
    const ed = commandView("Title|");
    toggleLinePrefix(ed.view, "# ");
    expect(ed.view.state.doc.toString()).toBe("# Title");
    toggleLinePrefix(ed.view, "## ");
    expect(ed.view.state.doc.toString()).toBe("## Title");
    toggleLinePrefix(ed.view, "## ");
    expect(ed.view.state.doc.toString()).toBe("Title");
  });

  test("wrapAsLink selects the URL placeholder, or the label for a pasted URL", () => {
    const text = commandView("«docs»");
    wrapAsLink(text.view);
    expect(text.show()).toBe("[docs](«https://»)");

    const url = commandView("«https://x.dev»");
    wrapAsLink(url.view);
    expect(url.show()).toBe("[«link»](https://x.dev)");
  });

  test("moveLinesVertically and duplicateLinesDown keep the cursor on the moved text", () => {
    const ed = commandView("a\nb|\nc");
    expect(moveLinesVertically(ed.view, -1)).toBe(true);
    expect(ed.show()).toBe("b|\na\nc");
    expect(moveLinesVertically(ed.view, -1)).toBe(false);
    moveLinesVertically(ed.view, 1);
    moveLinesVertically(ed.view, 1);
    expect(ed.show()).toBe("a\nc\nb|");
    expect(moveLinesVertically(ed.view, 1)).toBe(false);

    const dup = commandView("x|y\nz");
    duplicateLinesDown(dup.view);
    expect(dup.show()).toBe("xy\nx|y\nz");
  });
});

describe("Editor helpers (editor/editorHelpers, editor/transclusion)", () => {
  test("findWikilinkAtPos returns the target under the cursor, brackets included", () => {
    const doc = Text.of(["see [[Alpha|the alpha]] and [[ Beta ]] here"]);
    expect(findWikilinkAtPos(doc, 4)).toBe("Alpha");
    expect(findWikilinkAtPos(doc, 10)).toBe("Alpha");
    expect(findWikilinkAtPos(doc, 23)).toBe("Alpha");
    expect(findWikilinkAtPos(doc, 26)).toBeNull();
    expect(findWikilinkAtPos(doc, 32)).toBe("Beta");
  });

  test("formatAttachmentMarkdown embeds images and links other files", () => {
    const att = {
      id: 1,
      workspace_id: 1,
      node_id: null,
      hash: "h",
      filename: "shot [1].png",
      mime_type: "image/png",
      size_bytes: 10,
      url: "/blobs/h",
      created_at: "",
    };
    expect(formatAttachmentMarkdown(att)).toBe("![shot 1.png](/blobs/h)");
    expect(formatAttachmentMarkdown({ ...att, filename: "notes.pdf", mime_type: "application/pdf" })).toBe(
      "[notes.pdf](/blobs/h)",
    );
  });

  test("resolveTransclusionData excerpts a note, a heading section or a collection page", () => {
    const nodes = [
      makeNode({ id: 2, title: "Recipe", kind: "page", body_md: "# Pie\n\nApples\n%% hidden %%\n## Crust\nFlour" }),
      makeNode({ id: 3, title: "Box", kind: "page", view_mode: "collection" }),
      makeNode({ id: 4, title: "Kid", parent_id: 3 }),
      makeNode({ id: 5, title: "Gone", parent_id: 3, props: { _trashed: true } }),
    ];
    expect(resolveTransclusionData("Recipe", "Recipe", nodes)).toEqual({
      exists: true,
      resolvedTitle: "Recipe",
      excerptLines: ["# Pie", "Apples", "## Crust", "Flour"],
    });
    const section = resolveTransclusionData("Recipe#Crust", "Recipe#Crust", nodes);
    expect(section.resolvedTitle).toBe("Recipe › Crust");
    expect(section.excerptLines).toContain("Flour");
    expect(section.excerptLines).not.toContain("Apples");
    expect(resolveTransclusionData("Box", "Box", nodes).excerptLines).toEqual([
      "⊞ Collection · 1 page",
      "• [[Kid]]",
    ]);
    expect(resolveTransclusionData("Nope", "Alias", nodes)).toEqual({
      exists: false,
      resolvedTitle: "Alias",
      excerptLines: [],
    });
  });
});

describe("Collection block helpers (canvas/collectionBlocks)", () => {
  test("rowTemplatesOf lists all workspace templates (prioritizing any legacy scoped ones)", () => {
    const nodes = [
      makeNode({ id: 11, title: "Weekly", props: { _page_template: "true", _template_collection: "40", icon: " ★ " } }),
      makeNode({ id: 12, title: "Other", props: { _page_template: "true", _template_collection: "41" } }),
      makeNode({ id: 13, title: "Plain", props: { _page_template: "true", _template_collection: "40" } }),
      makeNode({ id: 14, title: "Unmarked", props: { _template_collection: "40" } }),
      makeNode({ id: 15, title: "Gone", props: { _page_template: "true", _template_collection: "40", _trashed: "true" } }),
    ];
    const tpls = rowTemplatesOf(40, nodes);
    expect(tpls.map((t) => [t.id, t.name, t.icon])).toEqual([
      ["node_13", "Plain", "⊞"],
      ["node_11", "Weekly", "★"],
      ["node_12", "Other", "⊞"],
    ]);
  });

  test("templateList uses the Templates folder, supports same-name subfolders, skips empty grouping folders, and excludes built-in starters", async () => {
    const { setActiveTemplatesFolder, formatTemplateDisplayName, isTemplateNode } = await import("../src/api");
    const tplRoot = makeNode({ id: 100, title: "Templates", parent_id: null });
    const workDir = makeNode({ id: 101, title: "Work", parent_id: 100, body_md: "" });
    const personalDir = makeNode({ id: 102, title: "Personal", parent_id: 100, body_md: "" });
    const workMeeting = makeNode({ id: 103, title: "Meeting Note", parent_id: 101, body_md: "## Work Agenda", models: ["work/meeting"] });
    const personalMeeting = makeNode({ id: 104, title: "Meeting Note", parent_id: 102, body_md: "## Personal Agenda" });
    const regularPage = makeNode({ id: 105, title: "Regular Page", parent_id: null, body_md: "Hi" });
    const all = [tplRoot, workDir, personalDir, workMeeting, personalMeeting, regularPage];
    setActiveTemplatesFolder(tplRoot.id, all);
    try {
      expect(isTemplateNode(tplRoot)).toBe(false);
      expect(isTemplateNode(workMeeting)).toBe(true);
      expect(isTemplateNode(personalMeeting)).toBe(true);
      expect(isTemplateNode(regularPage)).toBe(false);

      const list = templateList(all);
      // Built-ins are excluded; empty Work & Personal grouping folders are skipped.
      expect(list.every((t) => !t.builtin)).toBe(true);
      expect(list.map((t) => formatTemplateDisplayName(t))).toEqual([
        "Personal / Meeting Note",
        "Work / Meeting Note",
      ]);
      expect(list.find((t) => t.nodeId === 103)?.models).toEqual(["work/meeting"]);
      // Built-in starters still remain exported for collection starters.
      expect(BUILTIN_TEMPLATES.length).toBeGreaterThan(0);
    } finally {
      setActiveTemplatesFolder(null, []);
    }
  });

  test("templatesInContext returns only workspace templates (no built-in clutter) and global namespaced model helpers work", async () => {
    const { templatesInContext, splitModelName, isValidModelName, formatModelDisplayName } = await import("../src/api");
    const list = templateList([
      makeNode({ id: 21, title: "Weekly", props: { _page_template: "true" } }),
      makeNode({ id: 22, title: "Bug", props: { _page_template: "true", _template_collection: "40" } }),
      makeNode({ id: 23, title: "Hero", props: { _page_template: "true", _template_collection: "41" } }),
    ]);
    const ids = (tpls: { id: string }[]) => tpls.map((t) => t.id);
    expect(ids(templatesInContext(list, null))).toEqual(["node_22", "node_23", "node_21"]);
    expect(ids(templatesInContext(list, 40))).toEqual(["node_22", "node_23", "node_21"]);

    expect(splitModelName("work/task")).toEqual({ namespace: "work", shortName: "task" });
    expect(splitModelName("task")).toEqual({ namespace: "", shortName: "task" });
    expect(formatModelDisplayName("work/task")).toBe("work / task");
    expect(isValidModelName("work/task")).toBe(true);
    expect(isValidModelName("team/eng/bug")).toBe(true);
    expect(isValidModelName("/bad")).toBe(false);
    expect(isValidModelName("work//task")).toBe(false);
    expect(isValidModelName("../escape")).toBe(false);
  });

  test("collectionCreateOpts builds the Create form options for a collection's new page", () => {
    const col = makeBlock({ id: 40, kind: "collection", container_id: 3 });
    const cfg = {
      title: "Tasks",
      model: "Task",
      collection_tag: "tasks",
      extra_fields: "due, owner",
      default_template_id: "t1",
    };
    const opts = collectionCreateOpts(col, cfg, { status: "Todo" }, { useDefaultTemplate: false });
    expect(opts.parentId).toBe(3);
    expect(opts.parentLabel).toBe("Tasks");
    expect(opts.model).toBe("Task");
    expect(opts.extraFields).toEqual(["due", "owner"]);
    expect(opts.initialProps).toEqual({ status: "Todo", _collection: "tasks" });
    expect(opts.defaultTemplateId).toBe("t1");
    expect(opts.startBlank).toBe(true);
    expect(opts.collectionBlockId).toBe(40);

    const asView = collectionCreateOpts(col, {}, undefined, { view: "canvas" });
    expect(asView.initialView).toBe("canvas");
    expect(asView.initialProps).toBeUndefined();
    expect(asView.startBlank).toBe(false);
  });
});

describe("Collection view helpers (collection/collectionHelpers)", () => {
  const prop = (n: TrackrNode, field: string) =>
    field === "title" ? n.title : String(n.props[field] ?? "");

  test("sortByRules: blanks last, numbers numeric, text natural, ties by id", () => {
    const nodes = [
      makeNode({ id: 1, title: "Task 10", props: { pts: "8" } }),
      makeNode({ id: 2, title: "Task 9", props: { pts: "" } }),
      makeNode({ id: 3, title: "task 2", props: { pts: "10%" } }),
      makeNode({ id: 4, title: "Task 9", props: { pts: "8" } }),
    ];
    const ids = (rules: Parameters<typeof sortByRules>[1]) =>
      sortByRules(nodes, rules, prop).map((n) => n.id);
    expect(ids([{ field: "title", dir: "asc" }])).toEqual([3, 2, 4, 1]);
    expect(ids([{ field: "pts", dir: "asc" }])).toEqual([1, 4, 3, 2]);
    expect(ids([{ field: "pts", dir: "desc" }])).toEqual([3, 1, 4, 2]);
    expect(ids([{ field: "pts", dir: "asc" }, { field: "title", dir: "desc" }])).toEqual([1, 4, 3, 2]);
  });

  test("sortByManualOrder puts unranked items last by id and leaves the input alone", () => {
    const nodes = [5, 3, 9, 1].map((id) => makeNode({ id, title: `n${id}` }));
    expect(sortByManualOrder(nodes, [9, 5]).map((n) => n.id)).toEqual([9, 5, 1, 3]);
    expect(nodes.map((n) => n.id)).toEqual([5, 3, 9, 1]);
  });

  test("sortFieldLabel names the built-in fields", () => {
    expect(sortFieldLabel("title")).toBe("Name");
    expect(sortFieldLabel("updated_at")).toBe("Updated");
    expect(sortFieldLabel("Status")).toBe("Status");
  });

  test("groupNodesByValue keeps choice order, else sorts with Unassigned last", () => {
    const nodes = [
      makeNode({ id: 1, title: "a", props: { s: "Done" } }),
      makeNode({ id: 2, title: "b", props: { s: " " } }),
      makeNode({ id: 3, title: "c", props: { s: "Doing" } }),
      makeNode({ id: 4, title: "d", props: { s: "Done" } }),
    ];
    const byS = (n: TrackrNode) => prop(n, "s");
    const shape = (groups: [string, TrackrNode[]][]) =>
      groups.map(([label, list]) => [label, list.map((n) => n.id)]);
    expect(shape(groupNodesByValue(nodes, ["Todo", "Done", "Doing"], byS))).toEqual([
      ["Done", [1, 4]],
      ["Doing", [3]],
      ["Unassigned", [2]],
    ]);
    expect(shape(groupNodesByValue(nodes, undefined, byS))).toEqual([
      ["Doing", [3]],
      ["Done", [1, 4]],
      ["Unassigned", [2]],
    ]);
  });

  test("summarizeColumn covers counts, percentages and numeric aggregates", () => {
    const rows = [
      makeNode({ id: 1, title: "a", props: { cost: "$1,200", done: true } }),
      makeNode({ id: 2, title: "b", props: { cost: "300.5", done: "false" } }),
      makeNode({ id: 3, title: "c", props: { cost: "", done: "TRUE" } }),
      makeNode({ id: 4, title: "d", props: { cost: "300.5" } }),
    ];
    const sum = (agg: Parameters<typeof summarizeColumn>[2], col = "cost") =>
      summarizeColumn(rows, col, agg, (n) => prop(n, col));
    expect(sum("none")).toBe("");
    expect(sum("count")).toBe("4");
    expect(sum("filled")).toBe("3 filled");
    expect(sum("empty")).toBe("1 empty");
    expect(sum("pct_filled")).toBe("75% filled");
    expect(sum("unique")).toBe("2 unique");
    expect(sum("sum")).toBe("Sum 1801");
    expect(sum("max")).toBe("Max 1200");
    // The blank cost is skipped, not counted as 0.
    expect(sum("avg")).toBe("Avg 600.3");
    expect(sum("min")).toBe("Min 300.5");
    expect(summarizeColumn(rows.slice(2, 3), "cost", "min", (n) => prop(n, "cost"))).toBe("—");
    expect(sum("checked", "done")).toBe("2/4 ✓");
    expect(sum("pct_checked", "done")).toBe("50% ✓");
    expect(summarizeColumn(rows.slice(1, 2), "cost", "sum", (n) => prop(n, "cost"))).toBe("Sum 300.50");
    expect(summarizeColumn([], "cost", "sum", () => "")).toBe("—");
  });

  test("pastedListItems strips bullets, checkboxes and numbering", () => {
    expect(pastedListItems("- [ ] Buy milk\r\n* [x] Call Bo\n\n  3) Ship it\n• plain\n12. Twelve")).toEqual([
      "Buy milk",
      "Call Bo",
      "Ship it",
      "plain",
      "Twelve",
    ]);
  });

  test("virtualRowWindow renders short tables whole and keeps the focused row in long ones", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => makeNode({ id: i + 1, title: `r${i}` }));
    const short = rows.slice(0, VIRTUAL_TABLE_MIN_ROWS);
    expect(virtualRowWindow(short, 800, 5000, null)).toEqual({ items: short, topPad: 0, bottomPad: 0 });

    const top = virtualRowWindow(rows, 800, 0, null);
    expect(top.items.length).toBe(64);
    expect(top.topPad).toBe(0);
    expect(top.bottomPad).toBe((1000 - 64) * 40);

    const scrolled = virtualRowWindow(rows, 800, 20000, null);
    expect(scrolled.items[0].id).toBe(481);
    expect(scrolled.topPad + scrolled.items.length * 40 + scrolled.bottomPad).toBe(1000 * 40);

    const focused = virtualRowWindow(rows, 800, 0, 900);
    expect(focused.items.some((n) => n.id === 900)).toBe(true);
    expect(focused.items[0].id).toBe(880);
  });
});

describe("Rollups skip blank values (formulas)", () => {
  test("avg and min ignore linked items whose property is empty", () => {
    const parent = makeNode({ id: 1, title: "Project", props: {} });
    const linked = [
      makeNode({ id: 2, title: "a", props: { project: "1", hours: "4" } }),
      makeNode({ id: 3, title: "b", props: { project: "1", hours: "" } }),
      makeNode({ id: 4, title: "c", props: { project: "1", hours: "8" } }),
    ];
    const all = [parent, ...linked];
    expect(evaluateRollup(parent, { relation: "project", agg: "avg", prop: "hours" }, all).numeric).toBe(6);
    expect(evaluateRollup(parent, { relation: "project", agg: "min", prop: "hours" }, all).numeric).toBe(4);
    expect(evaluateRollup(parent, { relation: "project", agg: "sum", prop: "hours" }, all).numeric).toBe(12);
  });
});

describe("Board Unassigned column (collectionEngine)", () => {
  test("moving a card into Unassigned clears the property instead of writing the label", () => {
    expect(groupValueForColumn(UNASSIGNED_GROUP)).toBe("");
    expect(groupValueForColumn("todo")).toBe("todo");
  });
});

describe("Following wikilinks (markdownHelpers)", () => {
  const follow = (target: string, inNewTab = false) => {
    const calls: string[] = [];
    followWikilink(
      target,
      inNewTab,
      (t, newTab) => calls.push(`open:${t}:${newTab}`),
      (h) => calls.push(`jump:${h}`),
    );
    return calls;
  };
  test("a same-page #Heading ref jumps to the heading", () => {
    expect(follow("#Setup")).toEqual(["jump:Setup"]);
  });
  test("a page ref (with or without a heading) opens the page", () => {
    expect(follow("Notes")).toEqual(["open:Notes:false"]);
    expect(follow("Notes#Setup", true)).toEqual(["open:Notes#Setup:true"]);
  });
});

describe("Automations model (automations/model)", () => {
  const block = (id: number, kind: string, cfg: Record<string, string>, containerId = 7): PageBlock => ({
    id,
    container_id: containerId,
    kind,
    config_dcf: encodeFlatDcf(cfg),
  } as PageBlock);

  test("version-2 config round-trips; older configs are not parsed", () => {
    const draft = { ...blankAutomation(), name: "Stamp", trigger: { kind: "prop_changed" as const, prop: "status", to: "done" } };
    const parsed = parseAutomationBlock(block(1, "automation", parseFlatDcf(encodeAutomationConfig(draft))));
    expect(parsed?.name).toBe("Stamp");
    expect(parsed?.containerId).toBe(7);
    expect(parsed?.trigger).toEqual({ kind: "prop_changed", prop: "status", to: "done" });
    expect(parseAutomationBlock(block(2, "automation", { automation_json: JSON.stringify({ name: "Old" }) }))).toBeNull();
  });

  test("trigger descriptions read as sentences", () => {
    const title = (id: number) => (id === 7 ? "Inbox" : undefined);
    expect(describeTrigger({ kind: "item_created", containerId: 7, collection: "bugs" }, title)).toBe("When a page is created in Inbox in collection “bugs”");
    expect(describeTrigger({ kind: "prop_changed" }, title)).toBe("When any property changes");
    expect(describeTrigger({ kind: "schedule", every: "week", days: "mon,fri", at: "08:30" }, title)).toBe("On a schedule: every mon, fri at 08:30");
  });
});

describe("Reports (reportStudio, reportRunner)", () => {
  const hub = { id: 1, workspace_id: 1, parent_id: null, kind: "page", title: "Hub", body_md: "", view_mode: "", updated_at: "", models: [], props: {} } as TrackrNode;
  const item = (id: number, title: string, props: Record<string, string>, body = "") =>
    ({ id, workspace_id: 1, parent_id: 1, kind: "page", title, body_md: body, view_mode: "", updated_at: "", models: [], props }) as TrackrNode;
  const nodes = [
    hub,
    item(2, "Alpha", { _collection: "tasks", status: "done", owner: "Ana" }, "First body\n:::trackr-embed 9:::\nmore"),
    item(3, "Beta", { _collection: "tasks", status: "" }),
    item(4, "Gamma", { _collection: "notes", status: "done" }),
  ];
  const titleColumn = { id: "col_title", label: "Name", mode: "field" as const, field: "title", format: "text" as const, align: "left" as const, summary: "none" as const };
  const fieldColumn = (field: string, i: number) => ({ ...titleColumn, id: `col_${i}`, label: field, field });
  const report = (kind: ReportDef["kind"], sources: ReportDocSpec["sources"], blocks: ReportDocSpec["blocks"]): ReportDef => ({
    id: 9,
    containerId: 1,
    name: "Digest",
    kind,
    docSpec: { version: 2, params: [], sources, style: { ...defaultDocStyle(), theme: "clean" }, blocks },
  });

  test("an item list shows each row's chosen props and body, keeping its filters", () => {
    const out = report("markdown", [{ id: "src_items", name: "items", collectionTag: "tasks", filterScript: 'filled(prop("status"))' }], [
      { id: "b_items", kind: "items", sourceId: "src_items", fields: "owner", showBody: true, layout: "sections" },
    ]);
    const md = renderReportDocument(out, hub, nodes, []).content;
    expect(md).toContain("### Alpha");
    expect(md).toContain("- **owner:** Ana");
    expect(md).toContain("First body");
    expect(md).not.toContain("trackr-embed");
    expect(md).not.toContain("Beta");
    expect(md).not.toContain("Gamma");
  });

  test("a table lists its columns, filtered by an equals filter", () => {
    const out = report("csv", [{ id: "src_items", name: "items", collectionTag: "tasks", filterField: "status", filterValue: "DONE" }], [
      { id: "b_table", kind: "table", sourceId: "src_items", columns: [titleColumn, fieldColumn("status", 0), fieldColumn("owner", 1)] },
    ]);
    const csv = renderReportDocument(out, hub, nodes, []).content.split("\n");
    expect(csv[0]).toBe("Name,status,owner");
    expect(csv[1]).toBe("Alpha,done,Ana");
    expect(csv.length).toBe(2);
  });

  test("a report stores only its name, kind and Studio spec", () => {
    const def = report("html", [{ id: "src_items", name: "items" }], [
      { id: "b_items", kind: "items", sourceId: "src_items", fields: "*", showBody: true, layout: "cards" },
    ]);
    const block = { id: 9, container_id: 1, kind: "report", config_dcf: encodeReportConfig(def) } as PageBlock;
    const parsed = parseReportBlock(block);
    expect(parsed?.docSpec.blocks.some((b) => b.kind === "items" && b.layout === "cards")).toBe(true);
    expect(Object.keys(JSON.parse(parseFlatDcf(block.config_dcf).report_json))).toEqual(["name", "kind", "docSpec"]);
    const webhook = { ...block, config_dcf: encodeFlatDcf({ report_json: JSON.stringify({ name: "Ping", kind: "slack" }) }) };
    expect(parseReportBlock(webhook)).toBeNull();
    // Migration 4 renamed outputs; nothing reads the older kind or key now.
    const older = { ...block, kind: "output", config_dcf: encodeFlatDcf({ title: "Old", output_json: JSON.stringify({ name: "Old", kind: "html", docSpec: def.docSpec }) }) };
    expect(parseReportBlock(older)).toBeNull();
  });

  test("a report without a Studio spec gets the default spec, not a conversion of v1 settings", () => {
    // The sweep at open converts v1 reports; one left over is not read for its old settings.
    const v1 = { name: "Digest", kind: "markdown", layout: "cards", includeProps: "owner", sourceCollectionTag: "tasks" };
    const block = { id: 9, container_id: 1, kind: "report", config_dcf: encodeFlatDcf({ report_json: JSON.stringify(v1) }) } as PageBlock;
    const parsed = parseReportBlock(block);
    expect(parsed?.docSpec).toEqual(defaultReportSpec());
    expect(Object.keys(parsed ?? {}).sort()).toEqual(["containerId", "docSpec", "id", "kind", "name"]);
    const csv = renderReportDocument({ ...parsed!, kind: "csv" }, hub, nodes, []).content.split("\n");
    expect(csv).toEqual(["Name", "Alpha", "Beta", "Gamma"]);
  });

  test("HTML reports number printed pages, are named .html, and count shared items once", () => {
    const src = { id: "src_items", name: "items" };
    const out = report("pdf", [src, { ...src, id: "src_again", name: "again" }], [
      { id: "b_table", kind: "table", sourceId: "src_items", columns: [titleColumn] },
      { id: "b_again", kind: "table", sourceId: "src_again", columns: [titleColumn] },
    ]);
    const html = renderStudioDocument(out, out.docSpec, hub, nodes, []);
    expect(html.filename).toBe("digest.html");
    expect(html.content).toContain('counter(page) " of " counter(pages)');
    expect(html.itemCount).toBe(3);
  });
});

describe("Export", () => {
  const items = [
    makeNode({ id: 1, title: "Fix login", props: { status: "Done", owner: "Ana", _rank: 3 }, body_md: "Steps\n\n:::trackr-embed 4:::" }),
    makeNode({ id: 2, title: "Ship, v2", props: { status: "Todo" } }),
  ];

  test("collection CSV keeps the visible columns, quotes commas, and drops internal keys", () => {
    expect(collectionToCsv(items, ["status", "_rank", "page"])).toBe('Title,status\nFix login,Done\n"Ship, v2",Todo');
  });

  test("collection Markdown and JSON list each item without embed markers or internal keys", () => {
    const md = collectionToMarkdown("Tasks", items, ["status", "owner"]);
    expect(md).toContain("# Tasks");
    expect(md).toContain("## Fix login");
    expect(md).toContain("- **owner:** Ana");
    expect(md).not.toContain(":::trackr-embed");
    const json = JSON.parse(collectionToJson("Tasks", items));
    expect(json.count).toBe(2);
    expect(json.items[0].props).toEqual({ status: "Done", owner: "Ana" });
    expect(json.items[0].body_md).toBe("Steps");
  });

  test("markdownToHtml is the one renderer: callouts, tasks, escaping, heading offset", () => {
    const html = markdownToHtml("# Title\n\n- [x] done <b>\n\n> [!warning] Careful\n> body", 1);
    expect(html).toContain("<h2");
    expect(html).toContain("task done");
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain("callout-warning");
  });
});


describe("[D] collection filters, view migration and quick-add props", () => {
  function field(partial: Partial<FormField> & { name: string }): FormField {
    return {
      widget: "text",
      dcf_type: "string",
      format: "",
      doc: "",
      required: false,
      default: "",
      min: "",
      max: "",
      choices: [],
      ...partial,
    };
  }
  function view(partial: Partial<SavedBaseView> = {}): SavedBaseView {
    return { id: "v1", name: "All", type: "table", filters: [], sortField: "title", sortDir: "asc", ...partial };
  }

  test("> and < skip blank values and compare percentages as numbers", () => {
    const blank = makeNode({ id: 1, title: "No estimate", props: {} });
    const empty = makeNode({ id: 2, title: "Empty", props: { pct: "" } });
    const low = makeNode({ id: 3, title: "Low", props: { pct: "9%" } });
    const high = makeNode({ id: 4, title: "High", props: { pct: "50%" } });
    const lt = [{ id: "f", field: "pct", op: "lt" as const, value: "10" }];
    const gt = [{ id: "f", field: "pct", op: "gt" as const, value: "10%" }];
    expect(matchesFilters(blank, lt)).toBe(false);
    expect(matchesFilters(empty, lt)).toBe(false);
    expect(matchesFilters(low, lt)).toBe(true);
    expect(matchesFilters(high, lt)).toBe(false);
    // "9%" > "10%" as strings; numerically it is not.
    expect(matchesFilters(low, gt)).toBe(false);
    expect(matchesFilters(high, gt)).toBe(true);
    expect(matchesFilters(blank, gt)).toBe(false);
    // Dates still compare as text.
    const due = makeNode({ id: 5, title: "Due", props: { due: "2026-12-09" } });
    expect(matchesFilters(due, [{ id: "f", field: "due", op: "gt", value: "2026-12-01" }])).toBe(true);
  });

  test("renaming a property moves every view setting that names it", () => {
    const [v] = renameFieldInViews(
      [
        view({
          sortField: "Est",
          sorts: [{ field: "Est", dir: "desc" }, { field: "title", dir: "asc" }],
          hiddenCols: ["Est"],
          colOrder: ["title", "Est", "status"],
          colWidths: { Est: 120, status: 90 },
          colSummaries: { Est: "sum" },
          groupBy: "Est",
          filters: [{ id: "f", field: "Est", op: "gt", value: "1" }],
        }),
      ],
      "Est",
      "Estimate",
    );
    expect(v.sortField).toBe("Estimate");
    expect(v.sorts).toEqual([{ field: "Estimate", dir: "desc" }, { field: "title", dir: "asc" }]);
    expect(v.hiddenCols).toEqual(["Estimate"]);
    expect(v.colOrder).toEqual(["title", "Estimate", "status"]);
    expect(v.colWidths).toEqual({ Estimate: 120, status: 90 });
    expect(v.colSummaries).toEqual({ Estimate: "sum" });
    expect(v.groupBy).toBe("Estimate");
    expect(v.filters[0].field).toBe("Estimate");
  });

  test("deleting a property removes it from sorts, columns, widths and summaries", () => {
    const [v] = removeFieldFromViews(
      [
        view({
          sortField: "Est",
          sortDir: "desc",
          sorts: [{ field: "Est", dir: "desc" }, { field: "status", dir: "asc" }],
          colOrder: ["title", "Est"],
          colWidths: { Est: 120 },
          colSummaries: { Est: "sum" },
          filters: [{ id: "f", field: "Est", op: "gt", value: "1" }],
        }),
      ],
      "Est",
    );
    expect(v.sorts).toEqual([{ field: "status", dir: "asc" }]);
    expect(v.sortField).toBe("status");
    expect(v.sortDir).toBe("asc");
    expect(v.colOrder).toEqual(["title"]);
    expect(v.colWidths).toEqual({});
    expect(v.colSummaries).toEqual({});
    expect(v.filters).toEqual([]);
  });

  test("quick add infers defaults, filter values and the group's stored value", () => {
    const fields = [
      field({ name: "status", widget: "select", choices: ["Todo", "Done"], default: "Todo" }),
      field({ name: "points", widget: "number" }),
      field({ name: "project", widget: "relation", relation_model: "project" }),
    ];
    const byName = (c: string) => fields.find((f) => f.name === c);
    const props = inferQuickAddProps({
      fields,
      fieldByCol: byName,
      view: view({
        groupBy: "project",
        filters: [
          { id: "a", field: "points", op: "is", value: "3" },
          { id: "b", field: "page", op: "is", value: "Inbox" },
        ],
      }),
      groupValue: "42",
      defaultDateField: "due",
      today: "2026-12-08",
    });
    // The relation group stores the target id, never its title; "page" is not a property.
    expect(props).toEqual({ status: "Todo", points: 3, project: "42" });

    const byPage = inferQuickAddProps({
      fields,
      fieldByCol: byName,
      view: view({ groupBy: "page" }),
      groupValue: "Inbox",
      defaultDateField: "due",
      today: "2026-12-08",
    });
    expect(byPage).toEqual({ status: "Todo" });

    expect(cleanQuickAddProps({ status: "Todo", points: "5", note: "" }, byName)).toEqual({
      status: "Todo",
      points: 5,
    });
  });
});

describe("[C] one expression language (formulas.ts) for formulas, filters and reports", () => {
  const formField = (name: string, doc: string): FormField => ({
    name,
    widget: "text",
    dcf_type: "string",
    format: "",
    doc,
    required: false,
    default: "",
    min: "",
    max: "",
    choices: [],
  });
  const hub = makeNode({ id: 1, title: "Hub", kind: "page", parent_id: null });
  const work = [
    makeNode({ id: 11, title: "Design", models: ["Task"], props: { _collection: "work", Hours: 4, Rate: 100, Status: "Done", Client: "Acme" } }),
    makeNode({ id: 12, title: "Build", models: ["Task"], props: { _collection: "work", Hours: 6.5, Rate: 120, Status: "Open", Client: "Acme" } }),
    makeNode({ id: 13, title: "QA", models: ["Task"], props: { _collection: "work", Hours: "", Rate: 90, Status: "Done", Client: "Beta Co" } }),
  ];
  const notes = [makeNode({ id: 14, title: "Kickoff", props: { _collection: "notes", Kind: "call" } })];
  const all = [hub, ...work, ...notes];
  const forms = { Task: { model: "Task", version: 1, fields: [formField("Cost", "@formula(Hours * Rate)")] } };
  const env = { vars: { subtotal: 250, tax_rate: 8, client: "Acme" }, sourcesByName: { work, notes }, currencySymbol: "$" };

  // What the Studio's own evaluator returned for these before it moved into formulas.ts.
  const oldReportResults: [string, FormulaVal][] = [
    ['sum("work", "Hours * Rate")', 1180],
    ['avg("work", "Hours")', 5.25],
    ['count("work")', 3],
    [`count("work", "Status == 'Done'")`, 2],
    ['min("work", "Rate")', 90],
    ['max("work", "Hours")', 6.5],
    ["max(0, subtotal - 300)", 0],
    ["min(subtotal, 100)", 100],
    ['first("work", "title")', "Design"],
    ['last("work", "Client")', "Beta Co"],
    ["round(subtotal * (1 + tax_rate / 100), 2)", 270],
    ["currency(subtotal * 4.5)", "$1,125.00"],
    ["fixed(3.14159, 3)", "3.142"],
    ["percent(12.345)", "12.35%"],
    ['if(subtotal > 100, "big", "small")', "big"],
    ['concat("INV-", 42)', "INV-42"],
    ["upper(client)", "ACME"],
    ['len("hello")', 5],
    ["subtotal - discount", 250],
    ['num("$1,200.50") + 1', 1201.5],
    ["empty(discount)", true],
    ["2 ^ 10", 1024],
    ["-subtotal", -250],
    ['subtotal >= 250 && client == "acme"', true],
    ['"10" + "5"', 15],
  ];

  test("saved report expressions give the same results as before", () => {
    for (const [expr, want] of oldReportResults) {
      const res = evalReportExpr(expr, env);
      expect({ expr, res }).toEqual({ expr, res: { ok: true, value: want } });
    }
  });

  test("+ joins text, and a missing or unnamed source is an error instead of the first source", () => {
    expect(evalReportExpr('"Total: " + 5', env)).toEqual({ ok: true, value: "Total: 5" });
    expect(evalReportExpr('"Total: " + count("work")', env)).toEqual({ ok: true, value: "Total: 3" });
    const bad = [`count("Status == 'Done'")`, 'sum("nope", "Hours")', 'first("nope", "title")', 'avg("Hours")'];
    for (const expr of bad) expect(evalReportExpr(expr, env).ok).toBe(false);
    expect(evalReportExpr('sum("nope", "Hours")', env)).toEqual({ ok: false, error: 'Unknown source "nope"' });
    // With a single source, an aggregate may leave the name out.
    expect(evalReportExpr('sum("Hours")', { ...env, sourcesByName: { work } })).toEqual({ ok: true, value: 10.5 });
    expect(evalReportExpr("count()", { ...env, sourcesByName: { work } })).toEqual({ ok: true, value: 3 });
  });

  test("formula fields keep their results; + adds numeric text and keeps other text", () => {
    const n = makeNode({ id: 9, title: "Widget", props: { hours: 3.5, rate: 120, qty: "3", label: "Big", pct: "50%", Spent: "" } });
    const cases: [string, string][] = [
      ["round(hours * rate, 2)", "420"],
      ['if(qty == 3, "three", "other")', "three"],
      ['"10" + "5"', "15"],
      ["hours + qty", "6.5"],
      ['label + " box"', "Big box"],
      ["title + 1", "Widget1"],
      ["upper(label)", "BIG"],
      ["rate / 0", ""],
      ["pct > 40", "true"],
      ["hours > Spent", "false"],
      ["Spent < 5", "false"],
      ["not (hours > 5)", "true"],
    ];
    for (const [expr, want] of cases) expect({ expr, got: evaluateFormula(n, expr, [n]).display }).toEqual({ expr, got: want });
  });

  test("filter scripts skip blanks in comparisons, compare percentages as numbers, and reject report-only functions", () => {
    const a = makeNode({ id: 1, title: "A", props: { Hours: "", Done: "50%" } });
    const b = makeNode({ id: 2, title: "B", props: { Hours: 3, Done: "9%" } });
    const lt = compileFilterScript("Hours < 5");
    expect(lt.ok && [lt.test(a), lt.test(b)]).toEqual([false, true]);
    const pct = compileFilterScript("Done > 10");
    expect(pct.ok && [pct.test(a), pct.test(b)]).toEqual([true, false]);
    expect(compileFilterScript('sum("Hours") > 1').ok).toBe(false);
  });

  test("evaluateExpr reads sources through the caller's environment", () => {
    const sourceEnv: ExprEnv = {
      resolveVar: () => null,
      sources: { names: ["work"], rows: (n) => (n.toLowerCase() === "work" ? work : undefined), rowEnv: (r) => ({ node: r, resolveVar: (k) => (r.props[k] ?? null) as never }) },
    };
    expect(evaluateExpr('sum("work", "Rate") / count("work")', sourceEnv)).toEqual({ ok: true, value: 310 / 3 });
  });

  const spec = (over: Partial<ReportDocSpec>): ReportDocSpec => ({
    version: 2,
    params: [],
    sources: [
      { id: "s_work", name: "work", collectionTag: "work" },
      { id: "s_notes", name: "notes", collectionTag: "notes" },
    ],
    style: { pageSize: "letter", orientation: "portrait", margins: "normal", theme: "clean", fontFamily: "sans", fontSize: 11, accentColor: "#000", currencySymbol: "$", showPageNumbers: false },
    blocks: [],
    ...over,
  });
  const out = (kind: ReportDef["kind"]): ReportDef => ({ id: 1, containerId: 1, name: "R", kind, docSpec: spec({}) });

  test("a table whose source was deleted, or whose filter is broken, shows an error and no rows", () => {
    const table = (sourceId: string) => ({
      id: "t",
      kind: "table" as const,
      heading: "Rows",
      sourceId,
      columns: [{ id: "c", label: "Item", mode: "field" as const, field: "title", format: "text" as const, align: "left" as const, summary: "none" as const }],
    });
    const gone = renderStudioDocument(out("markdown"), spec({ blocks: [table("s_deleted")] }), hub, all, []).content;
    expect(gone).toContain("_Error: This block's data source was deleted");
    expect(gone).not.toContain("Design");
    expect(gone).not.toContain("Kickoff");

    const broken = spec({ blocks: [table("s_work")] });
    broken.sources[0].filterScript = "Hours >";
    const ctx = evaluateStudioSpec(broken, "R", hub, all, []);
    expect(ctx.sourcesById.s_work).toEqual([]);
    expect(ctx.sourceErrors.s_work).toContain("Filter script");
    expect(renderStudioDocument(out("markdown"), broken, hub, all, []).content).not.toContain("Design");
  });

  test("params only become numbers when typed number or plain decimals", () => {
    const s = spec({
      params: [
        { id: "p1", key: "code", label: "Code", type: "text", defaultValue: "00042" },
        { id: "p2", key: "hex", label: "Hex", type: "text", defaultValue: "0x1A" },
        { id: "p3", key: "sci", label: "Sci", type: "text", defaultValue: "1e3" },
        { id: "p4", key: "qty", label: "Qty", type: "number", defaultValue: "1e3" },
        { id: "p5", key: "rate", label: "Rate", type: "text", defaultValue: "12.5" },
      ],
    });
    const vars = evaluateStudioSpec(s, "R", hub, all, []).env.vars;
    expect([vars.code, vars.hex, vars.sci, vars.qty, vars.rate]).toEqual(["00042", "0x1A", "1e3", 1000, 12.5]);
  });

  test("report tables read formula fields, and CSV cells are plain numbers", () => {
    const s = spec({
      blocks: [
        {
          id: "t",
          kind: "table",
          sourceId: "s_work",
          columns: [
            { id: "c1", label: "Item", mode: "field", field: "title", format: "text", align: "left", summary: "none" },
            { id: "c2", label: "Cost", mode: "field", field: "Cost", format: "currency", align: "right", summary: "sum" },
          ],
        },
      ],
    });
    const csv = renderStudioDocument(out("csv"), s, hub, all, [], undefined, forms).content.split("\n");
    expect(csv).toEqual(["Item,Cost", "Design,400", "Build,780", "QA,0", ",1180"]);
    const html = renderStudioDocument(out("html"), s, hub, all, [], undefined, forms).content;
    expect(html).toContain("$1,180.00");
  });

  test("new names skip the ones in use", () => {
    expect(firstUnusedName("table", ["table1", "table3"])).toBe("table2");
    expect(firstUnusedName("param_", ["param_2"])).toBe("param_1");
    expect(firstUnusedName("table", ["Table1", "table2"])).toBe("table3");
  });
});

describe("[C] import and export", () => {
  test("CSV import keeps column positions, leading zeros and yes/no text, and reads stray quotes as text", () => {
    const blank = parseCsvForCollection("Title,,Status\nA,junk,Open\n");
    expect(blank.rows[0].props).toEqual({ Status: "Open" });
    const typed = parseCsvForCollection("Title,Zip,Ok,Done,Big\nA,02134,No,true,1e3\n");
    expect(typed.rows[0].props).toEqual({ Zip: "02134", Ok: "No", Done: true, Big: "1e3" });
    const quotes = parseCsvForCollection('Title,Size\nA,5" wide\nB,7\n');
    expect(quotes.rows.map((r) => [r.title, r.props.Size])).toEqual([["A", '5" wide'], ["B", 7]]);
  });

  test("YAML frontmatter round-trips odd keys, clashing names and block lists", () => {
    const node = makeNode({
      id: 5,
      title: "Plan: Q1",
      kind: "page",
      models: ["Project"],
      props: { "Est. hours": 4, "Cost ($)": "12", Café: "oui", Title: "Shadow", kind: "x", "# tag": "y", "a: b": "z", yes: "no" },
      body_md: "Body text",
    });
    const md = nodeToMarkdown(node);
    const back = parseMarkdownWithFrontmatter(md, "x.md")[0];
    expect(back.title).toBe("Plan: Q1");
    expect(back.models).toEqual(["Project"]);
    expect(back.props).toEqual({ "Est. hours": 4, "Cost ($)": "12", Café: "oui", Title: "Shadow", kind: "x", "# tag": "y", "a: b": "z", yes: "no" });
    expect(back.body_md.trim()).toBe("Body text");

    const parsedFrontmatter = parseMarkdownWithFrontmatter("---\ntitle: Note\ntags:\n  - one\n  - two\nmodels:\n  - Task\n'Due date': 2026-12-01\n---\nHi\n", "n.md")[0];
    expect(parsedFrontmatter.props).toEqual({ tags: "one, two", "Due date": "2026-12-01" });
    expect(parsedFrontmatter.models).toEqual(["Task"]);
  });

  test("zip paths never climb out of the archive and exported HTML drops script links", () => {
    expect(sanitizeZipSegment("..")).toBe("Untitled");
    expect(sanitizeZipSegment(".")).toBe("Untitled");
    expect(sanitizeZipSegment("Notes. ")).toBe("Notes");
    const zip = buildWorkspaceZip([makeNode({ id: 1, title: "..", kind: "page", parent_id: null })], "Vault");
    expect(new TextDecoder().decode(zip.bytes)).not.toContain("../");
    expect(safeUrl("javascript:alert(1)", false)).toBeNull();
    expect(safeUrl(" JaVa\tscript:alert(1)", false)).toBeNull();
    expect(safeUrl("data:text/html,<b>", true)).toBeNull();
    expect(safeUrl("https://x.test/a", false)).toBe("https://x.test/a");
    expect(safeUrl("mailto:a@b.c", false)).toBe("mailto:a@b.c");
    expect(safeUrl("#top", false)).toBe("#top");
    const html = markdownToHtml("[click](javascript:alert(1)) ![i](javascript:x) [ok](https://x.test)");
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="https://x.test"');
  });

  test("collection exports fill formula columns", () => {
    const items = [makeNode({ id: 1, title: "A", props: { Hours: 2 } })];
    const computed = (_n: TrackrNode, c: string) => (c === "Double" ? 4 : undefined);
    expect(collectionToCsv(items, ["Hours", "Double"], computed)).toBe("Title,Hours,Double\nA,2,4");
    expect(JSON.parse(collectionToJson("C", items, ["Double"], computed)).items[0].props).toEqual({ Hours: 2, Double: 4 });
  });
});

describe("Page view switching (pageView)", () => {
  test("PAGE_VIEWS lists every view once with a name", async () => {
    const { PAGE_VIEWS, VIEW_NAMES } = await import("../src/pageView");
    expect([...PAGE_VIEWS]).toEqual(["text", "canvas", "collection"]);
    expect(PAGE_VIEWS.map((v) => VIEW_NAMES[v])).toEqual(["Text", "Canvas", "Collection"]);
  });

  test("isCollectionPage, listsInUntaggedCollection and collectionRowView use views, not roles", async () => {
    const { collectionRowView, isCollectionPage, listsInUntaggedCollection } = await import("../src/pageView");
    const text = makeNode({ id: 1, title: "Text", view_mode: "text" });
    const list = makeNode({ id: 3, title: "List", view_mode: "collection" });
    const row = makeNode({ id: 4, title: "Row", view_mode: "text", props: { _collection: "tasks" } });
    const plain = makeNode({ id: 5, title: "Plain", view_mode: "" });
    expect([text, list, row, plain].map(isCollectionPage)).toEqual([false, true, false, false]);
    // An untagged collection lists rows and text pages; a collection child shows its own rows.
    expect([text, list, row, plain].map((n) => listsInUntaggedCollection(n))).toEqual([true, false, true, true]);
    // One whose new rows are collections lists collection children as its rows.
    expect([text, list].map((n) => listsInUntaggedCollection(n, "collection"))).toEqual([true, true]);
    // item_surface holds a view; anything else leaves the default.
    expect(collectionRowView({ item_surface: "collection" })).toBe("collection");
    expect(collectionRowView({ item_surface: "text" })).toBe("text");
    expect(collectionRowView({ item_surface: "grid" })).toBeNull();
    expect(collectionRowView({ item_surface: "layout" })).toBeNull();
    expect(collectionRowView({})).toBeNull();
  });

  test("relationCandidates: a page target takes every page", async () => {
    const { relationCandidates } = await import("../src/api");
    const nodes = [
      makeNode({ id: 1, title: "Text", view_mode: "text" }),
      makeNode({ id: 2, title: "List", view_mode: "collection" }),
      makeNode({ id: 3, title: "Row", props: { _collection: "tasks" } }),
    ];
    expect(relationCandidates(nodes, "page").map((n) => n.id)).toEqual([1, 2, 3]);
    expect(relationCandidates(nodes, "any").map((n) => n.id)).toEqual([1, 2, 3]);
    // Any other target names a model; migration 6 rewrote the older page kinds to "page".
    const tagged = makeNode({ id: 4, title: "Task", models: ["Task"] });
    expect(relationCandidates([...nodes, tagged], "Task").map((n) => n.id)).toEqual([4]);
  });

  test("viewSwitchBlocked only guards canvas content", async () => {
    const { viewSwitchBlocked } = await import("../src/pageView");
    expect(viewSwitchBlocked("text", "text", "body")).toBeNull();
    expect(viewSwitchBlocked("text", "collection", "Some notes")).toBeNull();
    expect(viewSwitchBlocked("collection", "text", "")).toBeNull();
    expect(viewSwitchBlocked("text", "canvas", "")).toBeNull();
    expect(viewSwitchBlocked("text", "canvas", "  ")).toBeNull();
    expect(viewSwitchBlocked("text", "canvas", "notes")).toBe("Only an empty page can become a canvas");
    expect(viewSwitchBlocked("canvas", "text", '{"nodes":[],"edges":[]}')).toBeNull();
    expect(viewSwitchBlocked("canvas", "text", "")).toBeNull();
    expect(viewSwitchBlocked("canvas", "collection", '{"nodes":[{"id":"a"}],"edges":[]}')).toBe("A canvas with cards keeps its view");
    expect(viewSwitchBlocked("canvas", "text", "{broken")).toBe("A canvas with cards keeps its view");
  });
});

describe("uniqueTitle", () => {
  test("keeps a free title and numbers a taken one", () => {
    expect(uniqueTitle("Untitled", [])).toBe("Untitled");
    expect(uniqueTitle("Untitled", [{ title: "untitled" }])).toBe("Untitled 2");
    expect(uniqueTitle("Untitled", [{ title: "Untitled" }, { title: "Untitled 2" }])).toBe("Untitled 3");
  });
});

describe("Peek previews (pagePeekPreview)", () => {
  test("peekCollectionRows follows the view's sort, caps the rows and keeps fields with values", () => {
    const nodes = [
      makeNode({ id: 1, kind: "page", parent_id: null, title: "Home", view_mode: "collection" }),
      ...Array.from({ length: 10 }, (_, i) =>
        makeNode({ id: 20 + i, title: `Item ${i}`, props: { _collection: "c", rank: String(10 - i), empty: "" } }),
      ),
    ];
    const views: SavedBaseView[] = [
      { id: "v", name: "Table", type: "table", filters: [], sortField: "rank", sortDir: "asc" },
    ];
    const block = makeBlock({
      id: 30,
      kind: "collection",
      config_dcf: encodeFlatDcf({ title: "C", collection_tag: "c", views_json: JSON.stringify(views), active_view: "v" }),
    });
    const res = peekCollectionRows(nodes[0], [block], nodes, [block], {}, 8);
    expect(res.total).toBe(10);
    expect(res.rows.length).toBe(8);
    expect(res.rows[0].node.title).toBe("Item 9");
    expect(res.fields).toEqual(["rank"]);
    expect(res.rows[0].values).toEqual(["1"]);
  });

  test("peekCollectionRows lists child pages when the page has no collection block", () => {
    const nodes = [
      makeNode({ id: 1, kind: "page", parent_id: null, title: "Home", view_mode: "collection" }),
      makeNode({ id: 2, title: "B", parent_id: 1 }),
      makeNode({ id: 3, title: "A", parent_id: 1, view_mode: "canvas" }),
      makeNode({ id: 4, title: "Gone", parent_id: 1, props: { _trashed: "true" } }),
    ];
    const res = peekCollectionRows(nodes[0], [], nodes, [], {});
    expect(res.rows.map((r) => r.node.title)).toEqual(["A", "B"]);
  });

  test("peekCanvasSummary counts cards and links and names a few cards", () => {
    const body = JSON.stringify({
      nodes: [
        { id: "a", type: "text", text: "# Idea\nmore", x: 0, y: 0, width: 100, height: 60 },
        { id: "b", type: "link", url: "https://example.com", x: 0, y: 0, width: 100, height: 60 },
        { id: "g", type: "group", label: "Group", x: 0, y: 0, width: 300, height: 300 },
      ],
      edges: [{ id: "e", fromNode: "a", toNode: "b" }],
    });
    const sum = peekCanvasSummary(body);
    expect(sum.cards).toBe(2);
    expect(sum.links).toBe(1);
    expect(sum.titles).toEqual(["Idea", "https://example.com", "Group"]);
  });
});

describe("Page tiles (pageTile)", () => {
  test("a page tile is kind page and names its page with node_id", () => {
    const page = makeBlock({ id: 4, kind: "page", config_dcf: "title = Plan\nnode_id = 10" });
    const col = makeBlock({ id: 5, kind: "collection", config_dcf: "title = Tasks\nsource_containers = 9" });
    // Migrations 5 and 6 rewrote the older tile kinds and keys; nothing reads them now.
    const old = makeBlock({ id: 6, kind: "container", config_dcf: "title = Projects\ncontainer_id = 9" });
    expect([page, col, old].map(isPageTile)).toEqual([true, false, false]);
    expect([page, col, old].map(pageTileTarget)).toEqual([10, 0, 0]);
    expect(pageTileTargetId({ node_id: "9" })).toBe(9);
    expect(pageTileTargetId({ container_id: "9" })).toBe(0);
    expect(pageTileTargetId({ node_id: "abc" })).toBe(0);
  });

  test("the peek lists page tiles by their page, and a tiled page leaves its host's collection", () => {
    const nodes = [
      makeNode({ id: 1, kind: "page", parent_id: null, title: "Home" }),
      makeNode({ id: 2, title: "Plan", parent_id: 1 }),
      makeNode({ id: 3, title: "Board", parent_id: 1, view_mode: "canvas" }),
      makeNode({ id: 4, title: "Loose", parent_id: 1 }),
    ];
    const blocks = [
      makeBlock({ id: 10, kind: "page", config_dcf: encodeFlatDcf({ node_id: "3" }) }),
      makeBlock({ id: 11, kind: "page", config_dcf: encodeFlatDcf({ node_id: "2" }) }),
      makeBlock({ id: 12, kind: "collection", config_dcf: encodeFlatDcf({ title: "All" }) }),
    ];
    const items = blocks.map((b) => peekBlockItem(b, nodes, blocks));
    expect(items.map((i) => [i.title, i.meta])).toEqual([
      ["Board", "Canvas"],
      ["Plan", "Page"],
      ["All", "1 row"],
    ]);
    expect(resolveCollectionNodes(blocks[2], nodes, blocks).map((n) => n.title)).toEqual(["Loose"]);
  });
});

describe("Block markers keep their place when prose-only text saves (mergeProseWithPreservedEmbeds)", () => {
  const M = (id: number) => `:::trackr-embed ${id}:::`;
  const merge = async (prose: string, stored: string) =>
    (await import("../src/docEmbeds")).mergeProseWithPreservedEmbeds(prose, stored);

  test("an edit inside the paragraph before a marker keeps it after that paragraph", async () => {
    const stored = `Intro line\n\n${M(1)}\n\nMiddle\n\n${M(2)}\n\nEnd`;
    expect(await merge("Intro line, edited\n\nMiddle\n\nEnd", stored)).toBe(
      `Intro line, edited\n\n${M(1)}\n\nMiddle\n\n${M(2)}\n\nEnd`,
    );
    // A word typed into the middle of a paragraph that has a marker after it.
    expect(await merge("Intro line\n\nMiddle part\n\nEnd", stored)).toBe(
      `Intro line\n\n${M(1)}\n\nMiddle part\n\n${M(2)}\n\nEnd`,
    );
    // A line added to the paragraph goes before its marker.
    expect(await merge("Intro line\nmore intro\n\nMiddle\n\nEnd", stored)).toBe(
      `Intro line\nmore intro\n\n${M(1)}\n\nMiddle\n\n${M(2)}\n\nEnd`,
    );
  });

  test("a paragraph inserted before a marker leaves the marker after its own paragraph", async () => {
    const stored = `A\n\n${M(1)}\n\nB`;
    expect(await merge("New top\n\nA\n\nB", stored)).toBe(`New top\n\nA\n\n${M(1)}\n\nB`);
    // Inserted between the marker's paragraph and the next one: the marker stays with A.
    expect(await merge("A\n\nInserted\n\nB", stored)).toBe(`A\n\n${M(1)}\n\nInserted\n\nB`);
  });

  test("a deleted paragraph hands its markers to the paragraph after them; with both gone they go to the end", async () => {
    const stored = `A\n\n${M(1)}\n\nB\n\nC`;
    expect(await merge("B\n\nC", stored)).toBe(`${M(1)}\n\nB\n\nC`);
    expect(await merge("C", stored)).toBe(`C\n\n${M(1)}\n`);
  });

  test("a marker at the start stays at the start", async () => {
    const stored = `${M(5)}\n\nFirst\n\nSecond`;
    expect(await merge("Above\n\nFirst\n\nSecond changed", stored)).toBe(`${M(5)}\n\nAbove\n\nFirst\n\nSecond changed`);
  });

  test("several markers in a row keep their order and their spacing", async () => {
    const stored = `A\n\n${M(1)}\n\n${M(2)}\n${M(3)}\n\nB`;
    expect(await merge("A\n\nB changed", stored)).toBe(`A\n\n${M(1)}\n\n${M(2)}\n${M(3)}\n\nB changed`);
    expect(await merge("A changed\n\nB", stored)).toBe(`A changed\n\n${M(1)}\n\n${M(2)}\n${M(3)}\n\nB`);
    // The older merge's own shape (all markers at the end) still round-trips.
    const old = `# Erganhelm\n\nIntro\n\n${M(114)}\n${M(122)}\n`;
    expect(await merge("# Erganhelm\n\nUpdated intro", old)).toBe(`# Erganhelm\n\nUpdated intro\n\n${M(114)}\n${M(122)}\n`);
  });

  test("duplicate paragraph text: each marker stays with its own copy", async () => {
    const stored = `Note\n\n${M(1)}\n\nMiddle\n\nNote\n\n${M(2)}\n\nTail`;
    expect(await merge("Note\n\nMiddle edited\n\nNote\n\nTail", stored)).toBe(
      `Note\n\n${M(1)}\n\nMiddle edited\n\nNote\n\n${M(2)}\n\nTail`,
    );
    // A third copy typed at the end leaves both markers with their own copies.
    expect(await merge("Note\n\nMiddle\n\nNote\n\nTail\n\nNote", stored)).toBe(
      `Note\n\n${M(1)}\n\nMiddle\n\nNote\n\n${M(2)}\n\nTail\n\nNote`,
    );
    // The first copy deleted: its marker moves on to the paragraph after it, the second stays.
    expect(await merge("Middle\n\nNote\n\nTail", stored)).toBe(
      `${M(1)}\n\nMiddle\n\nNote\n\n${M(2)}\n\nTail`,
    );
  });

  test("a marker right against a line stays against it; saving the same prose changes nothing", async () => {
    expect(await merge("A\nB changed", `A\n${M(1)}\nB`)).toBe(`A\n${M(1)}\nB changed`);
    const stored = `A\n\n${M(1)}\n\nB\n`;
    expect(await merge("A\n\nB", stored)).toBe(stored);
    expect(await merge("", `${M(1)}\n`)).toBe(`${M(1)}\n`);
    expect(await merge("Just text\n\n", "Old text")).toBe("Just text");
  });
});

describe("Canvas page bodies hold text and a diagram (canvasBody)", () => {
  test("an older diagram-only body reads as a diagram with no text, and saves back the same", async () => {
    const { joinCanvasBody, splitCanvasBody } = await import("../src/canvasBody");
    const json = '{\n\t"nodes": [],\n\t"edges": []\n}';
    expect(splitCanvasBody(json)).toEqual({ prose: "", diagram: json });
    expect(joinCanvasBody("", json)).toBe(json);
    expect(splitCanvasBody("")).toEqual({ prose: "", diagram: "" });
    expect(splitCanvasBody("Only words")).toEqual({ prose: "Only words", diagram: "" });
    // Text appended after an older diagram-only body reads as text.
    expect(splitCanvasBody(`${json}\n\nAdded by the API`)).toEqual({ prose: "Added by the API", diagram: json });
  });

  test("text and diagram round-trip, and text added after the fence stays text", async () => {
    const { joinCanvasBody, splitCanvasBody } = await import("../src/canvasBody");
    const { parseCanvasDocument } = await import("../src/canvasDiagram");
    const json = JSON.stringify({ nodes: [{ id: "a", type: "text", text: "```\nx", x: 0, y: 0, width: 100, height: 60 }], edges: [] }, null, "\t");
    const body = joinCanvasBody("# Plan\n\n```js\nlet a = 1;\n```", json);
    expect(splitCanvasBody(body)).toEqual({ prose: "# Plan\n\n```js\nlet a = 1;\n```", diagram: json });
    expect(parseCanvasDocument(body).nodes.map((n) => n.text)).toEqual(["```\nx"]);
    expect(splitCanvasBody(`${body}\nAppended later`).prose).toBe("# Plan\n\n```js\nlet a = 1;\n```\n\nAppended later");
    // An empty diagram still gets its fence once there is text.
    expect(splitCanvasBody(joinCanvasBody("Words", "")).diagram).toBe(JSON.stringify({ nodes: [], edges: [] }, null, "\t"));
  });

  test("a canvas with text but no cards can switch view; one with cards can't", async () => {
    const { joinCanvasBody } = await import("../src/canvasBody");
    const { viewSwitchBlocked } = await import("../src/pageView");
    const empty = joinCanvasBody("Some text", "");
    const full = joinCanvasBody("Some text", JSON.stringify({ nodes: [{ id: "a", type: "text", text: "", x: 0, y: 0, width: 90, height: 40 }], edges: [] }));
    expect(viewSwitchBlocked("canvas", "text", empty)).toBeNull();
    expect(viewSwitchBlocked("canvas", "text", full)).not.toBeNull();
  });
});

describe("A collection's default row view (rowViews)", () => {
  test("new rows of a canvas or collection default are made with that view; text stays read as the row opens", async () => {
    const { newRowView, bodyForView } = await import("../src/app/rowViews");
    const block = (surface: string, extra: Record<string, string> = {}) =>
      makeBlock({ id: 30, kind: "collection", container_id: 1, config_dcf: encodeFlatDcf({ title: "Rows", collection_tag: "rows", item_surface: surface, ...extra }) });
    const row = { parent_id: 1, models: [], props: { _collection: "rows" } };
    expect(newRowView(row, [block("canvas")])).toBe("canvas");
    expect(newRowView(row, [block("collection")])).toBe("collection");
    expect(newRowView(row, [block("text")])).toBeNull();
    // An untagged collection beside a page tile on the same host.
    const local = makeBlock({ id: 31, kind: "collection", container_id: 1, config_dcf: encodeFlatDcf({ title: "Rows", scope: "local", item_surface: "collection" }) });
    const tile = makeBlock({ id: 32, kind: "page", container_id: 1, config_dcf: encodeFlatDcf({ title: "Other" }) });
    expect(newRowView({ ...row, props: {} }, [local, tile])).toBe("collection");
    expect(bodyForView("canvas", "")).toContain('"nodes"');
    expect(bodyForView("text", "")).toBe("");
  });

  test("an untagged collection whose rows are collections lists its collection pages", async () => {
    const nodes = [
      makeNode({ id: 1, title: "Host", parent_id: null, view_mode: "collection" }),
      makeNode({ id: 2, title: "Plain", parent_id: 1 }),
      makeNode({ id: 3, title: "Nested", parent_id: 1, view_mode: "collection" }),
    ];
    const plain = makeBlock({ id: 40, kind: "collection", container_id: 1, config_dcf: encodeFlatDcf({ title: "Rows", scope: "local" }) });
    const lists = makeBlock({ ...plain, config_dcf: encodeFlatDcf({ title: "Rows", scope: "local", item_surface: "collection" }) });
    expect(resolveCollectionNodes(plain, nodes, [plain]).map((n) => n.title)).toEqual(["Plain"]);
    expect(resolveCollectionNodes(lists, nodes, [lists]).map((n) => n.title).sort()).toEqual(["Nested", "Plain"]);
  });
});

describe("Audit cleanups: shared model-scope vectors, dates.ts helpers & RFC-4180 bulk CSV", () => {
  test("resolveModelsForScope matches core/testdata/model_scope_vectors.json", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const raw = JSON.parse(
      readFileSync(resolve(import.meta.dir, "../../core/testdata/model_scope_vectors.json"), "utf8"),
    ) as {
      nodes: { id: number; parent_id: number | null; title: string }[];
      models: { key: string; scope_node_id: number | null; name: string; schema_dcf: string }[];
      cases: { name: string; scope_node_id: number | null; model: string; want: string }[];
    };
    const nodesById = new Map(
      raw.nodes.map((n) => [n.id, makeNode({ id: n.id, parent_id: n.parent_id, title: n.title })]),
    );
    const keyById = new Map<number, string>();
    const models = raw.models.map((m, idx) => {
      const id = idx + 1;
      keyById.set(id, m.key);
      return {
        id,
        workspace_id: 1,
        scope_node_id: m.scope_node_id,
        name: m.name,
        schema_dcf: m.schema_dcf,
        version: 1,
        updated_at: "2026-12-11T00:00:00Z",
      };
    });
    for (const c of raw.cases) {
      const visible = resolveModelsForScope(models, c.scope_node_id, nodesById);
      const hit = visible.find((m) => m.name === c.model);
      expect(hit ? keyById.get(hit.id) : null).toBe(c.want);
    }
  });

  test("dates.ts diffDays/diffIsoDays/shiftIsoDay and reports.ts RFC-4180 bulk CSV work cleanly", async () => {
    const { diffIsoDays, shiftIsoDay } = await import("../src/dates");
    const { parseBulkImportText } = await import("../src/reports");
    expect(diffIsoDays("2026-12-15", "2026-12-10")).toBe(5);
    expect(shiftIsoDay("2026-12-30", 3)).toEqual({ iso: "2027-01-02", year: 2027, month: 0 });
    const imported = parseBulkImportText(
      'title,notes,priority\n"First Item","Line 1\nLine 2",3\nSecond,"Plain, comma",true\n',
    );
    expect(imported.length).toBe(2);
    expect(imported[0].title).toBe("First Item");
    expect(imported[0].body_md).toBe("Line 1\nLine 2");
    expect(imported[0].props.priority).toBe(3);
    expect(imported[1].body_md).toBe("Plain, comma");
    expect(imported[1].props.priority).toBe(true);
  });
});
