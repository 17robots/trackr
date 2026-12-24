import { describe, expect, it } from "bun:test";
import {
  cardsInsideGroup,
  computeEdgeCurve,
  parseCanvasDocument,
  serializeCanvasDocument,
  type CanvasDocument,
} from "./canvasDiagram";
import { getStarterRecipesForConnection } from "./automations/starterRecipes";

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
