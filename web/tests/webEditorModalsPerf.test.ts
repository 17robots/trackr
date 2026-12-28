import { describe, expect, test } from "bun:test";
import {
  computeBacklinks,
  computeIncomingRelations,
  countBacklinks,
  getUnresolvedWikilinkTargets,
  linkStructuralNodes,
  type ModelForm,
  type PageBlock,
  type TrackrNode,
} from "../src/api";
import {
  analyzeVaultHealth,
  buildWorkspaceGraph,
  extractVaultOpenTasks,
  findUnlinkedMentions,
  getMentionCacheStats,
  MENTION_CACHE_MAX_CHARS,
  MENTION_CACHE_MAX_ENTRIES,
} from "../src/vaultGraph";

function makeNode(
  id: number,
  title: string,
  opts: Partial<TrackrNode> = {},
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md: "",
    models: [],
    props: {},
    view_mode: "text",
    updated_at: "2026-01-01T00:00:00Z",
    ...opts,
  };
}

function makeRelationForm(model: string, fieldName: string, targetModel: string): ModelForm {
  return {
    model,
    version: 1,
    fields: [
      {
        name: fieldName,
        widget: "relation",
        relation_model: targetModel,
        dcf_type: `relation:${targetModel}`,
        format: "",
        doc: "",
        required: false,
        default: "",
        min: "",
        max: "",
        choices: [],
      },
    ],
  };
}

