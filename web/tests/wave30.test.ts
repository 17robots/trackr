import { describe, expect, it } from "bun:test";
import { encodeFlatDcf } from "../src/api";
import { extractPageSections } from "../src/pageOutlineParser";
import { createPointerHoverGuard } from "../src/pointerHoverGuard";
import { loadDailyNotesEnabled, saveDailyNotesEnabled } from "../src/workspacePrefs";
import {
  alignCanvasNodes,
  cardsInsideGroup,
  computeEdgeCurve,
  computePulledLinkedNodes,
  computeSmartSnap,
  distributeCanvasNodes,
  exportCanvasToSvg,
  extractCanvasLinkedTitles,
  extractCanvasSearchableText,
  extractMarkdownSubpath,
  extractSemanticCardSummary,
  layoutCanvasNodes,
  matchCanvasNodeSize,
  parseCanvasDocument,
  serializeCanvasDocument,
  toggleMarkdownTaskLine,
  type CanvasDocument,
} from "../src/canvasDiagram";
import { getStarterRecipesForConnection } from "../src/automations/starterRecipes";

describe("v0.30 Canvas Upgrade (styled connectors & richer groups)", () => {
  it("round-trips styled edges and collapsible group metadata", () => {
    const doc: CanvasDocument = {
      nodes: [
        {
          id: "g1",
          type: "group",
          label: "Architecture",
          x: 0,
          y: 0,
          width: 480,
          height: 48,
          collapsed: true,
          expandedHeight: 320,
          fillStyle: "outline",
        },
        { id: "c1", type: "text", text: "Core", x: 40, y: 80, width: 180, height: 100 },
        { id: "c2", type: "file", file: "Roadmap.md", x: 260, y: 80, width: 180, height: 100 },
      ],
      edges: [
        {
          id: "e1",
          fromNode: "c1",
          toNode: "c2",
          lineStyle: "dashed",
          routeStyle: "orthogonal",
          strokeWidth: 3,
          fromEnd: "arrow",
          toEnd: "arrow",
          label: "syncs",
        },
      ],
    };

    const json = serializeCanvasDocument(doc);
    const parsed = parseCanvasDocument(json);
    expect(parsed.nodes[0].collapsed).toBe(true);
    expect(parsed.nodes[0].expandedHeight).toBe(320);
    expect(parsed.nodes[0].fillStyle).toBe("outline");
    expect(parsed.edges[0].lineStyle).toBe("dashed");
    expect(parsed.edges[0].routeStyle).toBe("orthogonal");
    expect(parsed.edges[0].strokeWidth).toBe(3);

    // Collapsed group still knows its contained cards using expandedHeight
    expect(cardsInsideGroup(parsed.nodes[0], parsed.nodes)).toEqual(["c1", "c2"]);
  });

  it("computes straight, orthogonal, and curved connector paths", () => {
    const p1 = { x: 100, y: 100 };
    const p2 = { x: 320, y: 240 };
    const straight = computeEdgeCurve(p1, "right", p2, "left", "straight");
    expect(straight.path).toContain("L 320.0 240.0");

    const ortho = computeEdgeCurve(p1, "right", p2, "left", "orthogonal");
    expect(ortho.path.split("L ").length).toBeGreaterThanOrEqual(4);

    const curved = computeEdgeCurve(p1, "right", p2, "left", "curved");
    expect(curved.path).toContain(" C ");
  });

  it("extracts clean searchable text and linked vault titles without JSON/hex noise", () => {
    const body =
      "Canvas overview prose referencing [[System Spec]]\n\n```trackr-canvas\n" +
      JSON.stringify({
        nodes: [
          { id: "g1", type: "group", label: "Backend", x: 0, y: 0, width: 400, height: 300, color: "#e05252" },
          { id: "c1", type: "text", text: "# API\n- [ ] Wire [[Auth Flow]]", x: 20, y: 40, width: 200, height: 100 },
          { id: "c2", type: "file", file: "Docs/Roadmap.md", subpath: "#Q2", x: 240, y: 40, width: 200, height: 100 },
          { id: "c3", type: "file", file: "/blobs/arch.png", x: 240, y: 180, width: 200, height: 120 },
        ],
        edges: [{ id: "e1", fromNode: "c1", toNode: "c2", label: "tracks" }],
      }) +
      "\n```\n";

    const searchable = extractCanvasSearchableText(body);
    expect(searchable).toContain("Canvas overview prose");
    expect(searchable).toContain("Backend");
    expect(searchable).toContain("Roadmap #Q2");
    expect(searchable).toContain("tracks");
    expect(searchable).not.toContain("fromNode");
    expect(searchable).not.toContain("#e05252");

    const linked = extractCanvasLinkedTitles(body);
    expect(linked).toEqual(["System Spec", "Auth Flow", "Roadmap"]);
  });

  it("extracts subpath headings, toggles card checkboxes, aligns/distributes, snaps, and exports SVG", () => {
    const md = "# Intro\nHello\n## Architecture\nCore details\n### Sub\nMore\n## Next\nDone";
    expect(extractMarkdownSubpath(md, "#Architecture")).toBe("## Architecture\nCore details\n### Sub\nMore");

    const toggled = toggleMarkdownTaskLine("# Tasks\n- [ ] Ship canvas\n- [x] Done", 1);
    expect(toggled).toBe("# Tasks\n- [x] Ship canvas\n- [x] Done");

    const nodes = [
      { id: "a", type: "text" as const, text: "A", x: 0, y: 0, width: 100, height: 80 },
      { id: "b", type: "text" as const, text: "B", x: 140, y: 30, width: 160, height: 100 },
      { id: "c", type: "text" as const, text: "C", x: 400, y: 60, width: 120, height: 60 },
    ];
    const sel = new Set(["a", "b", "c"]);
    const aligned = alignCanvasNodes(nodes, sel, "top");
    expect(aligned.every((n) => n.y === 0)).toBe(true);

    const distributed = distributeCanvasNodes(nodes, sel, "horizontal");
    // Total span 0..520 = 520, sum widths = 380, gap = 70 => b.x = 100 + 70 = 170
    expect(distributed[1].x).toBe(170);

    const matched = matchCanvasNodeSize(nodes, sel, "both");
    expect(matched.every((n) => n.width === 160 && n.height === 100)).toBe(true);

    const snap = computeSmartSnap(
      { minX: 144, minY: 200, maxX: 244, maxY: 280 },
      [nodes[1]],
      8,
    );
    expect(snap.dx).toBe(-4);
    expect(snap.guides.some((g) => g.axis === "x" && g.pos === 140)).toBe(true);

    const svg = exportCanvasToSvg({ nodes, edges: [{ id: "e1", fromNode: "a", toNode: "b", label: "feeds" }] });
    expect(svg).toContain("<svg ");
    expect(svg).toContain("feeds");
  });

  it("supports borderless floating labels, semantic zoom summaries, tidy layout, and pulling linked notes", () => {
    const doc: CanvasDocument = {
      nodes: [
        { id: "lbl", type: "text", cardStyle: "label", text: "Northern Line", x: 0, y: 0, width: 220, height: 52 },
        { id: "o3", type: "text", text: "~~[[Outpost 3]]~~\nWatchpost · Garrison", x: 400, y: 120, width: 250, height: 180 },
        { id: "o9", type: "text", text: "[[Outpost 9]]\nOutpost · Relay", x: 100, y: 40, width: 250, height: 120 },
      ],
      edges: [{ id: "e1", fromNode: "o9", toNode: "o3" }],
    };

    const parsed = parseCanvasDocument(serializeCanvasDocument(doc));
    expect(parsed.nodes[0].cardStyle).toBe("label");
    expect(parsed.nodes[1].cardStyle).toBeUndefined();

    // Semantic zoom preserves strikethrough and strips wikilink syntax
    const sem = extractSemanticCardSummary(parsed.nodes[1]);
    expect(sem.title).toBe("Outpost 3");
    expect(sem.subtitle).toBe("Watchpost · Garrison");
    expect(sem.struck).toBe(true);

    // Tidy tree layout places parent (o9) above child (o3)
    const treeNodes = layoutCanvasNodes(parsed.nodes, parsed.edges, new Set(), "tree");
    const n9 = treeNodes.find((n) => n.id === "o9")!;
    const n3 = treeNodes.find((n) => n.id === "o3")!;
    expect(n9.y).toBeLessThan(n3.y);

    // Tidy flow layout places parent (o9) left of child (o3)
    const flowNodes = layoutCanvasNodes(parsed.nodes, parsed.edges, new Set(), "flow");
    expect(flowNodes.find((n) => n.id === "o9")!.x).toBeLessThan(flowNodes.find((n) => n.id === "o3")!.x);

    // Pull linked notes discovers both outgoing [[Outpost 3]] and backlink Session 5
    const mockNodes = [
      { id: 10, workspace_id: 1, parent_id: null, kind: "page", title: "Outpost 3", body_md: "Captain: [[Outpost 3 Captain]]", props: {}, updated_at: "" },
      { id: 11, workspace_id: 1, parent_id: null, kind: "page", title: "Session 5", body_md: "Visited [[Outpost 3]]", props: {}, updated_at: "" },
    ] as Parameters<typeof computePulledLinkedNodes>[2];
    const pulled = computePulledLinkedNodes(parsed, new Set(["o3"]), mockNodes, 734);
    expect(pulled.nodes.map((n) => n.file)).toContain("Outpost 3.md");
    expect(pulled.nodes.map((n) => n.file)).toContain("Session 5.md");
    expect(pulled.edges.length).toBe(pulled.nodes.length);
  });
});

