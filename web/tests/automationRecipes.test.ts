import { describe, expect, test } from "bun:test";
import { encodeAutomationConfig, parseAutomationBlock } from "../src/automations/model";
import { fromEditorState, toEditorState, validate } from "../src/automations/editorState";
import { AUTOMATION_RECIPES } from "../src/automations/recipes";
import type { PageBlock } from "../src/api";

describe("1-click automation recipes", () => {
  test("every recipe builds valid v2 drafts that round-trip cleanly", () => {
    expect(AUTOMATION_RECIPES.length).toBeGreaterThanOrEqual(5);
    const ctx = {
      containerId: 42,
      collectionBlockId: 99,
      outlookConnection: "WorkOutlook",
    };
    for (const recipe of AUTOMATION_RECIPES) {
      const drafts = recipe.buildDrafts(ctx);
      expect(drafts.length).toBeGreaterThanOrEqual(1);
      for (const draft of drafts) {
        const roundTrippedDraft = fromEditorState(toEditorState(draft));
        const err = validate(roundTrippedDraft, []);
        expect(err).toBeNull();

        const config_dcf = encodeAutomationConfig(roundTrippedDraft);
        const block = {
          id: 1001,
          workspace_id: 1,
          container_id: 42,
          kind: "automation",
          config_dcf,
        } as PageBlock;
        const parsed = parseAutomationBlock(block);
        expect(parsed).not.toBeNull();
        expect(parsed!.name).toBe(draft.name);
        expect(parsed!.trigger.kind).toBe(draft.trigger.kind);
        expect(parsed!.steps.length).toBe(draft.steps.length);
      }
    }
  });

  test("timesheet approval recipe wires submit + owner-only approve actions", () => {
    const recipe = AUTOMATION_RECIPES.find((r) => r.id === "timesheet-approval")!;
    const drafts = recipe.buildDrafts({});
    expect(drafts).toHaveLength(2);
    expect(drafts[0].trigger.kind).toBe("manual");
    expect(drafts[0].trigger.pageContext).toBe(true);
    expect(drafts[1].permissions?.run).toBe("owners");
    expect(drafts[1].trigger.filters?.[0]).toEqual({ field: "Status", op: "is", value: "Submitted" });
  });

  test("outlook calendar sync recipe uses provided connection name and collection block", () => {
    const recipe = AUTOMATION_RECIPES.find((r) => r.id === "outlook-calendar-sync")!;
    const drafts = recipe.buildDrafts({ collectionBlockId: 77, outlookConnection: "MyM365" });
    expect(drafts).toHaveLength(2);
    expect(drafts[0].trigger.kind).toBe("connection_event");
    expect(drafts[0].trigger.connection).toBe("MyM365");
    expect(drafts[0].trigger.providerEvent).toBe("outlook_calendar");
    expect(drafts[0].steps[0].collectionBlock).toBe(77);
    expect(drafts[1].steps[0].connection).toBe("MyM365");
    expect(drafts[1].steps[1].props?.["Outlook ID"]).toBe("{{steps.1.response.id}}");
  });
});
