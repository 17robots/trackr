import { describe, expect, test } from "bun:test";
import { getMobileStarterRecipesForConnection } from "../src/automationRecipes";
import {
  buildMobileSubItemTree,
  buildReciprocalRelationBlockUpdate,
  computeTwoWayMirrorDeltas,
  formatSubItemBadge,
  isSubItemCompleted,
  listSelectableTargetCollections,
} from "../src/databaseDepth";
import { encodeFlatDcf, parseCollectionFields, parseFlatDcf, type PageBlock, type TrackrNode } from "../src/types";

function mkNode(overrides: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "text",
    models: [],
    props: {},
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function mkColBlock(id: number, container_id: number, cfg: Record<string, string>): PageBlock {
  return {
    id,
    workspace_id: 1,
    container_id,
    kind: "collection",
    config_dcf: encodeFlatDcf(cfg),
  };
}

describe("mobile database depth: sub-items", () => {
  test("builds _parent hierarchy with collapsed hiding and completion ratios", () => {
    const parent = mkNode({ id: 10, title: "Epic", props: { Status: "In Progress" } });
    const childDone = mkNode({ id: 11, parent_id: 10, title: "Spec", props: { Status: "Done" } });
    const childOpen = mkNode({ id: 12, parent_id: 10, title: "Code", props: { Status: "In Progress" } });
    const grandchild = mkNode({ id: 13, parent_id: 12, title: "Tests", props: { done: true } });

    const collapsed = buildMobileSubItemTree([parent, childDone, childOpen, grandchild], "_parent", {});
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0]).toMatchObject({
      depth: 0,
      childCount: 2,
      doneCount: 1,
    });
    expect(formatSubItemBadge(collapsed[0].childCount, collapsed[0].doneCount)).toBe("1/2");

    const expanded = buildMobileSubItemTree([parent, childDone, childOpen, grandchild], "_parent", {
      10: true,
      12: true,
    });
    expect(expanded.map((r) => [r.node.id, r.depth, r.childCount, r.doneCount])).toEqual([
      [10, 0, 2, 1],
      [11, 1, 0, 0],
      [12, 1, 1, 1],
      [13, 2, 0, 0],
    ]);
  });

  test("builds self-relation sub-item tree and handles cycles safely", () => {
    const a = mkNode({ id: 1, title: "A", props: { Parent: 2 } });
    const b = mkNode({ id: 2, title: "B", props: { Parent: 1 } });
    const c = mkNode({ id: 3, title: "Root" });
    const d = mkNode({ id: 4, title: "Child", props: { Parent: "3" } });

    const rows = buildMobileSubItemTree([a, b, c, d], "Parent", { 3: true });
    expect(rows.map((r) => r.node.id)).toEqual([3, 4, 1]);
    expect(rows[0].childCount).toBe(1);
    expect(formatSubItemBadge(1, 0)).toBe("1");
  });

  test("isSubItemCompleted recognizes checkbox and terminal status values", () => {
    expect(isSubItemCompleted(mkNode({ id: 1, title: "x", props: { done: true } }))).toBe(true);
    expect(isSubItemCompleted(mkNode({ id: 2, title: "x", props: { done: false } }))).toBe(false);
    expect(isSubItemCompleted(mkNode({ id: 3, title: "x", props: { Status: "Shipped" } }))).toBe(true);
    expect(isSubItemCompleted(mkNode({ id: 4, title: "x", props: { Status: "To Do" } }))).toBe(false);
  });
});

