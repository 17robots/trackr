import { afterEach, describe, expect, test } from "bun:test";
import {
  createLocalNode,
  deleteLocalModel,
  loadLocalVaultData,
  renameLocalModelField,
  saveLocalModel,
} from "../src/localVaultStore";
import { parseSearchQuery, runVaultSearch } from "../src/SearchModal";
import {
  formatModelDisplayName,
  formatTemplateNodeDisplayName,
  isLegacyTemplateNode,
  isTemplateNode,
  isTemplatesFolderNode,
  isValidModelName,
  listSelectableTemplates,
  setActiveTemplatesFolder,
  splitModelName,
  templateGroupPathOf,
  type TrackrNode,
} from "../src/types";

function makeNode(partial: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "text",
    models: [],
    props: {},
    updated_at: "2026-12-29T12:00:00Z",
    ...partial,
  };
}

describe("Mobile Templates Folder & Global Namespaced Models Parity", () => {
  afterEach(() => {
    setActiveTemplatesFolder(null, []);
  });

  test("Templates folder descendants are recognized as templates with subfolder grouping and empty-folder skipping", () => {
    const templatesFolder = makeNode({ id: 10, title: "Templates", parent_id: null });
    const workGroup = makeNode({ id: 11, title: "Work", parent_id: 10, body_md: "" });
    const personalGroup = makeNode({ id: 12, title: "Personal", parent_id: 10, body_md: "" });
    const workMeeting = makeNode({
      id: 13,
      title: "Meeting Note",
      parent_id: 11,
      body_md: "## Agenda\n- ",
      models: ["work/meeting"],
    });
    const personalMeeting = makeNode({
      id: 14,
      title: "Meeting Note",
      parent_id: 12,
      body_md: "## Notes\n- ",
    });
    const regularPage = makeNode({ id: 20, title: "Home", parent_id: null, body_md: "Hello" });
    const legacyTpl = makeNode({
      id: 21,
      title: "Legacy",
      parent_id: null,
      body_md: "Old",
      props: { _page_template: "true" },
    });

    const all = [
      templatesFolder,
      workGroup,
      personalGroup,
      workMeeting,
      personalMeeting,
      regularPage,
      legacyTpl,
    ];
    setActiveTemplatesFolder(10, all);

    expect(isTemplatesFolderNode(templatesFolder)).toBe(true);
    expect(isTemplateNode(templatesFolder)).toBe(false);
    expect(isTemplateNode(workMeeting)).toBe(true);
    expect(isTemplateNode(personalMeeting)).toBe(true);
    expect(isTemplateNode(regularPage)).toBe(false);
    expect(isLegacyTemplateNode(workMeeting)).toBe(false);
    expect(isLegacyTemplateNode(legacyTpl)).toBe(true);
    expect(isTemplateNode(legacyTpl)).toBe(true);

    expect(templateGroupPathOf(workMeeting.id)).toBe("Work");
    expect(templateGroupPathOf(personalMeeting.id)).toBe("Personal");
    expect(formatTemplateNodeDisplayName(workMeeting)).toBe("Work / Meeting Note");
    expect(formatTemplateNodeDisplayName(personalMeeting)).toBe("Personal / Meeting Note");

    // Empty grouping folders (`Work`, `Personal`) are skipped by selectable template pickers
    const selectable = listSelectableTemplates(all);
    const selectableIds = selectable.map((n) => n.id);
    expect(selectableIds).toContain(13);
    expect(selectableIds).toContain(14);
    expect(selectableIds).toContain(21);
    expect(selectableIds).not.toContain(10);
    expect(selectableIds).not.toContain(11);
    expect(selectableIds).not.toContain(12);

    // Moving a template out of Templates immediately makes it a normal page again
    const movedOut = all.map((n) => (n.id === 13 ? { ...n, parent_id: null } : n));
    setActiveTemplatesFolder(10, movedOut);
    expect(isTemplateNode(movedOut.find((n) => n.id === 13)!)).toBe(false);
  });

  test("Search includes templates on active queries while keeping empty-query recents clean", () => {
    const templatesFolder = makeNode({ id: 10, title: "Templates", parent_id: null });
    const tpl = makeNode({
      id: 11,
      title: "Weekly Standup",
      parent_id: 10,
      body_md: "Standup checklist",
    });
    const page = makeNode({
      id: 12,
      title: "Project Plan",
      parent_id: null,
      body_md: "Standup notes",
    });
    const all = [templatesFolder, tpl, page];
    const byId = new Map(all.map((n) => [n.id, n]));
    setActiveTemplatesFolder(10, all);

    const recent = runVaultSearch({
      nodes: all,
      nodesById: byId,
      remoteResults: [],
      rawQuery: "",
      parsed: parseSearchQuery(""),
      tab: "all",
    });
    expect(recent.results.some((r) => r.node.id === tpl.id)).toBe(false);
    expect(recent.results.some((r) => r.node.id === page.id)).toBe(true);

    const activeSearch = runVaultSearch({
      nodes: all,
      nodesById: byId,
      remoteResults: [],
      rawQuery: "Standup",
      parsed: parseSearchQuery("Standup"),
      tab: "all",
    });
    expect(activeSearch.results.some((r) => r.node.id === tpl.id)).toBe(true);
    expect(activeSearch.results.some((r) => r.node.id === page.id)).toBe(true);
  });

  test("Namespaced model helpers validate, split, and format cleanly", () => {
    expect(isValidModelName("task")).toBe(true);
    expect(isValidModelName("work/task")).toBe(true);
    expect(isValidModelName("personal/health/habit")).toBe(true);
    expect(isValidModelName("")).toBe(false);
    expect(isValidModelName("/task")).toBe(false);
    expect(isValidModelName("work/")).toBe(false);
    expect(isValidModelName("work//task")).toBe(false);
    expect(isValidModelName("../task")).toBe(false);
    expect(isValidModelName(" work/task")).toBe(false);

    expect(splitModelName("task")).toEqual({ namespace: "", shortName: "task" });
    expect(splitModelName("work/task")).toEqual({ namespace: "work", shortName: "task" });
    expect(formatModelDisplayName("task")).toBe("task");
    expect(formatModelDisplayName("work/task")).toBe("work / task");
  });

  test("Local vault supports global namespaced models, field rename migration, deletion, and template instantiation", async () => {
    const boot = await loadLocalVaultData();
    const wsId = boot.workspace_id;

    const workTask = await saveLocalModel(wsId, {
      name: "work/task",
      schema_dcf: "status: string\npriority: string",
      scope_node_id: 999, // ignored: always stored workspace-global
    });
    expect(workTask.name).toBe("work/task");
    expect(workTask.scope_node_id).toBeNull();

    const personalTask = await saveLocalModel(wsId, {
      name: "personal/task",
      schema_dcf: "done: bool",
    });
    expect(personalTask.name).toBe("personal/task");
    expect(personalTask.scope_node_id).toBeNull();

    await expect(
      saveLocalModel(wsId, { name: "/bad/name", schema_dcf: "a: string" }),
    ).rejects.toThrow();

    // Create a template and instantiate a new page from it
    const tpl = await createLocalNode(wsId, {
      title: "Sprint Ticket",
      body_md: "## Goal\nShip it",
      models: ["work/task"],
      props: { status: "todo", priority: "high", _page_template: "true" },
    });
    const instantiated = await createLocalNode(wsId, {
      title: "Fix Sync",
      template: tpl.node.id,
    });
    expect(instantiated.node.body_md).toBe("## Goal\nShip it");
    expect(instantiated.node.models).toContain("work/task");
    expect(instantiated.node.props.status).toBe("todo");
    expect(instantiated.node.props._page_template).toBeUndefined();

    // Rename a field on work/task and verify existing page values migrate cleanly
    const renamed = await renameLocalModelField(wsId, "work/task", "priority", "urgency");
    expect(renamed.migrated).toBeGreaterThanOrEqual(2);
    const afterRename = await loadLocalVaultData(wsId);
    const refreshed = afterRename.nodes.find((n) => n.id === instantiated.node.id);
    expect(refreshed?.props.urgency).toBe("high");
    expect(refreshed?.props.priority).toBeUndefined();

    const del = await deleteLocalModel(wsId, personalTask.id);
    expect(del.deleted).toBe(true);
  });
});
