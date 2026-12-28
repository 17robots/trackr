import { describe, expect, test } from "bun:test";
import type { TrackrNode } from "../src/api";
import {
  entryMatchesQuery,
  getSearchIndex,
  parseSearchQuery,
  searchWorkspaceMatches,
} from "../src/searchEngine";

function mkNode(
  partial: Partial<TrackrNode> & { id: number; title: string },
): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    view_mode: "text",
    body_md: "",
    models: [],
    props: {},
    updated_at: "2026-12-26T00:00:00Z",
    ...partial,
  };
}

describe("searchEngine Obsidian operators & snippets", () => {
  const workFolder = mkNode({ id: 10, title: "Work" });
  const year2026 = mkNode({ id: 11, parent_id: 10, title: "2026" });
  const archiveFolder = mkNode({ id: 12, title: "Archive" });

  const apiSpec = mkNode({
    id: 101,
    parent_id: 11,
    title: "API v2 Spec",
    models: ["Project"],
    props: { status: "active", owner: "Alice", tags: "backend, urgent" },
    body_md: [
      "# Endpoints",
      "The API v2 endpoint supports OAuth and API v2 tokens.",
      "- [ ] Ship API v2 auth middleware #backend",
      "- [x] Benchmark JSON parser",
      "```md",
      "- [ ] Ignore task inside fenced code block",
      "```",
    ].join("\n"),
  });

  const sprintNotes = mkNode({
    id: 102,
    parent_id: 11,
    title: "Q1 Sprint Notes",
    models: ["Note"],
    props: { status: "done", path: "Projects/Mobile/Sprint-Q1.md" },
    body_md: [
      "# Release Checklist",
      "- [x] Cut release branch",
      "- [X] Publish changelog #release",
      "No open items left here; exact secret phrase stays private.",
    ].join("\n"),
  });

  const legacyDraft = mkNode({
    id: 103,
    parent_id: 12,
    title: "Legacy Migration Draft",
    models: ["Note"],
    props: { status: "draft", tags: "legacy, backend" },
    body_md: [
      "Old api v1 notes for historical reference.",
      "- [ ] Remove deprecated v1 route",
      "- [ ] Write migration docs for ops",
    ].join("\n"),
  });

  const personalJournal = mkNode({
    id: 104,
    parent_id: null,
    title: "Weekend Reading",
    models: ["Journal"],
    props: { status: "open" },
    body_md: "Read chapters on graph theory and search algorithms #reading.",
  });

  const vault = [
    workFolder,
    year2026,
    archiveFolder,
    apiSpec,
    sprintNotes,
    legacyDraft,
    personalJournal,
  ];

  test("supports /regex/, /regex/i, /regex/g, /regex/m, and escaped slashes", () => {
    // Case-sensitive /regex/
    const csHits = searchWorkspaceMatches(vault, "/API v\\d/");
    expect(csHits.map((h) => h.node.id)).toEqual([101]);

    // Case-insensitive /regex/i matches both "API v2" and "api v1"
    const ciHits = searchWorkspaceMatches(vault, "/api v\\d/i");
    expect(ciHits.map((h) => h.node.id).sort((a, b) => a - b)).toEqual([101, 103]);

    // /regex/g flag works cleanly without sticky lastIndex bugs
    const gHits = searchWorkspaceMatches(vault, "/API v2/g");
    expect(gHits.map((h) => h.node.id)).toEqual([101]);
    // Line 2 has two occurrences of "API v2"
    const line2 = gHits[0].snippets.find((s) => s.lineNumber === 2);
    expect(line2).toBeDefined();
    expect(line2!.ranges.length).toBe(2);
    for (const [s, e] of line2!.ranges) {
      expect(line2!.text.slice(s, e)).toBe("API v2");
    }

    // /regex/m flag matches line anchors
    const mHits = searchWorkspaceMatches(vault, "/^# Release/m");
    expect(mHits.map((h) => h.node.id)).toEqual([102]);

    // Escaped slash inside regex
    const slashNode = mkNode({
      id: 201,
      title: "Routes",
      body_md: "GET /v2/users returns JSON",
    });
    const slashHits = searchWorkspaceMatches([slashNode], "/\\/v2\\/users/");
    expect(slashHits.length).toBe(1);
    expect(slashHits[0].snippets[0].ranges).toEqual([[4, 13]]);
  });

  test("handles invalid regexes gracefully without throwing", () => {
    expect(() => parseSearchQuery("/[unclosed/")).not.toThrow();
    expect(() => searchWorkspaceMatches(vault, "/[unclosed/")).not.toThrow();
    expect(() => searchWorkspaceMatches(vault, "/(bad group/i")).not.toThrow();
    expect(() => searchWorkspaceMatches(vault, "/foo/z")).not.toThrow();
    expect(() => searchWorkspaceMatches(vault, "//")).not.toThrow();

    const parsed = parseSearchQuery("/[unclosed/");
    expect(parsed.regexErrors).toEqual(["/[unclosed/"]);
    expect(searchWorkspaceMatches(vault, "/[unclosed/")).toEqual([]);
    expect(searchWorkspaceMatches(vault, "API /[unclosed/")).toEqual([]);
  });

  test("supports task:, task-todo:, and task-done: (bare and with queries)", () => {
    // Bare task: matches nodes with any markdown checkbox (ignores fenced code blocks)
    const anyTasks = searchWorkspaceMatches(vault, "task:");
    expect(anyTasks.map((h) => h.node.id).sort((a, b) => a - b)).toEqual([101, 102, 103]);

    // Bare task-todo: matches only nodes with open - [ ] tasks
    const todoTasks = searchWorkspaceMatches(vault, "task-todo:");
    expect(todoTasks.map((h) => h.node.id).sort((a, b) => a - b)).toEqual([101, 103]);
    // Verify fenced code block task in apiSpec was skipped
    const apiTodoHit = todoTasks.find((h) => h.node.id === 101)!;
    expect(apiTodoHit.snippets.length).toBe(1);
    expect(apiTodoHit.snippets[0].lineNumber).toBe(3);
    expect(apiTodoHit.snippets[0].text).toContain("Ship API v2 auth middleware");

    // Bare task-done: matches nodes with [x] or [X] tasks
    const doneTasks = searchWorkspaceMatches(vault, "task-done:");
    expect(doneTasks.map((h) => h.node.id).sort((a, b) => a - b)).toEqual([101, 102]);
    const sprintDoneHit = doneTasks.find((h) => h.node.id === 102)!;
    expect(sprintDoneHit.snippets.length).toBe(2); // both [x] and [X]

    // task:query and quoted task-todo:"phrase"
    const taskQuery = searchWorkspaceMatches(vault, 'task-todo:"migration docs"');
    expect(taskQuery.map((h) => h.node.id)).toEqual([103]);
    expect(taskQuery[0].snippets[0].ranges.length).toBe(1);
    const [s, e] = taskQuery[0].snippets[0].ranges[0];
    expect(taskQuery[0].snippets[0].text.slice(s, e).toLowerCase()).toBe("migration docs");

    const doneQuery = searchWorkspaceMatches(vault, "task-done:changelog");
    expect(doneQuery.map((h) => h.node.id)).toEqual([102]);
  });

  test("supports path: against parent_id ancestor chain, props.path, and title", () => {
    const workHits = searchWorkspaceMatches(vault, "path:Work");
    expect(workHits.map((h) => h.node.id).sort((a, b) => a - b)).toEqual([10, 11, 101, 102]);

    const nestedHits = searchWorkspaceMatches(vault, 'path:"Work/2026"');
    expect(nestedHits.map((h) => h.node.id).sort((a, b) => a - b)).toEqual([11, 101, 102]);

    // Spaces around slashes in quoted path also match cleanly
    const spacedPathHits = searchWorkspaceMatches(vault, 'path:"Work / 2026"');
    expect(spacedPathHits.map((h) => h.node.id).sort((a, b) => a - b)).toEqual([11, 101, 102]);

    // Matches node.props.path
    const propPathHits = searchWorkspaceMatches(vault, "path:Projects/Mobile");
    expect(propPathHits.map((h) => h.node.id)).toEqual([102]);
  });

  test("supports -negation for words, phrases, tags, paths, tasks, models, and regexes", () => {
    // -word
    const noLegacy = searchWorkspaceMatches(vault, "#backend -legacy");
    expect(noLegacy.map((h) => h.node.id)).toEqual([101]);

    // -"exact phrase"
    const noSecret = searchWorkspaceMatches(vault, 'path:"Work/2026" -"secret phrase"');
    expect(noSecret.map((h) => h.node.id).sort((a, b) => a - b)).toEqual([11, 101]);

    // -#tag and -tag:bar
    const noReleaseHash = searchWorkspaceMatches(vault, "task-done: -#release");
    expect(noReleaseHash.map((h) => h.node.id)).toEqual([101]);

    const noLegacyTag = searchWorkspaceMatches(vault, "task-todo: -tag:legacy");
    expect(noLegacyTag.map((h) => h.node.id)).toEqual([101]);

    // -path:foo
    const noArchive = searchWorkspaceMatches(vault, "task-todo: -path:Archive");
    expect(noArchive.map((h) => h.node.id)).toEqual([101]);

    // -task: excludes any node containing tasks
    const noTasks = searchWorkspaceMatches(vault, "-task:");
    const noTaskIds = noTasks.map((h) => h.node.id);
    expect(noTaskIds).not.toContain(101);
    expect(noTaskIds).not.toContain(102);
    expect(noTaskIds).not.toContain(103);
    expect(noTaskIds).toContain(104);

    // -task-todo: excludes nodes with open tasks while keeping nodes with only done tasks
    const noTodo = searchWorkspaceMatches(vault, "task: -task-todo:");
    expect(noTodo.map((h) => h.node.id)).toEqual([102]);

    // -/regex/
    const noV1 = searchWorkspaceMatches(vault, "#backend -/v1/i");
    expect(noV1.map((h) => h.node.id)).toEqual([101]);
  });

  test("combines multiple operators cleanly in a single query", () => {
    const hits = searchWorkspaceMatches(
      vault,
      'path:"Work/2026" task-todo: #backend -path:Archive /API v\\d/ -draft',
    );
    expect(hits.map((h) => h.node.id)).toEqual([101]);
    expect(hits[0].breadcrumb).toBe("Work / 2026");
  });

  test("returns structured snippet highlight ranges, clips long lines, and respects maxLinesPerNode", () => {
    const longPrefix = "a".repeat(120);
    const longSuffix = "b".repeat(120);
    const manyLines = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}: alpha and alpha here`).join("\n");
    const doc = mkNode({
      id: 300,
      title: "Alpha Overview",
      body_md: `${longPrefix}ALPHA_TARGET${longSuffix}\n${manyLines}`,
    });

    const longHits = searchWorkspaceMatches([doc], "ALPHA_TARGET");
    expect(longHits.length).toBe(1);
    const snip = longHits[0].snippets[0];
    expect(snip.lineNumber).toBe(1);
    expect(snip.text.startsWith("…")).toBe(true);
    expect(snip.text.endsWith("…")).toBe(true);
    expect(snip.ranges.length).toBe(1);
    expect(snip.text.slice(snip.ranges[0][0], snip.ranges[0][1])).toBe("ALPHA_TARGET");

    // Cap snippets per node while preserving accurate totalMatches
    const multiHits = searchWorkspaceMatches([doc], "alpha", { maxLinesPerNode: 5 });
    expect(multiHits.length).toBe(1);
    expect(multiHits[0].snippets.length).toBe(5);
    expect(multiHits[0].matches.length).toBe(5);
    // 1 in title + 1 in line 1 ("ALPHA_TARGET") + 12*2 = 24 in lines 2..13 => 26 total matches
    expect(multiHits[0].totalMatches).toBe(26);
    const bodySnip = multiHits[0].snippets.find((s) => s.lineNumber === 2)!;
    expect(bodySnip.ranges.length).toBe(2);
    expect(bodySnip.text.slice(bodySnip.ranges[0][0], bodySnip.ranges[0][1])).toBe("alpha");
    expect(bodySnip.text.slice(bodySnip.ranges[1][0], bodySnip.ranges[1][1])).toBe("alpha");
  });

  test("entryMatchesQuery evaluates Graph Color Group queries consistently", () => {
    const idx = getSearchIndex(vault);
    const q1 = parseSearchQuery('path:"Work/2026" #backend');
    const q2 = parseSearchQuery("task-done: -task-todo:");

    const matched1 = idx.entries
      .filter((e) => entryMatchesQuery(e, q1))
      .map((e) => e.node.id);
    const matched2 = idx.entries
      .filter((e) => entryMatchesQuery(e, q2))
      .map((e) => e.node.id);

    expect(matched1).toEqual([101]);
    expect(matched2).toEqual([102]);
  });
});
