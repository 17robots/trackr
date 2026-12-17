import { describe, expect, test } from "bun:test";
import {
  canRunAutomation,
  collectionCreateBlockReason,
  collectionEditBlockReason,
  collectionHasCustomPerms,
  encodePagePolicy,
  parseCollectionPerms,
  parsePagePolicy,
  resolveAutomationPerms,
  resolveCollectionPerms,
  resolvePagePolicy,
} from "../src/app/access";
import {
  encodeAutomationConfig,
  parseAutomationBlock,
  templateVars,
  type Automation,
  type AutomationDraft,
} from "../src/automations/model";
import { fromEditorState, toEditorState, validate } from "../src/automations/editorState";
import { extractNodeTime } from "../src/calendarIcal";
import { collectionFieldToFormField, coerceFieldValue, parseCheckboxValue, type SavedBaseView } from "../src/api";
import { cleanQuickAddProps, inferQuickAddProps } from "../src/collection/collectionHelpers";
import { matchesFilters } from "../src/collectionEngine";
import { compileFilterScript, filtersToScript } from "../src/formulas";
import {
  parseRowActionIds,
  resolveRowActionAutomations,
  rowActionNeedsIcon,
  rowActionsForNode,
} from "../src/collection/rowActions";
import type { PageBlock, TrackrNode } from "../src/api";