describe("v0.30 Starter Automation Recipes", () => {
  it("generates AI starter recipes bound to the new connection", () => {
    const recipes = getStarterRecipesForConnection("MyOllama", "ollama");
    expect(recipes.length).toBeGreaterThanOrEqual(2);
    expect(recipes[0].draft.steps[0].kind).toBe("ai_prompt");
    expect(recipes[0].draft.steps[0].connection).toBe("MyOllama");
  });

  it("substitutes __CONNECTION__ from pack manifest starter_recipes", () => {
    const recipes = getStarterRecipesForConnection("OpenRouterKey", "openrouter", {
      id: "openrouter",
      name: "OpenRouter",
      tier: "community",
      version: "1.0.0",
      author: "17robots",
      description: "",
      source_url: "",
      enabled: true,
      installed: true,
      updated_at: "",
      manifest: {
        id: "openrouter",
        name: "OpenRouter",
        allowed_hosts: ["openrouter.ai"],
        starter_recipes: [
          {
            id: "or_sum",
            name: "Summarize via __CONNECTION__",
            description: "Uses __CONNECTION__",
            trigger: { kind: "manual", pageContext: true },
            steps: [{ kind: "ai_prompt", connection: "__CONNECTION__", prompt: "Hi" }],
          },
        ],
      },
    });
    expect(recipes).toHaveLength(1);
    expect(recipes[0].name).toBe("Summarize via OpenRouterKey");
    expect(recipes[0].draft.steps[0].connection).toBe("OpenRouterKey");
  });
});

