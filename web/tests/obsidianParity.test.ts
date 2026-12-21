import { describe, expect, test } from "bun:test";
import { Text } from "@codemirror/state";
import {
  BUILTIN_TEMPLATES,
  isTextTemplate,
  templateOfBuiltin,
  type PageBlock,
  type TrackrNode,
} from "../src/api";
import {
  findDailyNotes,
  pickRandomNote,
  resolveDailyStepTarget,
} from "../src/app/quickActions";
import {
  computeMarkdownStats,
  extractOutgoingLinks,
  extractVaultOpenTasks,
  extractVaultUnresolvedLinks,
  hasMatchingVaultTitle,
  isValidWikilinkStubTitle,
  resolveSafeStubParentId,
} from "../src/vaultGraph";
import {
  applyExtractReplacement,
  buildMergedBody,
  checkMergeSourceSafety,
  deriveExtractTitle,
  isValidMergeTarget,
  planHeadingExtract,
  planHeadingExtractSafe,
  planSelectionExtract,
  planSelectionExtractSafe,
  safeTemplateInsertPos,
  spanTouchesEmbedRow,
} from "../src/editor/noteComposer";
import {
  buildTemplatePropPatch,
  insertableTemplatesForNode,
  planTemplateFieldMerge,
} from "../src/editor/templateInsert";
import {
  currentTimeFormatted,
  findLinkAtPos,
  formatPageMarkdownForCopy,
} from "../src/editor/editorHelpers";

function makeNode(partial: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "",
    updated_at: "2026-12-21T00:00:00Z",
    models: [],
    props: {},
    ...partial,
  };
}

describe("Obsidian parity: outgoing links", () => {
  test("extracts resolved links (title + alias), excludes self-links, and collects unresolved phantoms", () => {
    const self = makeNode({
      id: 1,
      title: "Architecture",
      body_md: [
        "See [[Auth Service#Tokens]], [[Auth Service|auth]], [[Design Doc]],",
        "[[Arch]] (self via alias), [[Ghost Page]], [[ghost page]] and [[diagram.png]].",
      ].join(" "),
      props: {
        aliases: "Arch",
        related: "[[Roadmap]] and [[Missing Spec]]",
        _internal: "[[Should Ignore]]",
      },
    });
    const auth = makeNode({ id: 2, title: "Auth Service" });
    const design = makeNode({
      id: 3,
      title: "System Design",
      props: { aliases: "Design Doc, SysDes" },
    });
    const roadmap = makeNode({ id: 4, title: "Roadmap" });
    const trashed = makeNode({
      id: 5,
      title: "Ghost Page",
      props: { _trashed: "true" },
    });

    const out = extractOutgoingLinks(self, [self, auth, design, roadmap, trashed]);
    expect(out.resolved.map((r) => r.node.id)).toEqual([2, 3, 4]);
    expect(out.unresolved).toEqual(["Ghost Page", "Missing Spec"]);
  });
});

describe("Obsidian parity: word / character / reading-time stats", () => {
  test("computes prose stats while ignoring internal embed directives", () => {
    const body = [
      "# Project Plan",
      "",
      "Ship [[Trackr|Trackr App]] with clean **Markdown** polish.",
      ":::trackr-embed 42:::",
      ":::trackr-row 6:text 6:12",
      "",
      "Side note",
      "",
      ":::",
    ].join("\n");

    const stats = computeMarkdownStats(body);
    // Words: Project, Plan, Ship, Trackr, App, with, clean, Markdown, polish, Side, note = 11
    expect(stats.words).toBe(11);
    expect(stats.chars).toBeGreaterThan(40);
    expect(stats.readingMinutes).toBe(1);
  });

  test("returns zeroes for empty or directive-only notes", () => {
    expect(computeMarkdownStats("")).toEqual({ words: 0, chars: 0, readingMinutes: 0 });
    expect(computeMarkdownStats(":::trackr-embed 10:::\n  \n")).toEqual({
      words: 0,
      chars: 0,
      readingMinutes: 0,
    });
  });

  test("scales reading time at ~200 wpm", () => {
    const text = Array.from({ length: 600 }, () => "word").join(" ");
    expect(computeMarkdownStats(text).readingMinutes).toBe(3);
  });
});