describe("Automation & collection permissions + calendar datetime extraction", () => {
  test("automation permissions round-trip and evaluate roles/users cleanly", () => {
    const draft: AutomationDraft = {
      name: "Approve Timesheet",
      description: "",
      enabled: true,
      trigger: { kind: "manual", pageContext: true },
      inputs: [],
      steps: [{ kind: "update_item", target: "item", props: { Status: "Approved", Reviewer: "{{user}}" } }],
      permissions: { run: "users", users: ["alice", "bob"] },
    };

    // Page-button manual automation validates cleanly with target: "item"
    expect(validate(draft, [])).toBeNull();
    expect(templateVars(draft, false)).toContain("user");
    expect(templateVars(draft, false)).toContain("item.id");

    const editorCopy = fromEditorState(toEditorState(draft));
    expect(editorCopy.permissions).toEqual({ run: "users", users: ["alice", "bob"] });
    expect(editorCopy.trigger.pageContext).toBe(true);

    const blk: PageBlock = {
      id: 42,
      workspace_id: 1,
      container_id: 10,
      kind: "automation",
      config_dcf: encodeAutomationConfig(draft),
    };
    const parsed = parseAutomationBlock(blk);
    expect(parsed?.permissions).toEqual({ run: "users", users: ["alice", "bob"] });
    expect(parsed?.trigger.pageContext).toBe(true);

    expect(canRunAutomation(parsed!, { role: "editor", username: "Alice", isAdmin: false })).toBe(true);
    expect(canRunAutomation(parsed!, { role: "editor", username: "charlie", isAdmin: false })).toBe(false);
    expect(canRunAutomation({ permissions: { run: "owners" } }, { role: "editor", username: "alice", isAdmin: false })).toBe(false);
    expect(canRunAutomation({ permissions: { run: "owners" } }, { role: "owner", username: "boss", isAdmin: false })).toBe(true);
    expect(canRunAutomation({ permissions: { run: "viewers" } }, { role: "viewer", username: "guest", isAdmin: false })).toBe(true);
  });

  test("collection permissions enforce automations-only, owners-only, and conditional row locks", () => {
    const autoOnly = parseCollectionPerms({ perm_create: "automations", perm_edit: "automations" });
    expect(collectionCreateBlockReason(autoOnly, { role: "owner", isAdmin: true })).toContain("automations");
    expect(collectionEditBlockReason(autoOnly, undefined, { role: "owner", isAdmin: true })).toContain("automations");

    const lockedEntries = parseCollectionPerms({
      perm_create: "editors",
      perm_edit: "editors",
      lock_field: "Status",
      lock_values: "Submitted, Approved",
      lock_scope: "non_owners",
    });
    expect(collectionEditBlockReason(lockedEntries, { props: { Status: "Draft" } }, { role: "editor", isAdmin: false })).toBeNull();
    expect(collectionEditBlockReason(lockedEntries, { props: { Status: "Submitted" } }, { role: "editor", isAdmin: false })).toContain("Locked");
    expect(collectionEditBlockReason(lockedEntries, { props: { Status: "Submitted" } }, { role: "owner", isAdmin: false })).toBeNull();

    const strictLock = parseCollectionPerms({
      lock_field: "Status",
      lock_values: "Approved",
      lock_scope: "all",
    });
    expect(collectionEditBlockReason(strictLock, { props: { Status: "Approved" } }, { role: "owner", isAdmin: true })).toContain("automations only");
  });

  test("extractNodeTime reads start and end times from ISO datetime date ranges", () => {
    const node: TrackrNode = {
      id: 7,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Client Sync",
      body_md: "",
      view_mode: "text",
      updated_at: "2026-12-17T00:00:00Z",
      models: [],
      props: { Session: "2026-12-17T09:00/2026-12-17T11:30" },
    };

    const info = extractNodeTime(node, "Session");
    expect(info.startMin).toBe(540);
    expect(info.endMin).toBe(690);
    expect(info.label).toBe("9:00 AM – 11:30 AM");
  });

  test("row ownership field blocks editing other users' rows while allowing owners", () => {
    const perms = parseCollectionPerms({ owner_field: "Employee" });
    expect(collectionHasCustomPerms(perms)).toBe(true);
    expect(
      collectionEditBlockReason(
        perms,
        { props: { Employee: "alice" } },
        { role: "editor", username: "Alice", isAdmin: false },
      ),
    ).toBeNull();
    expect(
      collectionEditBlockReason(
        perms,
        { props: { Employee: "alice" } },
        { role: "editor", username: "bob", isAdmin: false },
      ),
    ).toContain("Only alice");
    expect(
      collectionEditBlockReason(
        perms,
        { props: { Employee: "alice" } },
        { role: "owner", username: "boss", isAdmin: false },
      ),
    ).toBeNull();
  });

  test("{{user}} dynamic view filters and me() script filters match the signed-in user", () => {
    const mkNode = (id: number, employee: string, status = "Draft"): TrackrNode => ({
      id,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: `Entry ${id}`,
      body_md: "",
      view_mode: "text",
      updated_at: "2026-12-17T00:00:00Z",
      models: [],
      props: { Employee: employee, Status: status },
    });
    const aliceRow = mkNode(1, "alice");
    const bobRow = mkNode(2, "bob");
    const rules = [{ id: "f1", field: "Employee", op: "is" as const, value: "{{user}}" }];

    expect(matchesFilters(aliceRow, rules, [aliceRow, bobRow], undefined, undefined, undefined, undefined, "Alice")).toBe(true);
    expect(matchesFilters(bobRow, rules, [aliceRow, bobRow], undefined, undefined, undefined, undefined, "Alice")).toBe(false);
    // Unsigned-in empty username must not falsely match every row
    expect(matchesFilters(aliceRow, rules, [aliceRow, bobRow], undefined, undefined, undefined, undefined, "")).toBe(false);

    expect(filtersToScript(rules)).toBe("Employee == me()");
    const compiled = compileFilterScript("Employee == me() && Status == 'Draft'");
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      expect(compiled.test(aliceRow, { currentUser: "alice" })).toBe(true);
      expect(compiled.test(bobRow, { currentUser: "alice" })).toBe(false);
    }
  });

  test("inline row actions respect permissions, order, and per-row Only-if filters", () => {
    const approve: Automation = {
      id: 10,
      containerId: 1,
      name: "✓ Approve",
      description: "",
      enabled: true,
      permissions: { run: "owners" },
      trigger: {
        kind: "manual",
        pageContext: true,
        filters: [{ field: "Status", op: "is", value: "Submitted" }],
      },
      inputs: [],
      steps: [],
    };
    const returnAsset: Automation = {
      id: 11,
      containerId: 1,
      name: "Return",
      description: "",
      enabled: true,
      permissions: { run: "editors" },
      trigger: {
        kind: "manual",
        pageContext: true,
        filters: [
          { field: "Status", op: "is", value: "Checked Out" },
          { field: "Holder", op: "is", value: "{{user}}" },
        ],
      },
      inputs: [],
      steps: [],
    };
    const disabled: Automation = { ...returnAsset, id: 12, name: "Disabled", enabled: false };

    const ids = parseRowActionIds({ row_actions: "11, 10, 12" });
    expect(ids).toEqual([11, 10, 12]);

    // Owner sees both enabled actions in configured order; editor sees only editors-allowed action
    const forOwner = resolveRowActionAutomations(ids, [approve, returnAsset, disabled], {
      role: "owner",
      username: "boss",
      isAdmin: false,
    });
    expect(forOwner.map((a) => a.id)).toEqual([11, 10]);

    const forAlice = resolveRowActionAutomations(ids, [approve, returnAsset, disabled], {
      role: "editor",
      username: "alice",
      isAdmin: false,
    });
    expect(forAlice.map((a) => a.id)).toEqual([11]);

    const submittedSheet: TrackrNode = {
      id: 50,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Week 50",
      body_md: "",
      view_mode: "text",
      updated_at: "2026-12-17T00:00:00Z",
      models: [],
      props: { Status: "Submitted" },
    };
    const approvedSheet: TrackrNode = { ...submittedSheet, id: 51, props: { Status: "Approved" } };
    const aliceAsset: TrackrNode = {
      ...submittedSheet,
      id: 52,
      props: { Status: "Checked Out", Holder: "alice" },
    };

    expect(rowActionsForNode(forOwner, submittedSheet, { currentUsername: "boss" }).map((a) => a.id)).toEqual([10]);
    expect(rowActionsForNode(forOwner, approvedSheet, { currentUsername: "boss" })).toEqual([]);
    expect(rowActionsForNode(forAlice, aliceAsset, { currentUsername: "alice" }).map((a) => a.id)).toEqual([11]);
    expect(rowActionsForNode(forAlice, aliceAsset, { currentUsername: "bob" })).toEqual([]);

    expect(rowActionNeedsIcon("✓ Approve")).toBe(false);
    expect(rowActionNeedsIcon("Return")).toBe(true);
  });

  test("page permission policies inherit down the page tree and allow per-block overrides", () => {
    const encoded = encodePagePolicy({
      row: {
        enabled: true,
        create: "editors",
        edit: "editors",
        ownerField: "Employee",
        lockField: "Status",
        lockValues: "Submitted, Approved",
        lockScope: "non_owners",
      },
      automation: {
        enabled: true,
        run: "owners",
        users: [],
      },
    });
    const hrPage: TrackrNode = {
      id: 100,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "HR",
      body_md: "",
      view_mode: "text",
      updated_at: "2026-12-17T00:00:00Z",
      models: [],
      props: { _perm_policy: encoded },
    };
    const childPage: TrackrNode = {
      ...hrPage,
      id: 101,
      parent_id: 100,
      title: "Time Tracking",
      props: {},
    };
    const allNodes = [hrPage, childPage];

    expect(parsePagePolicy(hrPage)?.row.ownerField).toBe("Employee");
    const resolvedChild = resolvePagePolicy(childPage.id, allNodes);
    expect(resolvedChild.isDirect).toBe(false);
    expect(resolvedChild.sourceNode?.id).toBe(hrPage.id);

    // Collection with no custom perms inherits HR's row security
    const inheritedCol = resolveCollectionPerms({}, childPage.id, allNodes);
    expect(inheritedCol.source).toBe("inherited");
    expect(inheritedCol.perms.ownerField).toBe("Employee");
    expect(inheritedCol.perms.lockValues).toEqual(["Submitted", "Approved"]);

    // Collection with custom override overrides parent policy
    const customCol = resolveCollectionPerms(
      { perm_mode: "custom", perm_create: "automations", perm_edit: "automations" },
      childPage.id,
      allNodes,
    );
    expect(customCol.source).toBe("custom");
    expect(customCol.perms.create).toBe("automations");
    expect(customCol.perms.ownerField).toBe("");

    // Automation with no explicit permissions inherits HR's owners-only policy
    const inheritedAuto: Automation = {
      id: 200,
      containerId: childPage.id,
      name: "Approve",
      description: "",
      enabled: true,
      trigger: { kind: "manual", pageContext: true },
      inputs: [],
      steps: [],
    };
    expect(resolveAutomationPerms(inheritedAuto, allNodes).source).toBe("inherited");
    expect(resolveAutomationPerms(inheritedAuto, allNodes).run).toBe("owners");
    expect(canRunAutomation(inheritedAuto, { role: "editor", username: "alice", isAdmin: false }, allNodes)).toBe(false);
    expect(canRunAutomation(inheritedAuto, { role: "owner", username: "boss", isAdmin: false }, allNodes)).toBe(true);

    // Explicit editors override beats parent owners-only policy
    const explicitEditors: Automation = {
      ...inheritedAuto,
      id: 201,
      name: "Submit",
      permissions: { run: "editors" },
    };
    expect(resolveAutomationPerms(explicitEditors, allNodes).source).toBe("custom");
    expect(canRunAutomation(explicitEditors, { role: "editor", username: "alice", isAdmin: false }, allNodes)).toBe(true);

    // Automation editor state defaults to "inherit" when permissions are unset
    const editorInherit = toEditorState({
      name: "Test",
      description: "",
      enabled: true,
      trigger: { kind: "manual" },
      inputs: [],
      steps: [],
    });
    expect(editorInherit.runPerm).toBe("inherit");
    expect(fromEditorState(editorInherit).permissions).toBeUndefined();
  });

  test("checkbox fields not marked default true stay unchecked in Shift+N / quick-add", () => {
    const doneField = collectionFieldToFormField({ name: "Done", type: "checkbox" });
    const checkedByDefault = collectionFieldToFormField({ name: "Active", type: "checkbox", defaultValue: "true" });
    expect(doneField.default).toBe("false");
    expect(checkedByDefault.default).toBe("true");

    const view: SavedBaseView = { id: "v1", name: "Table", type: "table", filters: [], sortField: "", sortDir: "asc" };
    const inferred = inferQuickAddProps({
      fields: [doneField, checkedByDefault],
      fieldByCol: (col) => (col === "Done" ? doneField : col === "Active" ? checkedByDefault : undefined),
      view,
      defaultDateField: "Date",
      today: "2026-12-17",
    });

    // Must never infer string "false" (which Boolean("false") would turn into true)
    expect(inferred.Done).toBeUndefined();
    expect(inferred.Active).toBe(true);

    // Defensive coercion on string "false" / boolean false / string "true"
    expect(parseCheckboxValue("false")).toBe(false);
    expect(parseCheckboxValue("FALSE")).toBe(false);
    expect(parseCheckboxValue(false)).toBe(false);
    expect(parseCheckboxValue("")).toBe(false);
    expect(parseCheckboxValue(undefined)).toBe(false);
    expect(parseCheckboxValue("true")).toBe(true);
    expect(parseCheckboxValue(true)).toBe(true);

    expect(coerceFieldValue(doneField, "false")).toBe(false);
    expect(coerceFieldValue(doneField, false)).toBe(false);
    expect(coerceFieldValue(doneField, "true")).toBe(true);

    const cleaned = cleanQuickAddProps(
      { Done: "false", Active: "true" },
      (col) => (col === "Done" ? doneField : col === "Active" ? checkedByDefault : undefined),
    );
    expect(cleaned.Done).toBe(false);
    expect(cleaned.Active).toBe(true);
  });
});