describe("Web Editor, Modals & Vault Graph performance regressions", () => {
  test("countBacklinks matches computeBacklinks().length across wikilinks, aliases, relations, and bodyDiff", () => {
    const forms: Record<string, ModelForm> = {
      Task: makeRelationForm("Task", "project", "Project"),
    };
    const target = makeNode(1, "Alpha Project", {
      models: ["Project"],
      props: { aliases: "Alpha, AP" },
      body_md: "Self link [[Alpha Project]] should not count.",
    });
    const bodyLinker = makeNode(2, "Notes", {
      body_md: "References [[Alpha]] and [[Alpha Project]] twice.",
    });
    const propLinker = makeNode(3, "Index", {
      props: { related: "See [[AP]]" },
    });
    const relTask = makeNode(4, "Ship v1", {
      models: ["Task"],
      props: { project: 1 },
    });
    const base = [target, bodyLinker, propLinker, relTask];

    expect(countBacklinks(target, base, forms)).toBe(computeBacklinks(target, base, forms).length);
    expect(countBacklinks(target, base, forms)).toBe(3);

    // Body-diff edit removes link from bodyLinker and adds link from a new body-diff node
    const unlinked = { ...bodyLinker, body_md: "No more links here." };
    const next = [target, unlinked, propLinker, relTask];
    linkStructuralNodes(next, base);

    expect(countBacklinks(target, next, forms)).toBe(computeBacklinks(target, next, forms).length);
    expect(countBacklinks(target, next, forms)).toBe(2);
  });

  test("getUnresolvedWikilinkTargets reuses cached result on prose-only autosaves and updates when links change", () => {
    const n1 = makeNode(1, "Home", { body_md: "See [[Missing Page]] and [[Home]]." });
    const n2 = makeNode(2, "Other", { body_md: "Also [[Missing Page]] and [[Second Stub]]." });
    const base = [n1, n2];

    const first = getUnresolvedWikilinkTargets(base);
    expect(first.map((e) => [e.title, e.count])).toEqual([
      ["Missing Page", 2],
      ["Second Stub", 1],
    ]);

    // Prose-only edit on n1 (wikilinks unchanged) -> O(1) structural cache reuse
    const n1ProseEdit = { ...n1, body_md: "Updated prose. See [[Missing Page]] and [[Home]]." };
    const proseNext = [n1ProseEdit, n2];
    linkStructuralNodes(proseNext, base);
    const second = getUnresolvedWikilinkTargets(proseNext);
    expect(second).toBe(first);

    // Edit that adds a new phantom link -> reflects updated targets immediately
    const n1LinkEdit = { ...n1, body_md: "See [[Missing Page]] and [[Brand New Stub]]." };
    const linkNext = [n1LinkEdit, n2];
    linkStructuralNodes(linkNext, base);
    const third = getUnresolvedWikilinkTargets(linkNext);
    expect(third).not.toBe(first);
    expect(third.map((e) => [e.title, e.count])).toEqual([
      ["Missing Page", 2],
      ["Brand New Stub", 1],
      ["Second Stub", 1],
    ]);
  });

  test("computeIncomingRelations caches across target body autosaves and refreshes non-target bodyDiff nodes", () => {
    const forms: Record<string, ModelForm> = {
      Task: makeRelationForm("Task", "project", "Project"),
    };
    const project = makeNode(10, "Apollo", { models: ["Project"], body_md: "Initial prose" });
    const taskA = makeNode(11, "Build rocket", { models: ["Task"], props: { project: 10 }, body_md: "v1" });
    const taskB = makeNode(12, "Unlinked task", { models: ["Task"], props: {}, body_md: "v1" });
    const blocks: PageBlock[] = [
      {
        id: 50,
        workspace_id: 1,
        container_id: 10,
        kind: "collection",
        config_dcf: "title: Tasks\nmodels: Task\nfields: project:relation:Project",
      },
    ];
    const base = [project, taskA, taskB];

    const res1 = computeIncomingRelations(project, base, forms, blocks);
    expect(res1.length).toBe(1);
    expect(res1[0].items.map((n) => n.id)).toEqual([11]);
    expect(res1[0].candidates.map((n) => n.id)).toEqual([12]);

    // Editing target's body_md hits cached IncomingRelationGroup[] reference directly
    const projectEdited = { ...project, body_md: "Typing during 600ms autosave..." };
    const afterTargetEdit = [projectEdited, taskA, taskB];
    linkStructuralNodes(afterTargetEdit, base);
    const res2 = computeIncomingRelations(projectEdited, afterTargetEdit, forms, blocks);
    expect(res2).toBe(res1);

    // Editing a linked item's body_md returns the fresh TrackrNode reference
    const taskAEdited = { ...taskA, body_md: "v2 updated" };
    const afterItemEdit = [project, taskAEdited, taskB];
    linkStructuralNodes(afterItemEdit, base);
    const res3 = computeIncomingRelations(project, afterItemEdit, forms, blocks);
    expect(res3[0].items[0]).toBe(taskAEdited);
    expect(res3[0].items[0].body_md).toBe("v2 updated");
  });

  test("extractVaultOpenTasks caches by snapshot and reuses per-node parsed tasks for unchanged notes", () => {
    const n1 = makeNode(1, "Work", {
      body_md: "# Sprint\n- [ ] Write tests @2026-06-01 !high #eng\n- [x] Done item",
    });
    const n2 = makeNode(2, "Home", {
      body_md: "## Errands\n- [ ] Buy milk",
    });
    const base = [n1, n2];

    const first = extractVaultOpenTasks(base);
    expect(first.length).toBe(2);
    expect(extractVaultOpenTasks(base)).toBe(first);

    // Edit only n2; n1's task object should be reused verbatim from per-node WeakMap cache
    const n2Edited = { ...n2, body_md: "## Errands\n- [ ] Buy milk\n- [ ] Walk dog" };
    const next = [n1, n2Edited];
    const second = extractVaultOpenTasks(next);
    expect(second.length).toBe(3);
    expect(second[0]).toBe(first[0]);
    expect(second[2].text).toBe("Walk dog");
  });

  test("analyzeVaultHealth shares the buildWorkspaceGraph WeakMap cache even with templates and trashed nodes", () => {
    const a = makeNode(1, "Alpha", { body_md: "Links to [[Beta]] and [[Ghost]]." });
    const b = makeNode(2, "Beta", { body_md: "Back to [[Alpha]]." });
    const orphan = makeNode(3, "Orphan", { body_md: "All alone." });
    const tpl = makeNode(4, "Meeting Template", { props: { _page_template: "true" }, body_md: "[[Alpha]]" });
    const trashed = makeNode(5, "Old Note", { props: { _trashed: true }, body_md: "[[Orphan]]" });
    const vault = [a, b, orphan, tpl, trashed];

    // Pre-build graph for `vault`
    const graphBefore = buildWorkspaceGraph(vault);
    const health = analyzeVaultHealth(vault);
    // Graph cache entry for `vault` remains the exact shared instance
    expect(buildWorkspaceGraph(vault)).toBe(graphBefore);
    expect(health.totalArticles).toBe(3);
    expect(health.orphans.map((n) => n.id)).toEqual([3]);
    expect(health.unresolvedLinks.map((u) => u.target)).toEqual(["Ghost"]);
  });

  test("nodeMentionCache stays strictly bounded by max entries and max char budget", () => {
    const target = makeNode(1, "Quantum Architecture");
    const manyNodes: TrackrNode[] = [target];
    for (let i = 2; i <= MENTION_CACHE_MAX_ENTRIES + 80; i++) {
      manyNodes.push(
        makeNode(i, `Note ${i}`, {
          body_md: `Paragraph ${i} without matching term.`.repeat(4),
        }),
      );
    }

    const hits = findUnlinkedMentions(target, manyNodes, 10);
    expect(hits).toEqual([]);
    const statsAfterMany = getMentionCacheStats();
    expect(statsAfterMany.entries).toBeLessThanOrEqual(MENTION_CACHE_MAX_ENTRIES);
    expect(statsAfterMany.chars).toBeLessThanOrEqual(MENTION_CACHE_MAX_CHARS);

    // Oversized note exceeding the entire char budget must not exceed the cap
    const giant = makeNode(99999, "Giant Note", {
      body_md: "x".repeat(MENTION_CACHE_MAX_CHARS + 1024),
    });
    findUnlinkedMentions(target, [target, giant], 10);
    const statsAfterGiant = getMentionCacheStats();
    expect(statsAfterGiant.entries).toBeLessThanOrEqual(MENTION_CACHE_MAX_ENTRIES);
    expect(statsAfterGiant.chars).toBeLessThanOrEqual(MENTION_CACHE_MAX_CHARS);
  });
});