describe("Obsidian parity: daily note stepping", () => {
  const d1 = makeNode({ id: 10, title: "2026-12-18" });
  const d2 = makeNode({ id: 11, title: "2026-12-20" });
  const d3 = makeNode({ id: 12, title: "2026-12-21" });
  const other = makeNode({ id: 13, title: "Meeting Notes" });
  const trashedDaily = makeNode({ id: 14, title: "2026-12-19", props: { _trashed: "true" } });
  const all = [d3, other, d1, trashedDaily, d2];

  test("findDailyNotes returns active YYYY-MM-DD notes sorted chronologically", () => {
    expect(findDailyNotes(all).map((n) => n.title)).toEqual([
      "2026-12-18",
      "2026-12-20",
      "2026-12-21",
    ]);
  });

  test("steps through existing daily notes from an active daily note, falling back to +/- 1 day at edges", () => {
    expect(resolveDailyStepTarget(all, d2, -1, "2026-12-21")).toEqual({
      node: d1,
      iso: "2026-12-18",
    });
    expect(resolveDailyStepTarget(all, d2, 1, "2026-12-21")).toEqual({
      node: d3,
      iso: "2026-12-21",
    });
    // At earliest existing daily note, stepping back falls back to previous calendar day
    expect(resolveDailyStepTarget(all, d1, -1, "2026-12-21")).toEqual({
      node: null,
      iso: "2026-12-17",
    });
    // At latest existing daily note, stepping forward falls back to next calendar day
    expect(resolveDailyStepTarget(all, d3, 1, "2026-12-21")).toEqual({
      node: null,
      iso: "2026-12-22",
    });
  });

  test("steps relative to today when active page is not a daily note", () => {
    expect(resolveDailyStepTarget(all, other, -1, "2026-12-21")).toEqual({
      node: d2,
      iso: "2026-12-20",
    });
    expect(resolveDailyStepTarget(all, other, 1, "2026-12-21")).toEqual({
      node: null,
      iso: "2026-12-22",
    });
  });
});

describe("Obsidian parity: random note selection", () => {
  test("excludes templates, trashed, hidden notes, and avoids current page when >1 exists", () => {
    const a = makeNode({ id: 1, title: "Alpha" });
    const b = makeNode({ id: 2, title: "Beta" });
    const hidden = makeNode({ id: 3, title: "Backing List", props: { _sidebar_hidden: "true" } });
    const tpl = makeNode({ id: 4, title: "Meeting Template", props: { _page_template: "true" } });
    const trashed = makeNode({ id: 5, title: "Old Note", props: { _trashed: "true" } });

    const picked = pickRandomNote([a, b, hidden, tpl, trashed], a.id, () => 0);
    expect(picked?.id).toBe(b.id);
  });

  test("returns the sole note if only one active note exists, or null when empty", () => {
    const only = makeNode({ id: 1, title: "Solo" });
    expect(pickRandomNote([only], only.id)?.id).toBe(only.id);
    expect(pickRandomNote([], null)).toBeNull();
  });
});

