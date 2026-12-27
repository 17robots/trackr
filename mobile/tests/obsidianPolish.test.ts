import { describe, expect, test } from "bun:test";
import {
  buildResolvedLinkSet,
  CALLOUT_RE,
  computeHeadingFoldState,
  isWikilinkResolved,
  parseBlocksAndFootnotes,
} from "../src/MarkdownView";
import {
  buildGraphData,
  buildGraphEdgePaths,
  buildGraphLayout,
  collectNHopNeighborhood,
} from "../src/PageExtrasModals";
import {
  extractBlockSection,
  extractHeadingSection,
  normalizeCalloutKind,
  parseWikiImageEmbed,
} from "../src/RichMarkdownExtras";
import {
  buildNestedTagTree,
  collectIncomingUnlinkedMentions,
  collectLinkedMentionGroups,
  collectOutgoingUnlinkedMentions,
} from "../src/RightInspectorDrawer";
import {
  buildNodePath,
  evaluateNodeSearch,
  parseSearchQuery,
} from "../src/SearchModal";
import type { TrackrNode } from "../src/types";

function makeNode(overrides: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "text",
    updated_at: "2026-05-01T12:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

describe("Obsidian Polish: Callouts, Unresolved Links & Collapsible Headings", () => {
  test("recognizes and normalizes all 27 Obsidian callout aliases", () => {
    const all27 = [
      "note",
      "abstract",
      "summary",
      "tldr",
      "info",
      "todo",
      "tip",
      "hint",
      "important",
      "success",
      "check",
      "done",
      "question",
      "help",
      "faq",
      "warning",
      "caution",
      "attention",
      "failure",
      "fail",
      "missing",
      "danger",
      "error",
      "bug",
      "example",
      "quote",
      "cite",
    ];
    for (const kind of all27) {
      const m = CALLOUT_RE.exec(`[!${kind.toUpperCase()}]- Custom Title`);
      expect(m).not.toBeNull();
      expect(m![1].toLowerCase()).toBe(kind);
      expect(m![2]).toBe("-");
      expect(m![3]).toBe("Custom Title");

      const parsed = parseBlocksAndFootnotes(`> [!${kind}]\n> Body text`);
      expect(parsed.blocks).toHaveLength(1);
      expect(parsed.blocks[0].type).toBe("callout");
    }

    expect(normalizeCalloutKind("tldr")).toBe("abstract");
    expect(normalizeCalloutKind("summary")).toBe("abstract");
    expect(normalizeCalloutKind("done")).toBe("success");
    expect(normalizeCalloutKind("faq")).toBe("question");
    expect(normalizeCalloutKind("help")).toBe("question");
    expect(normalizeCalloutKind("caution")).toBe("warning");
    expect(normalizeCalloutKind("attention")).toBe("warning");
    expect(normalizeCalloutKind("fail")).toBe("failure");
    expect(normalizeCalloutKind("missing")).toBe("failure");
    expect(normalizeCalloutKind("error")).toBe("danger");
    expect(normalizeCalloutKind("cite")).toBe("quote");
    expect(normalizeCalloutKind("unknown-custom")).toBe("note");
  });

  test("resolves wikilinks against titles, aliases, #headings, and ^blockids", () => {
    const nodes = [
      makeNode({ id: 1, title: "Project Alpha", props: { aliases: "Alpha, ProjA" } }),
      makeNode({ id: 2, title: "Deleted Note", props: { _trashed: true } }),
    ];
    const resolved = buildResolvedLinkSet(nodes);

    expect(isWikilinkResolved("Project Alpha", resolved)).toBe(true);
    expect(isWikilinkResolved("alpha", resolved)).toBe(true);
    expect(isWikilinkResolved("ProjA#Overview", resolved)).toBe(true);
    expect(isWikilinkResolved("Project Alpha#^blk1", resolved)).toBe(true);
    expect(isWikilinkResolved("#Local Heading", resolved)).toBe(true);
    expect(isWikilinkResolved("^local-block", resolved)).toBe(true);
    expect(isWikilinkResolved("Missing Page", resolved)).toBe(false);
    expect(isWikilinkResolved("Deleted Note", resolved)).toBe(false);
  });

  test("folds heading sections until the next equal or higher level heading", () => {
    const md = [
      "# Top",
      "Intro para",
      "## Sub A",
      "Sub A para",
      "### Deep A",
      "Deep para",
      "## Sub B",
      "Sub B para",
      "# Next Top",
      "Footer para",
    ].join("\n");
    const { blocks } = parseBlocksAndFootnotes(md);
    // Block indices: 0=#Top, 1=Intro, 2=##SubA, 3=SubA para, 4=###DeepA, 5=Deep para, 6=##SubB, 7=SubB para, 8=#NextTop, 9=Footer
    const foldSubA = computeHeadingFoldState(blocks, { 2: true });
    expect(foldSubA.visibleIndices.has(0)).toBe(true);
    expect(foldSubA.visibleIndices.has(2)).toBe(true);
    expect(foldSubA.visibleIndices.has(3)).toBe(false);
    expect(foldSubA.visibleIndices.has(4)).toBe(false);
    expect(foldSubA.visibleIndices.has(5)).toBe(false);
    expect(foldSubA.visibleIndices.has(6)).toBe(true); // ## Sub B stops fold
    expect(foldSubA.visibleIndices.has(7)).toBe(true);

    const foldTop = computeHeadingFoldState(blocks, { 0: true });
    expect(foldTop.visibleIndices.has(0)).toBe(true);
    expect(foldTop.visibleIndices.has(6)).toBe(false);
    expect(foldTop.visibleIndices.has(8)).toBe(true); // # Next Top stops fold
    expect(foldTop.visibleIndices.has(9)).toBe(true);
  });
});

describe("Obsidian Polish: Transclusions & Wiki-Image Embeds", () => {
  test("parses wiki-image embeds with optional width, WxH, and alt text", () => {
    expect(parseWikiImageEmbed("diagram.png")).toEqual({
      rawPath: "diagram.png",
      alt: "diagram.png",
      width: undefined,
      height: undefined,
    });
    expect(parseWikiImageEmbed("assets/photo.webp|300")).toEqual({
      rawPath: "assets/photo.webp",
      alt: "photo.webp",
      width: 300,
      height: undefined,
    });
    expect(parseWikiImageEmbed("shot.jpg|System Diagram|280x180")).toEqual({
      rawPath: "shot.jpg",
      alt: "System Diagram",
      width: 280,
      height: 180,
    });
    expect(parseWikiImageEmbed("Regular Note#Heading")).toBeNull();
  });

  test("extracts heading sections and ^blockid targets accurately", () => {
    const md = [
      "# Overview",
      "Summary paragraph line 1",
      "line 2 ^intro-para",
      "",
      "- Parent item ^task-block",
      "  - Nested child item",
      "- Sibling item",
      "",
      "> Quote line 1",
      "> Quote line 2 ^q-ref",
      "",
      "## Architecture",
      "Uses SQLite + FTS5.",
      "## Next",
      "Later section.",
    ].join("\n");

    expect(extractHeadingSection(md, "Architecture")).toBe("Uses SQLite + FTS5.");
    expect(extractHeadingSection(md, "Nonexistent")).toBeNull();

    expect(extractBlockSection(md, "^intro-para")).toBe("Summary paragraph line 1\nline 2");
    expect(extractBlockSection(md, "task-block")).toBe("- Parent item\n  - Nested child item");
    expect(extractBlockSection(md, "^q-ref")).toBe("> Quote line 1\n> Quote line 2");
    expect(extractBlockSection(md, "^missing")).toBeNull();
  });
});

describe("Obsidian Polish: RightInspectorDrawer Mentions & Nested Tag Tree", () => {
  test("collects linked snippets, incoming unlinked, and outgoing unlinked mentions with aliases", () => {
    const current = makeNode({
      id: 1,
      title: "Architecture",
      props: { aliases: "SysDesign" },
      body_md: "We talk about [[Roadmap]] and also reference Database Engine without brackets.",
    });
    const linker = makeNode({
      id: 2,
      title: "Meeting Notes",
      body_md: "Reviewed [[SysDesign#Caching]] today and approved [[Architecture]].",
    });
    const unlinkedIn = makeNode({
      id: 3,
      title: "Daily Log",
      body_md: "Spent time reading the SysDesign doc.\n```\nArchitecture in code\n```",
    });
    const targetOut = makeNode({
      id: 4,
      title: "Database Engine",
      body_md: "Storage layer notes.",
    });
    const roadmap = makeNode({
      id: 5,
      title: "Roadmap",
      body_md: "Q3 milestones.",
    });
    const all = [current, linker, unlinkedIn, targetOut, roadmap];

    const linked = collectLinkedMentionGroups(current, all);
    expect(linked).toHaveLength(1);
    expect(linked[0].sourceNode.id).toBe(2);
    expect(linked[0].snippets).toHaveLength(2);

    const incUnlinked = collectIncomingUnlinkedMentions(current, all);
    expect(incUnlinked).toHaveLength(1);
    expect(incUnlinked[0].sourceNode.id).toBe(3);
    expect(incUnlinked[0].matchedText).toBe("SysDesign");

    const outUnlinked = collectOutgoingUnlinkedMentions(current, all, new Set([5]));
    expect(outUnlinked).toHaveLength(1);
    expect(outUnlinked[0].targetNode.id).toBe(4);
    expect(outUnlinked[0].matchedText).toBe("Database Engine");
  });

  test("builds nested #parent/child tag tree with accurate branch and leaf counts", () => {
    const nodes = [
      makeNode({ id: 1, title: "A", body_md: "Work on #project/mobile/ios and #project/mobile" }),
      makeNode({ id: 2, title: "B", body_md: "Work on #project/web\n```ts\n#ignored/code\n```" }),
      makeNode({ id: 3, title: "C", props: { tags: "project/mobile/android, urgent" } }),
    ];
    const tree = buildNestedTagTree(nodes);
    const project = tree.find((t) => t.name === "project");
    expect(project).toBeDefined();
    expect(project!.totalCount).toBe(3);
    const mobile = project!.children.find((c) => c.name === "mobile");
    expect(mobile).toBeDefined();
    expect(mobile!.totalCount).toBe(2);
    expect(mobile!.directCount).toBe(1);
    expect(mobile!.children.map((c) => c.name).sort()).toEqual(["android", "ios"]);
  });
});

describe("Obsidian Polish: SearchModal Operators & Highlighting", () => {
  test("parses /regex/i, task:, task-todo:, task-done:, path:, and -negations", () => {
    const q = parseSearchQuery(
      'path:"Work/Q2" -path:Archive -#draft -"do not match" -legacy /feat|fix/i task-todo:deploy',
    );
    expect(q.pathFilters).toEqual(["work/q2"]);
    expect(q.negatedPathFilters).toEqual(["archive"]);
    expect(q.negatedTagFilters).toEqual(["draft"]);
    expect(q.negatedTerms).toEqual(["do not match", "legacy"]);
    expect(q.regexFilters).toEqual([{ source: "feat|fix", flags: "i", negated: false }]);
    expect(q.taskFilter).toEqual({ mode: "todo", term: "deploy" });
    expect(q.regexError).toBeUndefined();

    const bad = parseSearchQuery("/[unclosed/");
    expect(bad.regexError).toBeDefined();
  });

  test("evaluates operators and produces accurate highlight spans", () => {
    const folder = makeNode({ id: 10, title: "Engineering" });
    const note = makeNode({
      id: 11,
      parent_id: 10,
      title: "Release Checklist",
      body_md: [
        "- [ ] Deploy mobile build #ops",
        "- [x] Deploy staging server",
        "Regex target: FIX-42 ready",
      ].join("\n"),
    });
    const byId = new Map<number, TrackrNode>([
      [10, folder],
      [11, note],
    ]);
    const path = buildNodePath(note, byId);
    expect(path).toBe("Engineering / Release Checklist");

    const todoRes = evaluateNodeSearch(note, parseSearchQuery("path:engineering task-todo:deploy"), path);
    expect(todoRes).not.toBeNull();
    expect(todoRes!.matches).toHaveLength(1);
    expect(todoRes!.matches[0].taskDone).toBe(false);
    expect(todoRes!.matches[0].text.slice(todoRes!.matches[0].matchStart, todoRes!.matches[0].matchEnd).toLowerCase()).toBe("deploy");

    const doneRes = evaluateNodeSearch(note, parseSearchQuery("task-done:staging"), path);
    expect(doneRes).not.toBeNull();
    expect(doneRes!.matches).toHaveLength(1);
    expect(doneRes!.matches[0].taskDone).toBe(true);

    const negRes = evaluateNodeSearch(note, parseSearchQuery("task:deploy -#ops"), path);
    expect(negRes).toBeNull();

    const regexRes = evaluateNodeSearch(note, parseSearchQuery("/FIX-\\d+/"), path);
    expect(regexRes).not.toBeNull();
    expect(regexRes!.matches).toHaveLength(1);
    const m = regexRes!.matches[0];
    expect(m.text.slice(m.matchStart, m.matchEnd)).toBe("FIX-42");
  });
});

describe("Obsidian Polish: Graph 1-3 Hop Neighborhood, Orphans & Unresolved Phantoms", () => {
  test("collects 1, 2, and 3 hop neighborhoods accurately", () => {
    const edges = [
      { from: 1, to: 2, kind: "link" as const },
      { from: 2, to: 3, kind: "link" as const },
      { from: 3, to: 4, kind: "link" as const },
      { from: 4, to: 5, kind: "link" as const },
    ];
    expect(Array.from(collectNHopNeighborhood(1, edges, 1)).sort()).toEqual([1, 2]);
    expect(Array.from(collectNHopNeighborhood(1, edges, 2)).sort()).toEqual([1, 2, 3]);
    expect(Array.from(collectNHopNeighborhood(1, edges, 3)).sort()).toEqual([1, 2, 3, 4]);
  });

  test("builds graph with alias edges, orphan filtering, and optional unresolved phantom nodes", () => {
    const nodes = [
      makeNode({ id: 1, title: "Home", body_md: "Links to [[SecondAlias]] and [[Future Note]]" }),
      makeNode({ id: 2, title: "Second", props: { aliases: "SecondAlias" } }),
      makeNode({ id: 3, title: "Orphan Note" }),
    ];

    const noOrphans = buildGraphData(nodes, { showOrphans: false, showUnresolved: false });
    expect(noOrphans.nodes.map((n) => n.id).sort()).toEqual([1, 2]);
    expect(noOrphans.edges).toHaveLength(1);

    const withUnresolved = buildGraphData(nodes, { showOrphans: false, showUnresolved: true });
    expect(withUnresolved.nodes.some((n) => n.isPhantom && n.title === "Future Note")).toBe(true);
    expect(withUnresolved.edges.some((e) => e.kind === "unresolved")).toBe(true);
  });

  test("batches mobile SVG edges into <=5 Path strings and computes fast finite layout", () => {
    const nodes = Array.from({ length: 100 }, (_, i) =>
      makeNode({
        id: i + 1,
        title: `Note ${i + 1}`,
        parent_id: i > 0 ? Math.floor(i / 4) + 1 : null,
        body_md: `Links [[Note ${((i * 7 + 3) % 100) + 1}]] and [[Missing ${(i % 5) + 1}]]`,
      }),
    );

    const g1 = buildGraphData(nodes, { showOrphans: true, showUnresolved: true, maxNodes: 100 });
    const tWarm = performance.now();
    const g2 = buildGraphData(nodes, { showOrphans: true, showUnresolved: true, maxNodes: 100 });
    expect(performance.now() - tWarm).toBeLessThan(20);
    expect(g2.nodes.length).toBe(g1.nodes.length);

    const layout = buildGraphLayout(g1.nodes, g1.edges, 1);
    expect(layout.size).toBe(g1.nodes.length);
    for (const gp of layout.values()) {
      expect(Number.isFinite(gp.x)).toBe(true);
      expect(Number.isFinite(gp.y)).toBe(true);
    }

    const unfocused = buildGraphEdgePaths(g1.edges, layout, null, false);
    expect(unfocused.link.startsWith("M")).toBe(true);
    expect(unfocused.parent.startsWith("M")).toBe(true);
    expect(unfocused.highlighted).toBe("");
    expect(unfocused.dimmed).toBe("");

    const focused = buildGraphEdgePaths(g1.edges, layout, 1, false);
    expect(focused.highlighted.startsWith("M")).toBe(true);
    expect(focused.dimmed.startsWith("M")).toBe(true);
  });
});
