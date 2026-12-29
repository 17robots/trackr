import { afterEach, describe, expect, it } from "bun:test";
import {
  getTemplatesFolderRevision,
  isTemplateDescendantId,
  isTemplateNode,
  isTemplatesFolderNode,
  resolveCollectionNodes,
  setActiveTemplatesFolder,
  setTemplatesFolderTracker,
  templateGroupPathOf,
  type PageBlock,
  type TrackrNode,
} from "../src/api";
import { owningCollectionsForNode } from "../src/app/nodeInheritance";
import { pageRowCount } from "../src/pageView";

function makeNode(overrides: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "",
    updated_at: "2026-12-29T00:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

function makeCollectionBlock(id: number, containerId: number, configDcf = "title: Items"): PageBlock {
  return {
    id,
    workspace_id: 1,
    container_id: containerId,
    kind: "collection",
    config_dcf: configDcf,
  };
}

afterEach(() => {
  setTemplatesFolderTracker(null);
  setActiveTemplatesFolder(null, []);
});

describe("Templates folder reactivity & collection behavior", () => {
  it("bumps revision on optimistic ID reconciliation and moves, stays stable on unrelated edits", () => {
    const tplFolder = makeNode({ id: 10, title: "Templates" });
    const normalPage = makeNode({ id: 20, title: "Home" });
    const optimisticTpl = makeNode({ id: -1, title: "Something", parent_id: 10 });

    const r1 = setActiveTemplatesFolder(10, [tplFolder, normalPage, optimisticTpl]);
    expect(isTemplatesFolderNode(tplFolder)).toBe(true);
    expect(isTemplateNode(optimisticTpl)).toBe(true);
    expect(isTemplateNode(normalPage)).toBe(false);

    // Unrelated page edit keeps the exact same revision (prevents banner flicker).
    const r2 = setActiveTemplatesFolder(10, [
      tplFolder,
      makeNode({ id: 20, title: "Home (edited)", body_md: "hello" }),
      optimisticTpl,
    ]);
    expect(r2).toBe(r1);

    // Optimistic ID reconciliation (-1 -> 500) keeps array length identical but MUST bump revision.
    const savedTpl = makeNode({ id: 500, title: "Something", parent_id: 10 });
    const r3 = setActiveTemplatesFolder(10, [tplFolder, normalPage, savedTpl]);
    expect(r3).toBeGreaterThan(r2);
    expect(isTemplateNode(savedTpl)).toBe(true);
    expect(isTemplateDescendantId(-1)).toBe(false);
    expect(isTemplateDescendantId(500)).toBe(true);

    // Moving a template out of Templates keeps array length identical and immediately clears template status.
    const movedOut = makeNode({ id: 500, title: "Something", parent_id: null });
    const r4 = setActiveTemplatesFolder(10, [tplFolder, normalPage, movedOut]);
    expect(r4).toBeGreaterThan(r3);
    expect(isTemplateNode(movedOut)).toBe(false);
    expect(getTemplatesFolderRevision()).toBe(r4);
  });

  it("invokes registered reactive tracker on template predicates", () => {
    const tplFolder = makeNode({ id: 10, title: "Templates" });
    const workDir = makeNode({ id: 11, title: "Work", parent_id: 10 });
    const noteTpl = makeNode({ id: 12, title: "Meeting", parent_id: 11 });
    setActiveTemplatesFolder(10, [tplFolder, workDir, noteTpl]);

    let reads = 0;
    setTemplatesFolderTracker(() => {
      reads += 1;
    });

    expect(isTemplatesFolderNode(tplFolder)).toBe(true);
    expect(isTemplateNode(noteTpl)).toBe(true);
    expect(isTemplateDescendantId(12)).toBe(true);
    expect(templateGroupPathOf(12)).toBe("Work");
    expect(reads).toBe(4);
  });

  it("resolves rows inside Collection templates and Templates folder while keeping live collections clean", () => {
    const tplFolder = makeNode({ id: 10, title: "Templates", view_mode: "collection" });
    const colTpl = makeNode({ id: 11, title: "Project Tracker", parent_id: 10, view_mode: "collection" });
    const sampleRow = makeNode({ id: 12, title: "Sample Milestone", parent_id: 11 });
    const textTpl = makeNode({ id: 13, title: "Meeting Note", parent_id: 10 });
    const liveHub = makeNode({ id: 20, title: "Live Projects", view_mode: "collection" });
    const liveRow = makeNode({ id: 21, title: "Launch Q1", parent_id: 20 });

    const allNodes = [tplFolder, colTpl, sampleRow, textTpl, liveHub, liveRow];
    setActiveTemplatesFolder(10, allNodes);

    const tplFolderBlock = makeCollectionBlock(100, 10, "title: Templates");
    const colTplBlock = makeCollectionBlock(101, 11, "title: Milestones");
    const liveBlock = makeCollectionBlock(102, 20, "title: Projects");
    const globalLiveBlock = makeCollectionBlock(103, 20, "title: All Pages\nscope: global");
    const allBlocks = [tplFolderBlock, colTplBlock, liveBlock, globalLiveBlock];

    // Collection template inside Templates shows its own sample rows.
    const colTplRows = resolveCollectionNodes(colTplBlock, allNodes, allBlocks);
    expect(colTplRows.map((n) => n.id)).toEqual([12]);
    expect(pageRowCount(colTpl, allNodes)).toBe(1);

    // Templates folder switched to Collection view still lists its non-collection template pages.
    const tplFolderRows = resolveCollectionNodes(tplFolderBlock, allNodes, allBlocks);
    expect(tplFolderRows.map((n) => n.id)).toEqual([13]);
    expect(pageRowCount(tplFolder, allNodes)).toBe(1);

    // Regular live collections (local and global) NEVER leak templates.
    const liveRows = resolveCollectionNodes(liveBlock, allNodes, allBlocks);
    expect(liveRows.map((n) => n.id)).toEqual([21]);
    const globalRows = resolveCollectionNodes(globalLiveBlock, allNodes, allBlocks);
    expect(globalRows.some((n) => isTemplateNode(n))).toBe(false);

    // Templates folder as a collection does not impose collection ownership onto independent templates inside it.
    expect(owningCollectionsForNode(textTpl, allBlocks)).toEqual([]);
    // Sample rows inside a Collection template DO inherit that Collection template's ownership.
    expect(owningCollectionsForNode(sampleRow, allBlocks).map((b) => b.id)).toEqual([101]);
  });
});