describe("Obsidian parity: Note Composer (extract & merge)", () => {
  test("deriveExtractTitle cleans markdown formatting and unsafe wikilink chars", () => {
    expect(deriveExtractTitle("## **Auth / Token** [[Flow|Flow Spec]]")).toBe("Auth Token Flow Spec");
    expect(deriveExtractTitle("- [ ] Ship v1#beta")).toBe("Ship v1 beta");
    expect(deriveExtractTitle("   \n  ")).toBe("Extracted Note");
  });

  test("planSelectionExtract handles plain text and heading-led selections", () => {
    const doc = "Intro\n\n## Details\nBody line 1\nBody line 2\n\nOutro";
    const start = doc.indexOf("## Details");
    const end = doc.indexOf("\n\nOutro");
    const plan = planSelectionExtract(doc, start, end);
    expect(plan).not.toBeNull();
    expect(plan!.kind).toBe("selection");
    expect(plan!.suggestedTitle).toBe("Details");
    expect(plan!.extractedBody).toBe("Body line 1\nBody line 2");

    expect(applyExtractReplacement(doc, plan!, "Details", false)).toBe(
      "Intro\n\n[[Details]]\n\nOutro",
    );
    expect(applyExtractReplacement(doc, plan!, "Details", true)).toBe(
      "Intro\n\n![[Details]]\n\nOutro",
    );
  });

  test("planHeadingExtract extracts enclosing section, includes nested subheadings, and ignores code fences", () => {
    const doc = [
      "# Top",
      "",
      "## Section A",
      "Intro A",
      "### Sub A1",
      "```bash",
      "## not a heading",
      "```",
      "After fence",
      "",
      "## Section B",
      "Body B",
    ].join("\n");

    const cursorInsideSub = doc.indexOf("After fence") + 3;
    const planSub = planHeadingExtract(doc, cursorInsideSub);
    expect(planSub?.suggestedTitle).toBe("Sub A1");
    expect(planSub?.extractedBody).toBe("```bash\n## not a heading\n```\nAfter fence");

    const cursorInSectionA = doc.indexOf("Intro A") + 2;
    const planA = planHeadingExtract(doc, cursorInSectionA);
    expect(planA?.suggestedTitle).toBe("Section A");
    expect(planA?.extractedBody).toContain("### Sub A1");
    expect(planA?.extractedBody).not.toContain("## Section B");

    const replaced = applyExtractReplacement(doc, planA!, "Section A", false);
    expect(replaced).toBe("# Top\n\n[[Section A]]\n\n## Section B\nBody B");
  });

  test("buildMergedBody joins target and source cleanly with or without heading", () => {
    expect(buildMergedBody("Existing text.", "Old Note", "Incoming details.", true)).toBe(
      "Existing text.\n\n## Old Note\n\nIncoming details.",
    );
    expect(buildMergedBody("Existing text.", "Old Note", "Incoming details.", false)).toBe(
      "Existing text.\n\nIncoming details.",
    );
    expect(buildMergedBody("", "Old Note", "Incoming details.", true)).toBe(
      "## Old Note\n\nIncoming details.",
    );
  });
});

describe("Obsidian parity: Vault open tasks extraction", () => {
  test("extracts unchecked tasks with heading context while skipping done items, fences, templates, and trash", () => {
    const note = makeNode({
      id: 1,
      title: "Sprint",
      body_md: [
        "# Sprint 12",
        "- [x] Already finished",
        "- [ ] Wire Note Composer",
        "## QA",
        "```md",
        "- [ ] Fake task inside code block",
        "```",
        "  * [ ] Test mobile layout",
      ].join("\n"),
    });
    const tpl = makeNode({
      id: 2,
      title: "Daily Template",
      body_md: "- [ ] Template item",
      props: { _page_template: "true" },
    });
    const trashed = makeNode({
      id: 3,
      title: "Old Sprint",
      body_md: "- [ ] Trashed item",
      props: { _trashed: "true" },
    });

    const tasks = extractVaultOpenTasks([note, tpl, trashed]);
    expect(tasks).toHaveLength(2);
    expect(tasks[0]).toMatchObject({
      lineIdx: 2,
      text: "Wire Note Composer",
      heading: "Sprint 12",
    });
    expect(tasks[1]).toMatchObject({
      lineIdx: 7,
      text: "Test mobile layout",
      heading: "QA",
    });
  });

  test("skips canvas pages and private backing lists", () => {
    const canvas = makeNode({
      id: 10,
      title: "Architecture Canvas",
      view_mode: "canvas",
      body_md: "- [ ] Should not appear",
    });
    const backing = makeNode({
      id: 11,
      title: "Status Options",
      props: { _backing_list: "true", _sidebar_hidden: "true" },
      body_md: "- [ ] Hidden backing item",
    });
    expect(extractVaultOpenTasks([canvas, backing])).toEqual([]);
  });
});