describe("v0.30.3 UX & Keyboard Polish", () => {
  it("extractPageSections returns headings and embedded blocks in document order", () => {
    const body = [
      "# Overview",
      ":::trackr-row 6:10 6:11:::",
      "## Notes",
      ":::trackr-embed 12:::",
    ].join("\n");
    const blocks = [
      { id: 10, container_id: 1, kind: "collection", config_dcf: encodeFlatDcf({ title: "Tasks" }), x: 0, y: 0, w: 6, h: 1 },
      { id: 11, container_id: 1, kind: "collection", config_dcf: encodeFlatDcf({ title: "Schedule" }), x: 6, y: 0, w: 6, h: 1 },
      { id: 12, container_id: 1, kind: "collection", config_dcf: encodeFlatDcf({ title: "Inbox" }), x: 0, y: 1, w: 12, h: 1 },
    ] as unknown as Parameters<typeof extractPageSections>[1];
    const sections = extractPageSections(body, blocks, []);
    expect(sections.map((s) => s.label)).toEqual(["Overview", "Tasks", "Schedule", "Notes", "Inbox"]);
    expect(sections.map((s) => s.kind)).toEqual(["heading", "block", "block", "heading", "block"]);
  });

  it("loadDailyNotesEnabled and saveDailyNotesEnabled persist preference cleanly", () => {
    const store = new Map<string, string>();
    const prevStorage = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    };
    try {
      expect(loadDailyNotesEnabled()).toBe(true);
      saveDailyNotesEnabled(false);
      expect(loadDailyNotesEnabled()).toBe(false);
      saveDailyNotesEnabled(true);
      expect(loadDailyNotesEnabled()).toBe(true);
    } finally {
      (globalThis as Record<string, unknown>).localStorage = prevStorage;
    }
  });

  it("createPointerHoverGuard ignores stationary or sub-threshold pointer events until real movement", () => {
    const guard = createPointerHoverGuard(3);
    const hits: number[] = [];

    // First synthetic mousemove under a newly rendered/scrolled list only records baseline.
    guard.onMove({ clientX: 120, clientY: 200 }, () => hits.push(1));
    // Sub-threshold jitter or identical coordinates remain ignored.
    guard.onMove({ clientX: 121, clientY: 201 }, () => hits.push(2));
    expect(hits).toEqual([]);

    // Real pointer movement (>= 3px) unlocks hover selection.
    guard.onMove({ clientX: 126, clientY: 200 }, () => hits.push(3));
    expect(hits).toEqual([3]);

    // Subsequent movements continue updating selection while unlocked.
    guard.onMove({ clientX: 127, clientY: 200 }, () => hits.push(4));
    expect(hits).toEqual([3, 4]);

    // Locking (e.g. on ArrowDown or query change) suppresses stationary events again.
    guard.lock();
    guard.onMove({ clientX: 127, clientY: 200 }, () => hits.push(5));
    guard.onMove({ clientX: 128, clientY: 200 }, () => hits.push(6));
    expect(hits).toEqual([3, 4]);

    // Moving >= 3px unlocks again.
    guard.onMove({ clientX: 135, clientY: 200 }, () => hits.push(7));
    expect(hits).toEqual([3, 4, 7]);
  });
});
