import { describe, expect, test } from "bun:test";
import {
  encodeFlatDcf,
  parseCollectionFields,
  parseFlatDcf,
  type PageBlock,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../src/api";
import {
  buildLinkedDatabaseBlockConfig,
  createCollectionFieldActions,
} from "../src/app/collectionFields";
import { createNodeEditActions } from "../src/app/nodeEdits";
import type { HistoryEntry } from "../src/app/modalState";
import { createBodySaveQueue } from "../src/app/bodySaveQueue";
import {
  applyTranscludedBodyEdit,
  applyTranscludedBodyEditPreservingEmbeds,
  resolveRichTransclusionData,
} from "../src/editor/transclusion";
import {
  formatToggleDetailsBlock,
  parseToggleHeadingSummary,
} from "../src/editor/richBlocks";
import {
  BASE_SLASH_COMMANDS,
  consumePendingAddBlockLinkedMode,
  markPendingAddBlockLinkedMode,
} from "../src/editor/slashCommands";
import {
  DEFAULT_CSV_IMPORT_MAX_ROWS,
  inferCsvColumnType,
  parseCsvForCollection,
} from "../src/vaultTransfer";

function makeNode(overrides: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "text",
    updated_at: "2026-12-26T00:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

function makeBlock(overrides: Partial<PageBlock> & { id: number; container_id: number }): PageBlock {
  return {
    workspace_id: 1,
    kind: "collection",
    config_dcf: "",
    ...overrides,
  };
}

describe("Track 1A — Synced Blocks data-loss prevention", () => {
  test("resolveRichTransclusionData flags body_omitted nodes instead of treating them as empty editable notes", () => {
    const omitted = makeNode({
      id: 42,
      title: "Large Note",
      body_md: "",
      body_omitted: true,
    });
    const res = resolveRichTransclusionData("Large Note", "Large Note", [omitted]);
    expect(res.exists).toBe(true);
    expect(res.bodyOmitted).toBe(true);
    expect(res.sourceNode?.body_omitted).toBe(true);
    expect(res.rawBody).toBe("");
  });

  test("applyTranscludedBodyEditPreservingEmbeds preserves HTML block comments and trackr-embed/row markers at relative positions", () => {
    const original = [
      "<!-- block:top-banner -->",
      "Intro paragraph",
      "",
      ":::trackr-embed 101:::",
      "",
      "Middle notes",
      "",
      ":::trackr-row 6:201 6:202:::",
      "",
      "Closing line",
      "<!-- block:footer-cta -->",
    ].join("\n");

    const editedProse = ["Updated intro", "Updated middle", "Updated closing"].join("\n");
    const merged = applyTranscludedBodyEditPreservingEmbeds(original, editedProse);

    expect(merged).toContain("<!-- block:top-banner -->");
    expect(merged).toContain(":::trackr-embed 101:::");
    expect(merged).toContain(":::trackr-row 6:201 6:202:::");
    expect(merged).toContain("<!-- block:footer-cta -->");
    expect(merged).toContain("Updated intro");
    expect(merged).toContain("Updated middle");
    expect(merged).toContain("Updated closing");
    // Top marker stays before intro, footer marker stays after closing.
    expect(merged.indexOf("<!-- block:top-banner -->")).toBeLessThan(merged.indexOf("Updated intro"));
    expect(merged.indexOf("<!-- block:footer-cta -->")).toBeGreaterThan(merged.indexOf("Updated closing"));

    // Calling again (or when marker is already in edited text) does not duplicate markers.
    const secondPass = applyTranscludedBodyEdit(merged, merged);
    expect(secondPass.match(/:::trackr-embed 101:::/g)?.length).toBe(1);
    expect(secondPass.match(/<!-- block:top-banner -->/g)?.length).toBe(1);
  });

  test("applyTranscludedBodyEdit still patches ^blockId slices cleanly without disturbing embeds", () => {
    const original = "Alpha line ^blk1\n\n:::trackr-embed 55:::\n\nBeta line";
    const next = applyTranscludedBodyEdit(original, "Updated alpha", "blk1");
    expect(next).toBe("Updated alpha ^blk1\n\n:::trackr-embed 55:::\n\nBeta line");
  });
});

describe("Track 1A — Two-Way Relations integrity & Undo/Redo rollback", () => {
  test("upsertCollectionField preserves twoWay metadata, rename updates reciprocal pointer, delete cleans reciprocal", async () => {
    const ws: Workspace = { id: 1, slug: "test", name: "Test", settings_dcf: "", created_at: "" };
    const tasksPage = makeNode({ id: 10, title: "Tasks", view_mode: "collection" });
    const projectsPage = makeNode({ id: 20, title: "Projects", view_mode: "collection" });
    let blocks: PageBlock[] = [
      makeBlock({
        id: 100,
        container_id: 10,
        config_dcf: encodeFlatDcf({
          title: "Tasks",
          fields_json: JSON.stringify([
            {
              name: "Project",
              type: "relation",
              relationTarget: "any",
              twoWay: true,
              reverseField: "Tasks",
              reverseBlockId: 200,
            },
          ]),
        }),
      }),
      makeBlock({
        id: 200,
        container_id: 20,
        config_dcf: encodeFlatDcf({
          title: "Projects",
          fields_json: JSON.stringify([
            {
              name: "Tasks",
              type: "relation",
              relationTarget: "any",
              twoWay: true,
              reverseField: "Project",
              reverseBlockId: 100,
            },
          ]),
        }),
      }),
    ];
    let nodes: TrackrNode[] = [tasksPage, projectsPage];

    const fakeClient = {
      updateNode: async (_wsId: number, id: number) => nodes.find((n) => n.id === id)!,
    } as unknown as TrackrClient;

    const actions = createCollectionFieldActions({
      allBlocks: () => blocks,
      commitBlock: async (updated) => {
        blocks = blocks.map((b) => (b.id === updated.id ? updated : b));
      },
      workspace: () => ws,
      nodes: () => nodes,
      setNodes: (upd) => {
        nodes = typeof upd === "function" ? upd(nodes) : upd;
      },
      client: () => fakeClient,
      showToast: () => {},
    });

    // 1. Upserting relation field without specifying twoWay/reverseField/reverseBlockId preserves them!
    await actions.upsertCollectionField(
      blocks[0],
      { name: "Project", type: "relation", relationTarget: "project" },
      "Project",
    );
    const afterPreserve = parseCollectionFields(parseFlatDcf(blocks[0].config_dcf))[0];
    expect(afterPreserve.twoWay).toBe(true);
    expect(afterPreserve.reverseField).toBe("Tasks");
    expect(afterPreserve.reverseBlockId).toBe(200);
    expect(afterPreserve.relationTarget).toBe("project");

    // 2. Renaming the field updates the reciprocal field's reverseField pointer on target block 200!
    await actions.renameExtraFieldOnBlock(blocks[0], "Project", "Parent Project");
    const targetAfterRename = parseCollectionFields(parseFlatDcf(blocks[1].config_dcf))[0];
    expect(targetAfterRename.reverseField).toBe("Parent Project");
    expect(targetAfterRename.reverseBlockId).toBe(100);
    expect(targetAfterRename.twoWay).toBe(true);

    // 3. Deleting the two-way relation field cleans up the reciprocal spec on block 200!
    await actions.deleteExtraFieldOnBlock(blocks[0], "Parent Project");
    const targetAfterDelete = parseCollectionFields(parseFlatDcf(blocks[1].config_dcf))[0];
    expect(targetAfterDelete.twoWay).toBe(false);
    expect(targetAfterDelete.reverseField).toBeUndefined();
    expect(targetAfterDelete.reverseBlockId).toBeUndefined();
  });

  test("deleteExtraFieldOnBlock ignores built-in synthetic columns (view, page, collection)", async () => {
    const ws: Workspace = { id: 1, slug: "test", name: "Test", settings_dcf: "", created_at: "" };
    const initialViews = JSON.stringify([
      { id: "v1", name: "Table", type: "table", hiddenCols: ["view"] },
    ]);
    const worldsBlock = makeBlock({
      id: 300,
      container_id: 30,
      config_dcf: encodeFlatDcf({ title: "Worlds", views_json: initialViews }),
    });
    let blocks: PageBlock[] = [worldsBlock];
    let committed = 0;
    const toasts: string[] = [];
    const fakeClient = {
      updateNode: async () => {
        throw new Error("should not update nodes for built-in column deletion");
      },
    } as unknown as TrackrClient;

    const actions = createCollectionFieldActions({
      allBlocks: () => blocks,
      commitBlock: async (updated) => {
        committed += 1;
        blocks = blocks.map((b) => (b.id === updated.id ? updated : b));
      },
      workspace: () => ws,
      nodes: () => [],
      setNodes: () => {},
      client: () => fakeClient,
      showToast: (msg) => toasts.push(msg),
    });

    await actions.deleteExtraFieldOnBlock(worldsBlock, "view");
    await actions.deleteExtraFieldOnBlock(worldsBlock, "page");
    await actions.deleteExtraFieldOnBlock(worldsBlock, "collection");

    expect(committed).toBe(0);
    expect(toasts).toEqual([]);
    expect(parseFlatDcf(blocks[0].config_dcf).views_json).toBe(initialViews);
  });

  test("handleQuickPropsChange scopes two-way rules by collection membership + reverseBlockId and rolls back mirrored targets on Undo/Redo/Error", async () => {
    const ws: Workspace = { id: 1, slug: "test", name: "Test", settings_dcf: "", created_at: "" };
    const tasksCol = makeNode({ id: 10, title: "Tasks", view_mode: "collection" });
    const bugsCol = makeNode({ id: 11, title: "Bugs", view_mode: "collection" });
    const projCol = makeNode({ id: 20, title: "Projects", view_mode: "collection" });
    const task1 = makeNode({ id: 101, parent_id: 10, title: "Task 1", props: {} });
    const proj1 = makeNode({ id: 201, parent_id: 20, title: "Proj 1", props: {} });
    const randomNote = makeNode({ id: 301, parent_id: null, title: "Random", props: {} });

    let nodes: TrackrNode[] = [tasksCol, bugsCol, projCol, task1, proj1, randomNote];
    const blocks: PageBlock[] = [
      makeBlock({
        id: 100,
        container_id: 10,
        config_dcf: encodeFlatDcf({
          title: "Tasks",
          fields_json: JSON.stringify([
            { name: "Project", type: "relation", twoWay: true, reverseField: "Tasks", reverseBlockId: 200 },
          ]),
        }),
      }),
      makeBlock({
        id: 110,
        container_id: 11,
        config_dcf: encodeFlatDcf({
          title: "Bugs",
          fields_json: JSON.stringify([
            { name: "Project", type: "relation", twoWay: true, reverseField: "Bugs", reverseBlockId: 200 },
          ]),
        }),
      }),
      makeBlock({
        id: 200,
        container_id: 20,
        config_dcf: encodeFlatDcf({
          title: "Projects",
          fields_json: JSON.stringify([
            { name: "Tasks", type: "relation", twoWay: true, reverseField: "Project", reverseBlockId: 100 },
          ]),
        }),
      }),
    ];

    const history: HistoryEntry[] = [];
    let shouldFail = false;

    const fakeClient = {
      baseUrl: "http://localhost:8787",
      updateNode: async (_wsId: number, id: number, patch: { props?: Record<string, PropValue | null> }) => {
        if (shouldFail) throw new Error("Validation failed");
        const cur = nodes.find((n) => n.id === id)!;
        const nextProps = { ...cur.props };
        for (const [k, v] of Object.entries(patch.props ?? {})) {
          if (v === null) delete nextProps[k];
          else nextProps[k] = v;
        }
        return { ...cur, props: nextProps };
      },
    } as unknown as TrackrClient;

    const nodeEdits = createNodeEditActions({
      client: () => fakeClient,
      workspace: () => ws,
      models: () => [],
      setModels: () => {},
      setFormsByModelId: () => {},
      commitBlock: async () => {},
      showToast: () => {},
      setGlobalError: () => {},
      allBlocks: () => blocks,
      formsByModel: () => ({}),
      nodes: () => nodes,
      setNodes: (upd) => {
        nodes = typeof upd === "function" ? upd(nodes) : upd;
      },
      handleQuickBodyChange: async () => {},
      nodesById: () => new Map(nodes.map((n) => [n.id, n])),
      setNodeSettingsId: () => {},
      setExpandedBlockId: () => {},
      setExpanded: () => {},
      patchFocusedPaneTab: () => {},
      focusedTab: () => null,
      peekNode: () => null,
      markLocalMutation: () => {},
      pushHistory: (entry) => history.push(entry),
      bodySaves: createBodySaveQueue<TrackrNode>({ onSaved: () => {}, onError: () => {} }),
      saveBody: async () => null,
      setRawNodes: (upd) => {
        nodes = typeof upd === "function" ? upd(nodes) : upd;
      },
      refreshPageBlocks: async () => {},
    });

    // Link task1 -> proj1 AND randomNote
    await nodeEdits.handleQuickPropsChange(task1, { Project: "201,301" });

    const projAfter = nodes.find((n) => n.id === 201)!;
    const randomAfter = nodes.find((n) => n.id === 301)!;
    // Scoped properly: proj1.Tasks updated, proj1.Bugs NOT polluted, randomNote NOT mirrored!
    expect(projAfter.props.Tasks).toBe(101);
    expect(projAfter.props.Bugs).toBeUndefined();
    expect(randomAfter.props.Tasks).toBeUndefined();

    // Undo restores BOTH task1.Project AND mirrored proj1.Tasks!
    expect(history.length).toBe(1);
    await history[0].undo();
    expect(nodes.find((n) => n.id === 101)!.props.Project).toBe("");
    expect(nodes.find((n) => n.id === 201)!.props.Tasks).toBe("");

    // Redo reapplies BOTH task1.Project AND mirrored proj1.Tasks!
    await history[0].redo();
    expect(nodes.find((n) => n.id === 101)!.props.Project).toBe("201,301");
    expect(nodes.find((n) => n.id === 201)!.props.Tasks).toBe(101);

    // Server error rolls back BOTH self AND mirrored target!
    shouldFail = true;
    const currentTask = nodes.find((n) => n.id === 101)!;
    await nodeEdits.handleQuickPropsChange(currentTask, { Project: "" });
    expect(nodes.find((n) => n.id === 101)!.props.Project).toBe("201,301");
    expect(nodes.find((n) => n.id === 201)!.props.Tasks).toBe(101);
  });
});

describe("Track 1A — Linked DB builder, Toggle Headings, Slash Commands, Header Icons, ModelEditor", () => {
  test("buildLinkedDatabaseBlockConfig generates independent views_json for full-page and inline databases", () => {
    const srcViews = JSON.stringify([{ id: "v1", name: "Board", type: "board", filters: [], sortField: "title", sortDir: "asc" }]);
    const fullPageNode = makeNode({ id: 50, title: "Roadmap", view_mode: "collection" });
    const fullPageBlock = makeBlock({
      id: 500,
      container_id: 50,
      config_dcf: encodeFlatDcf({ title: "Roadmap", view: "board", active_view: "v1", views_json: srcViews }),
    });

    const linkedFull = buildLinkedDatabaseBlockConfig(
      { block: fullPageBlock, containerTitle: "Roadmap", title: "Roadmap" },
      fullPageNode,
    );
    expect(linkedFull.kind).toBe("page");
    expect(linkedFull.existingPageId).toBe(50);
    const fullCfg = parseFlatDcf(linkedFull.config_dcf);
    expect(fullCfg.display).toBe("card");
    expect(fullCfg.views_json).toBe(srcViews);
    expect(fullCfg.active_view).toBe("v1");

    const inlineHostNode = makeNode({ id: 60, title: "Project Hub", view_mode: "text" });
    const inlineBlock = makeBlock({
      id: 600,
      container_id: 60,
      config_dcf: encodeFlatDcf({
        title: "Milestones",
        model: "milestone",
        fields_json: JSON.stringify([{ name: "Owner", type: "text" }]),
        views_json: srcViews,
        active_view: "v1",
        view: "board",
      }),
    });
    const linkedInline = buildLinkedDatabaseBlockConfig(
      { block: inlineBlock, containerTitle: "Project Hub", title: "Milestones" },
      inlineHostNode,
    );
    expect(linkedInline.kind).toBe("collection");
    const inlineCfg = parseFlatDcf(linkedInline.config_dcf);
    expect(inlineCfg.source_collections).toBe("600");
    expect(inlineCfg.scope).toBe("none");
    expect(inlineCfg.model).toBe("milestone");
    expect(inlineCfg.views_json).toBe(srcViews);
  });

  test("Toggle Heading slash commands & summary parser work for H1/H2/H3", () => {
    const ids = new Set(BASE_SLASH_COMMANDS.map((c) => c.id));
    expect(ids.has("toggle1")).toBe(true);
    expect(ids.has("toggle2")).toBe(true);
    expect(ids.has("toggle3")).toBe(true);
    expect(ids.has("linked")).toBe(true);

    expect(parseToggleHeadingSummary("# Section One")).toEqual({ level: 1, text: "Section One" });
    expect(parseToggleHeadingSummary("## Sub Section")).toEqual({ level: 2, text: "Sub Section" });
    expect(parseToggleHeadingSummary("### Detail")).toEqual({ level: 3, text: "Detail" });
    expect(parseToggleHeadingSummary("Plain toggle")).toEqual({ level: 0, text: "Plain toggle" });

    const formatted = formatToggleDetailsBlock(true, "## Overview", "Line 1\nLine 2");
    expect(formatted).toBe("<details open>\n<summary>## Overview</summary>\n\nLine 1\nLine 2\n</details>");

    markPendingAddBlockLinkedMode();
    expect(consumePendingAddBlockLinkedMode()).toBe(true);
    expect(consumePendingAddBlockLinkedMode()).toBe(false);
  });
});

describe("Track 1A — CSV Import Polish", () => {
  test("infers typed CollectionFieldSpecs and returns structured summary without silent 500-row cap", () => {
    const csv = [
      "Title,Amount,Done,Due,Website,Contact,Status,Notes",
      "Task A,$120.50,true,2026-01-15,https://example.com/a,a@example.com,Open,First detailed note",
      "Task B,$45.00,false,2026-02-20,https://example.com/b,b@example.com,Done,Second detailed note",
      "Task C,$80,true,2026-03-10,https://example.com/c,c@example.com,Open,Third detailed note",
      ",$50,true,2026-03-11,,,Open,Missing title row",
    ].join("\n");

    const parsed = parseCsvForCollection(csv);
    expect(parsed.rows.length).toBe(3);
    expect(parsed.summary.imported).toBe(3);
    expect(parsed.summary.skipped).toBe(1);
    expect(parsed.summary.truncated).toBe(0);

    const byName = new Map(parsed.inferredFields.map((f) => [f.name, f]));
    expect(byName.get("Amount")?.type).toBe("currency");
    expect(byName.get("Amount")?.currencySymbol).toBe("$");
    expect(byName.get("Done")?.type).toBe("checkbox");
    expect(byName.get("Due")?.type).toBe("date");
    expect(byName.get("Website")?.type).toBe("url");
    expect(byName.get("Contact")?.type).toBe("email");
    expect(byName.get("Status")?.type).toBe("select");
    expect(byName.get("Status")?.choices).toEqual(["Open", "Done"]);
    expect(byName.get("Notes")?.type).toBe("text");

    // Values normalized according to inferred types
    expect(parsed.rows[0].props.Amount).toBe(120.5);
    expect(parsed.rows[0].props.Done).toBe(true);
    expect(parsed.rows[1].props.Done).toBe(false);

    // Leading-zero zip codes stay text, plain integers become number
    expect(inferCsvColumnType("Zip", ["02134", "02138"]).type).toBe("text");
    expect(inferCsvColumnType("Count", ["10", "20", "30"]).type).toBe("number");

    // >500 rows are imported cleanly (default cap is 5000, not 500)
    expect(DEFAULT_CSV_IMPORT_MAX_ROWS).toBeGreaterThanOrEqual(5000);
    const bigLines = ["Title,Qty"];
    for (let i = 1; i <= 650; i += 1) bigLines.push(`Row ${i},${i}`);
    const bigParsed = parseCsvForCollection(bigLines.join("\n"));
    expect(bigParsed.rows.length).toBe(650);
    expect(bigParsed.summary.imported).toBe(650);
    expect(bigParsed.summary.truncated).toBe(0);

    // Explicit maxRows reports truncated count cleanly
    const capped = parseCsvForCollection(bigLines.join("\n"), { maxRows: 100 });
    expect(capped.rows.length).toBe(100);
    expect(capped.summary.imported).toBe(100);
    expect(capped.summary.truncated).toBe(550);
  });
});
