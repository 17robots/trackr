import { describe, expect, test } from "bun:test";
import { createRoot, createSignal, flush } from "solid-js";
import type { FormField, PageBlock, TrackrNode } from "../src/api";
import { findConflictsForNode } from "../src/conflicts";
import { getBlocksForContainer, owningCollectionsForNode } from "../src/app/nodeInheritance";
import { pageVisibleModelFields } from "../src/pagePropsHelpers";
import { createNavigationActions } from "../src/app/navigation";
import { buildSidebarOrderRank, sortNodesBySidebarOrder } from "../src/app/workspaceHelpers";
import { BASE_SLASH_COMMANDS, rankSlashCommands, type SlashCommandItem } from "../src/editor/slashCommands";
import type { WorkspaceTab } from "../src/workspacePrefs";

function makeNode(id: number, title: string, overrides: Partial<TrackrNode> = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md: "",
    view_mode: "",
    updated_at: "2026-12-29T00:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

function makeBlock(id: number, container_id: number, kind: string, config_dcf: string): PageBlock {
  return {
    id,
    workspace_id: 1,
    container_id,
    kind,
    config_dcf,
  };
}

function makeField(
  name: string,
  widget: FormField["widget"],
  choices: string[] = [],
): FormField {
  return {
    name,
    widget,
    dcf_type: "string",
    format: "",
    doc: "",
    required: false,
    default: "",
    min: "",
    max: "",
    choices,
  };
}

describe("Snappiness & Friction Removal", () => {
  test("findConflictsForNode WeakMap cache handles empty, original->copy, copy->original, and trashed copies", () => {
    const orig = makeNode(1, "Roadmap");
    const other = makeNode(2, "Notes");
    const cleanList = [orig, other];
    expect(findConflictsForNode(orig, cleanList)).toBeNull();
    // Repeated call hits WeakMap cache with zero conflicts.
    expect(findConflictsForNode(other, cleanList)).toBeNull();

    const copy = makeNode(3, "Roadmap (conflicted copy from laptop)");
    const trashedCopy = makeNode(4, "Notes (conflicted copy from phone)", {
      props: { _trashed: true },
    });
    const withConflicts = [orig, other, copy, trashedCopy];

    const fromOrig = findConflictsForNode(orig, withConflicts);
    expect(fromOrig?.role).toBe("original");
    expect(fromOrig?.copy.id).toBe(3);
    expect(fromOrig?.source).toBe("laptop");

    const fromCopy = findConflictsForNode(copy, withConflicts);
    expect(fromCopy?.role).toBe("copy");
    expect(fromCopy?.original?.id).toBe(1);

    // Trashed copies must be ignored.
    expect(findConflictsForNode(other, withConflicts)).toBeNull();
  });

  test("owningCollectionsForNode & getBlocksForContainer WeakMap index match tagged, untagged, and exclude tiles", () => {
    const parent = makeNode(10, "Projects");
    const rowTagged = makeNode(11, "Alpha", { parent_id: 10, props: { _collection: "sprint" } });
    const rowUntagged = makeNode(12, "Beta", { parent_id: 10 });
    const tileChild = makeNode(13, "Subpage", { parent_id: 10 });

    const blocks: PageBlock[] = [
      makeBlock(100, 10, "collection", "title = Sprint\ncollection_tag = sprint"),
      makeBlock(101, 10, "collection", "title = Backlog"),
      makeBlock(102, 10, "page", "node_id = 13"),
    ];

    expect(getBlocksForContainer(blocks, 10).map((b) => b.id)).toEqual([100, 101, 102]);
    expect(getBlocksForContainer(blocks, 999)).toEqual([]);
    expect(owningCollectionsForNode(rowTagged, blocks).map((b) => b.id)).toEqual([100]);
    expect(owningCollectionsForNode(rowUntagged, blocks).map((b) => b.id)).toEqual([101]);
    // Tile children stand on their own and do not inherit untagged collection fields.
    expect(owningCollectionsForNode(tileChild, blocks)).toEqual([]);
    expect(owningCollectionsForNode(parent, blocks)).toEqual([]);
  });

  test("pageVisibleModelFields hides empty fields only when at least one prop is filled and showEmpty is false", () => {
    const fields: FormField[] = [
      makeField("status", "select", ["Todo", "Done"]),
      makeField("owner", "text"),
      makeField("done", "checkbox"),
    ];
    const emptyNode = makeNode(1, "Empty");
    expect(pageVisibleModelFields(emptyNode, fields, [], false).map((f) => f.name)).toEqual([
      "status",
      "owner",
      "done",
    ]);

    const partialNode = makeNode(2, "Partial", { props: { status: "Todo" } });
    expect(pageVisibleModelFields(partialNode, fields, [], false).map((f) => f.name)).toEqual([
      "status",
    ]);
    expect(pageVisibleModelFields(partialNode, fields, [], true).map((f) => f.name)).toEqual([
      "status",
      "owner",
      "done",
    ]);
  });

  test("createNavigationActions keeps independent Back/Forward history for primary and split panes", () => {
    createRoot((dispose) => {
      const p1 = makeNode(1, "Primary 1");
      const p2 = makeNode(2, "Primary 2");
      const s1 = makeNode(10, "Split 1");
      const s2 = makeNode(11, "Split 2");
      const [nodes, setNodes] = createSignal<TrackrNode[]>([p1, p2, s1, s2]);
      const [splitTabId, setSplitTabId] = createSignal<string | null>("tsplit");
      const [activePane, setActivePane] = createSignal<"primary" | "split">("primary");
      let primaryId = 1;
      let splitId = 10;

      const makeTab = (id: string, containerId: number): WorkspaceTab => ({
        id,
        containerId,
        containerTab: "page",
        expandedBlockId: null,
        openNodeId: null,
      });

      const nav = createNavigationActions({
        patchFocusedPaneTab: (patch) => {
          if (patch.containerId !== undefined) {
            if (activePane() === "split") splitId = patch.containerId;
            else primaryId = patch.containerId;
          }
        },
        openInNewTab: () => {},
        openTargetInSplit: () => {},
        setPeekState: () => {},
        patchActiveTab: (patch) => {
          if (patch.containerId !== undefined) primaryId = patch.containerId;
        },
        recordRecent: () => {},
        splitTabId,
        activePane,
        workspace: () => null,
        nodes,
        client: () => ({}) as never,
        setNodes: (u) => {
          if (typeof u === "function") setNodes(u(nodes()));
          else setNodes(u);
        },
        commitBlock: async () => {},
        peekState: () => null,
        peekNode: () => null,
        setPaletteOpen: () => {},
        activeTab: () => makeTab("tmain", primaryId),
        focusedTab: () =>
          makeTab(
            activePane() === "split" ? "tsplit" : "tmain",
            activePane() === "split" ? splitId : primaryId,
          ),
        setPendingHeadingTarget: () => {},
        currentPage: () =>
          nodes().find((n) => n.id === (activePane() === "split" ? splitId : primaryId)) ?? null,
        showToast: () => {},
        setGlobalError: () => {},
        setPeekReturnFocusEl: () => {},
      });

      // Primary pane navigates 1 -> 2
      nav.openNode(p2);
      flush();
      expect(primaryId).toBe(2);
      expect(nav.canGoBack()).toBe(true);

      // Switch to split pane (fresh history, cannot go back yet)
      setActivePane("split");
      flush();
      expect(nav.canGoBack()).toBe(false);

      // Split pane navigates 10 -> 11
      nav.openNode(s2);
      flush();
      expect(splitId).toBe(11);
      expect(nav.canGoBack()).toBe(true);

      // Back in split pane only moves split pane (primary stays on 2)
      nav.navJumpBack();
      flush();
      expect(splitId).toBe(10);
      expect(primaryId).toBe(2);
      expect(nav.canGoForward()).toBe(true);

      // Forward in split pane restores 11
      nav.navJumpForward();
      flush();
      expect(splitId).toBe(11);

      // Switch back to primary pane: Back returns primary from 2 -> 1 while split stays on 11
      setActivePane("primary");
      flush();
      expect(nav.canGoBack()).toBe(true);
      nav.navJumpBack();
      flush();
      expect(primaryId).toBe(1);
      expect(splitId).toBe(11);

      setSplitTabId(null);
      dispose();
    });
  });

  test("rankSlashCommands keeps core writing blocks ahead of broad AI keyword matches", () => {
    const aiStubs: SlashCommandItem[] = [
      {
        id: "ai_continue",
        category: "AI",
        label: "AI: Continue writing",
        hint: "",
        icon: "✦",
        keywords: "ai continue write draft expand autocomplete",
        insert: () => ({ text: "" }),
      },
      {
        id: "ai_summarize",
        category: "AI",
        label: "AI: Summarize note",
        hint: "",
        icon: "✦",
        keywords: "ai summarize summary tldr recap bullets",
        insert: () => ({ text: "" }),
      },
      {
        id: "ai_improve",
        category: "AI",
        label: "AI: Improve writing",
        hint: "",
        icon: "✦",
        keywords: "ai improve rewrite edit polish grammar fix",
        insert: () => ({ text: "" }),
      },
      {
        id: "ai_tasks",
        category: "AI",
        label: "AI: Extract tasks",
        hint: "",
        icon: "✦",
        keywords: "ai tasks action items todos extract checklist",
        insert: () => ({ text: "" }),
      },
    ];
    const imageItem: SlashCommandItem = {
      id: "upload_image",
      category: "Media",
      label: "Image",
      hint: "Upload image",
      icon: "▣",
      keywords: "image photo picture screenshot png jpg upload media",
      insert: () => ({ text: "" }),
    };
    const pool = [...BASE_SLASH_COMMANDS, imageItem, ...aiStubs];

    expect(rankSlashCommands(pool, "todo")[0]?.id).toBe("todo");
    expect(rankSlashCommands(pool, "task")[0]?.id).toBe("todo");
    expect(rankSlashCommands(pool, "check")[0]?.id).toBe("todo");
    expect(rankSlashCommands(pool, "im")[0]?.id).toBe("upload_image");
    expect(["code", "callout"]).toContain(rankSlashCommands(pool, "co")[0]?.id);
    expect(rankSlashCommands(pool, "b")[0]?.id).toBe("bullet");
    expect(rankSlashCommands(pool, "ai")[0]?.category).toBe("AI");
  });

  test("buildSidebarOrderRank matches array ordering in O(1) lookup per compare", () => {
    const list = [makeNode(3, "C"), makeNode(1, "A"), makeNode(4, "D"), makeNode(2, "B")];
    const ord = [2, 4, 1];
    const byArr = sortNodesBySidebarOrder(list, ord).map((n) => n.id);
    const byMap = sortNodesBySidebarOrder(list, buildSidebarOrderRank(ord)).map((n) => n.id);
    expect(byMap).toEqual([2, 4, 1, 3]);
    expect(byMap).toEqual(byArr);
  });

  test("navigation Back/Forward calls replaceNextHashUpdate and skipNavRecord avoids duplicate history", () => {
    createRoot((dispose) => {
      const p1 = makeNode(1, "One");
      const p2 = makeNode(2, "Two");
      const p3 = makeNode(3, "Three");
      const [nodes, setNodes] = createSignal<TrackrNode[]>([p1, p2, p3]);
      let curId = 1;
      let replaceCount = 0;

      const nav = createNavigationActions({
        patchFocusedPaneTab: (patch) => {
          if (patch.containerId !== undefined) curId = patch.containerId;
        },
        openInNewTab: () => {},
        openTargetInSplit: () => {},
        setPeekState: () => {},
        patchActiveTab: (patch) => {
          if (patch.containerId !== undefined) curId = patch.containerId;
        },
        recordRecent: () => {},
        splitTabId: () => null,
        activePane: () => "primary",
        workspace: () => null,
        nodes,
        client: () => ({}) as never,
        setNodes: (u) => {
          if (typeof u === "function") setNodes(u(nodes()));
          else setNodes(u);
        },
        commitBlock: async () => {},
        peekState: () => null,
        peekNode: () => null,
        setPaletteOpen: () => {},
        activeTab: () => ({
          id: "t1",
          containerId: curId,
          containerTab: "page",
          expandedBlockId: null,
          openNodeId: null,
        }),
        setPendingHeadingTarget: () => {},
        currentPage: () => nodes().find((n) => n.id === curId) ?? null,
        showToast: () => {},
        setGlobalError: () => {},
        setPeekReturnFocusEl: () => {},
        replaceNextHashUpdate: () => {
          replaceCount += 1;
        },
      });

      nav.openNode(p2);
      flush();
      expect(replaceCount).toBe(0);
      expect(nav.canGoBack()).toBe(true);

      nav.navJumpBack();
      flush();
      expect(curId).toBe(1);
      expect(replaceCount).toBe(1);

      nav.navJumpForward();
      flush();
      expect(curId).toBe(2);
      expect(replaceCount).toBe(2);

      // Popstate navigation with skipNavRecord should not append to navStacks
      nav.openNode(p3, { skipNavRecord: true });
      flush();
      expect(curId).toBe(3);
      nav.navJumpBack();
      flush();
      expect(curId).toBe(1);

      dispose();
    });
  });
});