describe("Obsidian parity: Collection & embedded block safety guards", () => {
  test("blocks extracting selections or headings that overlap embedded collections or column layouts", () => {
    const doc = [
      "## Pure Prose",
      "Safe paragraph here.",
      "",
      "## Dashboard Section",
      "Intro before board.",
      ":::trackr-embed 42:::",
      "",
      "## Columns Section",
      ":::trackr-row 6:12 6:text",
      "",
      "Notes beside board",
      "",
      ":::",
    ].join("\n");

    // Pure prose section extracts cleanly
    const pureRes = planHeadingExtractSafe(doc, doc.indexOf("Safe paragraph") + 2);
    expect(pureRes.ok).toBe(true);
    if (pureRes.ok) {
      expect(pureRes.plan.suggestedTitle).toBe("Pure Prose");
      expect(pureRes.plan.extractedBody).toBe("Safe paragraph here.");
    }

    // Section containing an embedded collection is blocked so the block isn't detached
    const embedRes = planHeadingExtractSafe(doc, doc.indexOf("Intro before board") + 2);
    expect(embedRes.ok).toBe(false);

    // Selection overlapping a multi-line row layout is blocked
    const selStart = doc.indexOf("Notes beside board");
    const selEnd = selStart + "Notes beside board".length;
    expect(spanTouchesEmbedRow(doc, selStart, selEnd)).toBe(true);
    const selRes = planSelectionExtractSafe(doc, selStart, selEnd);
    expect(selRes.ok).toBe(false);
  });

  test("checkMergeSourceSafety & isValidMergeTarget protect collections, canvas, backing lists, embedded blocks, and children", () => {
    const plain = makeNode({ id: 1, title: "Plain Note", body_md: "Hello" });
    const otherPlain = makeNode({ id: 2, title: "Target Note", body_md: "World" });
    const colPage = makeNode({ id: 3, title: "Tasks DB", view_mode: "collection" });
    const canvasPage = makeNode({ id: 4, title: "Diagram", view_mode: "canvas" });
    const backingPage = makeNode({
      id: 5,
      title: "Private Options",
      props: { _backing_list: "true", _sidebar_hidden: "true" },
    });
    const parentNote = makeNode({ id: 6, title: "Parent Note" });
    const childNote = makeNode({ id: 7, title: "Child Note", parent_id: 6 });
    const hostNote = makeNode({ id: 8, title: "Host Note" });
    const fakeBlock = {
      id: 99,
      workspace_id: 1,
      container_id: 8,
      kind: "collection",
      title: "Inline Tasks",
      config_dcf: "",
      sort_order: 0,
      col_span: 12,
      updated_at: "2026-12-21T00:00:00Z",
    } as PageBlock;

    const all = [plain, otherPlain, colPage, canvasPage, backingPage, parentNote, childNote, hostNote];

    expect(checkMergeSourceSafety(plain, all, [fakeBlock]).ok).toBe(true);
    expect(checkMergeSourceSafety(colPage, all, [fakeBlock]).ok).toBe(false);
    expect(checkMergeSourceSafety(canvasPage, all, [fakeBlock]).ok).toBe(false);
    expect(checkMergeSourceSafety(backingPage, all, [fakeBlock]).ok).toBe(false);
    expect(checkMergeSourceSafety(parentNote, all, [fakeBlock]).ok).toBe(false);
    expect(checkMergeSourceSafety(hostNote, all, [fakeBlock]).ok).toBe(false);

    expect(isValidMergeTarget(otherPlain, plain.id)).toBe(true);
    expect(isValidMergeTarget(plain, plain.id)).toBe(false);
    expect(isValidMergeTarget(colPage, plain.id)).toBe(false);
    expect(isValidMergeTarget(canvasPage, plain.id)).toBe(false);
    expect(isValidMergeTarget(backingPage, plain.id)).toBe(false);
  });

  test("safeTemplateInsertPos keeps prose offsets intact and snaps past embedded blocks/rows", () => {
    const doc = [
      "# Top",
      "Some prose here.",
      ":::trackr-embed 42:::",
      "After embed.",
      ":::trackr-row 6:12 6:text",
      "",
      "Column notes",
      "",
      ":::",
      "Tail line.",
    ].join("\n");

    const prosePos = doc.indexOf("prose") + 2;
    expect(safeTemplateInsertPos(doc, prosePos)).toBe(prosePos);

    const embedLineStart = doc.indexOf(":::trackr-embed 42:::");
    const embedLineEnd = embedLineStart + ":::trackr-embed 42:::".length;
    expect(safeTemplateInsertPos(doc, embedLineStart + 5)).toBe(embedLineEnd);

    const insideRow = doc.indexOf("Column notes") + 3;
    const rowCloseEnd = doc.indexOf("\nTail line.");
    expect(safeTemplateInsertPos(doc, insideRow)).toBe(rowCloseEnd);

    // Built-in full-page collection templates are excluded from text-page template insertion
    const allBuiltins = BUILTIN_TEMPLATES.map(templateOfBuiltin);
    const textOnly = allBuiltins.filter(isTextTemplate);
    expect(textOnly.some((t) => t.id === "builtin_meeting")).toBe(true);
    expect(textOnly.some((t) => t.id === "builtin_project_page")).toBe(true);
    expect(textOnly.some((t) => t.id === "builtin_tasks")).toBe(false);
    expect(textOnly.some((t) => t.id === "builtin_crm")).toBe(false);
  });

  test("planTemplateFieldMerge splits matching schema fields vs ad-hoc fields and preserves existing values", () => {
    const target = makeNode({
      id: 20,
      title: "Fix login crash",
      models: ["Task"],
      props: { Status: "In Progress", Priority: "" },
    });
    const tpl = {
      id: "node_99",
      name: "Bug Report",
      icon: "!",
      body_md: "## Steps\n1. ",
      nodeId: 99,
      props: {
        _page_template: "true",
        _template_collection: "5",
        icon: "!",
        full_width: "true",
        Status: "Todo", // already set on target -> skipped
        Priority: "High", // blank on target & in schema -> matchingBlank
        Environment: "Production", // not in schema -> adHocNew
        Severity: "P1", // not in schema -> adHocNew
        EmptyNote: "", // blank on template -> ignored
      },
    };
    const schema = new Set(["Status", "Priority", "Due"]);
    const plan = planTemplateFieldMerge(tpl, target, schema);

    expect(plan.hasSchema).toBe(true);
    expect(plan.matchingBlank).toEqual([{ key: "Priority", value: "High" }]);
    expect(plan.adHocNew).toEqual([
      { key: "Environment", value: "Production" },
      { key: "Severity", value: "P1" },
    ]);
    expect(plan.skippedExisting).toEqual([{ key: "Status", value: "Todo" }]);

    // Matching only (default on schema-backed pages)
    expect(buildTemplatePropPatch(plan, { mergeMatching: true, mergeAdHoc: false })).toEqual({
      Priority: "High",
    });
    // Opt-in ad-hoc merge too
    expect(buildTemplatePropPatch(plan, { mergeMatching: true, mergeAdHoc: true })).toEqual({
      Priority: "High",
      Environment: "Production",
      Severity: "P1",
    });
    // Content only
    expect(buildTemplatePropPatch(plan, { mergeMatching: false, mergeAdHoc: false })).toEqual({});
  });

  test("insertableTemplatesForNode includes owning collection row templates and excludes foreign row/collection/canvas templates", () => {
    const row = makeNode({ id: 30, title: "Row A" });
    const templates = [
      { id: "node_1", name: "My Row Tpl", icon: "!", body_md: "a", nodeId: 1, collectionBlockId: 10 },
      { id: "node_2", name: "Other Row Tpl", icon: "!", body_md: "b", nodeId: 2, collectionBlockId: 99 },
      { id: "node_3", name: "Vault Note Tpl", icon: "⊞", body_md: "c", nodeId: 3 },
      { id: "node_4", name: "Canvas Tpl", icon: "◇", body_md: "", nodeId: 4, view: "canvas" },
      ...BUILTIN_TEMPLATES.map(templateOfBuiltin),
    ];

    const list = insertableTemplatesForNode(templates, row, [10]);
    expect(list[0].id).toBe("node_1"); // owning collection row template first
    expect(list.some((t) => t.id === "node_2")).toBe(false); // foreign collection row template excluded
    expect(list.some((t) => t.id === "node_3")).toBe(true); // vault text template included
    expect(list.some((t) => t.id === "node_4")).toBe(false); // canvas template excluded
    expect(list.some((t) => t.id === "builtin_meeting")).toBe(true);
    expect(list.some((t) => t.id === "builtin_tasks")).toBe(false); // full-page collection excluded
  });

  test("findLinkAtPos detects wikilinks, embeds, markdown links, and bare URLs", () => {
    const line =
      "See [[Roadmap#Q4|Q4 Plan]], ![[Spec]], [Trackr](https://trackr.dev/docs), and https://example.com/path.";
    const doc = Text.of([line]);

    expect(findLinkAtPos(doc, line.indexOf("Roadmap") + 2)).toEqual({
      kind: "wikilink",
      target: "Roadmap#Q4",
    });
    expect(findLinkAtPos(doc, line.indexOf("Spec") + 1)).toEqual({
      kind: "wikilink",
      target: "Spec",
    });
    expect(findLinkAtPos(doc, line.indexOf("Trackr") + 1)).toEqual({
      kind: "url",
      url: "https://trackr.dev/docs",
    });
    expect(findLinkAtPos(doc, line.indexOf("example.com") + 3)).toEqual({
      kind: "url",
      url: "https://example.com/path",
    });
    expect(findLinkAtPos(doc, 1)).toBeNull();
  });

  test("currentTimeFormatted and formatPageMarkdownForCopy format cleanly without embed markers", () => {
    expect(currentTimeFormatted(new Date(2026, 11, 21, 7, 5))).toBe("07:05");
    expect(currentTimeFormatted(new Date(2026, 11, 21, 18, 42))).toBe("18:42");

    expect(
      formatPageMarkdownForCopy({
        title: "Architecture",
        body_md: "Intro.\n\n:::trackr-embed 42:::\n\nDetails.",
      }),
    ).toBe("# Architecture\n\nIntro.\n\nDetails.");

    // Doesn't double-prepend title if body already starts with H1
    expect(
      formatPageMarkdownForCopy({
        title: "Architecture",
        body_md: "# Architecture\n\nAlready has H1.",
      }),
    ).toBe("# Architecture\n\nAlready has H1.");
  });

  test("extractVaultUnresolvedLinks finds phantom links while skipping code, embeds, canvas, and backing lists", () => {
    const nodes = [
      makeNode({
        id: 1,
        title: "Overview",
        props: { aliases: "Home, Index" },
        body_md: [
          "See [[Missing Alpha]] and [[Missing Beta|Beta]] and [[Home]].",
          "Inline code `[[Ignored Inline]]` should not count.",
          "```md",
          "[[Ignored Fenced]]",
          "```",
          ":::trackr-embed 99:::",
          "Also skip [[diagram.canvas]] and [[photo.png]].",
        ].join("\n"),
      }),
      makeNode({
        id: 2,
        title: "Followup",
        body_md: "Another mention of [[missing alpha#Details]] and [[Missing Gamma]].",
        props: { related: "[[Missing Alpha]]" },
      }),
      makeNode({
        id: 3,
        title: "Hidden Backing",
        props: { _backing_list: "true" },
        body_md: "[[From Backing List]]",
      }),
      makeNode({
        id: 4,
        title: "Diagram",
        view_mode: "canvas",
        body_md: '{"nodes":[{"text":"[[From Canvas]]"}]}',
      }),
      makeNode({
        id: 5,
        title: "Trashed",
        props: { _trashed: "true" },
        body_md: "[[From Trash]]",
      }),
    ];

    const unresolved = extractVaultUnresolvedLinks(nodes);
    expect(unresolved.map((u) => u.target)).toEqual([
      "Missing Alpha",
      "Missing Beta",
      "Missing Gamma",
    ]);
    expect(unresolved[0].count).toBe(3); // body in #1 + body in #2 + prop in #2
    expect(unresolved[0].sources.map((s) => s.nodeId)).toEqual([1, 2]);
    expect(hasMatchingVaultTitle("home", nodes)).toBe(true);
    expect(hasMatchingVaultTitle("Missing Alpha", nodes)).toBe(false);
    expect(isValidWikilinkStubTitle("Missing Alpha")).toBe(true);
    expect(isValidWikilinkStubTitle("diagram.canvas")).toBe(false);
    expect(isValidWikilinkStubTitle("   ")).toBe(false);
  });

  test("resolveSafeStubParentId walks above collections, rows, canvas, and backing lists", () => {
    const hub = makeNode({ id: 1, title: "Projects", parent_id: null });
    const col = makeNode({ id: 2, title: "Tasks", parent_id: 1, view_mode: "collection" });
    const row = makeNode({ id: 3, title: "Task 1", parent_id: 2, props: { _collection: "col_tasks" } });
    const canvas = makeNode({ id: 4, title: "Board", parent_id: 1, view_mode: "canvas" });
    const rootCol = makeNode({ id: 5, title: "Top Collection", parent_id: null, view_mode: "collection" });
    const backing = makeNode({ id: 6, title: "Status List", parent_id: 1, props: { _backing_list: "true" } });
    const all = [hub, col, row, canvas, rootCol, backing];

    expect(resolveSafeStubParentId(hub, all)).toBe(1);
    expect(resolveSafeStubParentId(col, all)).toBe(1);
    expect(resolveSafeStubParentId(row, all)).toBe(1);
    expect(resolveSafeStubParentId(canvas, all)).toBe(1);
    expect(resolveSafeStubParentId(backing, all)).toBe(1);
    expect(resolveSafeStubParentId(rootCol, all)).toBeNull();
  });
});