describe("mobile database depth: two-way relations", () => {
  test("lists selectable target collections excluding current, trashed, and backing lists", () => {
    const nodes = [
      mkNode({ id: 1, title: "Sprint Tasks" }),
      mkNode({ id: 2, title: "Sprint Projects" }),
      mkNode({ id: 3, title: "Private Options", props: { _backing_list: true } }),
      mkNode({ id: 4, title: "Old DB", props: { _trashed: true } }),
      mkNode({ id: 20, parent_id: 2, title: "Orion Launch", props: { _collection: "projects" } }),
      mkNode({ id: 21, parent_id: 2, title: "Mobile Redesign", props: { _collection: "projects" } }),
    ];
    const blocks = [
      mkColBlock(100, 1, { title: "Sprint Tasks", collection_tag: "tasks" }),
      mkColBlock(101, 2, { title: "Sprint Projects", collection_tag: "projects" }),
      mkColBlock(102, 3, { title: "Private Options", collection_tag: "opts" }),
      mkColBlock(103, 4, { title: "Old DB", collection_tag: "old" }),
    ];

    const targets = listSelectableTargetCollections(nodes, blocks, 100);
    expect(targets).toEqual([
      { blockId: 101, containerId: 2, label: "Sprint Projects", itemCount: 2 },
    ]);
  });

  test("builds reciprocal relation block update on target collection", () => {
    const tasksBlk = mkColBlock(100, 1, { title: "Sprint Tasks", collection_tag: "tasks" });
    const projectsBlk = mkColBlock(101, 2, {
      title: "Sprint Projects",
      collection_tag: "projects",
      fields_json: JSON.stringify([{ name: "Status", type: "select", choices: ["Active"] }]),
    });

    const updated = buildReciprocalRelationBlockUpdate(
      tasksBlk,
      {
        name: "Project",
        type: "relation",
        relationTarget: "any",
        twoWay: true,
        reverseField: "Tasks",
        reverseBlockId: 101,
      },
      [tasksBlk, projectsBlk],
    );

    expect(updated).not.toBeNull();
    const fields = parseCollectionFields(parseFlatDcf(updated!.config_dcf));
    expect(fields).toHaveLength(2);
    expect(fields[1]).toMatchObject({
      name: "Tasks",
      type: "relation",
      twoWay: true,
      reverseField: "Project",
      reverseBlockId: 100,
    });
  });

  test("computes frame-0 optimistic mirror deltas on add, swap, and unlink", () => {
    const task1 = mkNode({ id: 10, title: "Task 1", props: { Project: 20 } });
    const projA = mkNode({ id: 20, title: "Orion Launch", props: { Tasks: "10,11" } });
    const projB = mkNode({ id: 21, title: "Mobile Redesign", props: {} });
    const nodesById = new Map<number, TrackrNode>([
      [10, task1],
      [20, projA],
      [21, projB],
    ]);
    const tasksBlk = mkColBlock(100, 1, {
      fields_json: JSON.stringify([
        { name: "Project", type: "relation", twoWay: true, reverseField: "Tasks", reverseBlockId: 101 },
      ]),
    });

    // Move task1 from projA (20) -> projB (21)
    const deltas = computeTwoWayMirrorDeltas(task1, { Project: 21 }, nodesById, [tasksBlk]);
    expect(deltas.get(20)).toEqual({ Tasks: 11 });
    expect(deltas.get(21)).toEqual({ Tasks: 10 });

    // Unlink completely
    const unlinkDeltas = computeTwoWayMirrorDeltas(task1, { Project: null }, nodesById, [tasksBlk]);
    expect(unlinkDeltas.get(20)).toEqual({ Tasks: 11 });
    expect(unlinkDeltas.has(21)).toBe(false);
  });
});

describe("mobile starter automation recipes", () => {
  test("returns AI starter recipes for local/BYOK AI providers with connection wired", () => {
    const recipes = getMobileStarterRecipesForConnection("my-ollama", "ollama");
    expect(recipes.length).toBeGreaterThanOrEqual(3);
    expect(recipes[0].name).toContain("my-ollama");
    expect(recipes[0].draft.steps[0].kind).toBe("ai_prompt");
    expect(recipes[0].draft.steps[0].connection).toBe("my-ollama");
    expect(recipes[0].configDcf).toContain("automation_json");
  });

  test("expands __CONNECTION__ placeholders in manifest starter_recipes", () => {
    const recipes = getMobileStarterRecipesForConnection("hn-feed", "hacker_news", {
      id: "hacker_news",
      name: "Hacker News",
      tier: "community",
      version: "1.0.0",
      author: "",
      description: "",
      source_url: "",
      enabled: true,
      installed: true,
      updated_at: "2026-01-01T00:00:00Z",
      manifest: {
        schema_version: 1,
        id: "hacker_news",
        name: "Hacker News",
        tier: "community",
        version: "1.0.0",
        description: "",
        category: "News",
        allowed_hosts: ["hacker-news.firebaseio.com"],
        allow_local_network: false,
        auth: { kinds: ["none"], default_kind: "none" },
        starter_recipes: [
          {
            id: "hn_top",
            name: "Save HN Top Stories (__CONNECTION__)",
            description: "Polls __CONNECTION__",
            category: "News",
            trigger: { kind: "connection_event", connection: "__CONNECTION__", pollInterval: 30 },
            steps: [{ kind: "notify", message: "From __CONNECTION__" }],
          },
        ],
      },
    });
    expect(recipes).toHaveLength(1);
    expect(recipes[0].name).toBe("Save HN Top Stories (hn-feed)");
    expect(recipes[0].draft.trigger.connection).toBe("hn-feed");
    expect(recipes[0].draft.steps[0].message).toBe("From hn-feed");
  });
});
