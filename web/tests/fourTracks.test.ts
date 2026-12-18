import { describe, expect, it } from "bun:test";
import {
  buildModelSchemaFromFields,
  buildPresetModelSchema,
  QUICK_MODEL_PRESETS,
  suggestModelName,
} from "../src/app/modelGraduation";
import {
  describeRule,
  describeTrigger,
  importPreset,
  type AutomationDraft,
} from "../src/automations/model";
import { fromEditorState, toEditorState, validate } from "../src/automations/editorState";
import type { FormField } from "../src/api";

describe("Track 2: Grow Into Models graduation helpers", () => {
  it("suggests clean singular Model names from collection titles", () => {
    expect(suggestModelName("Tasks")).toBe("Task");
    expect(suggestModelName("Time Entries")).toBe("Time Entry");
    expect(suggestModelName("Meetings")).toBe("Meeting");
    expect(suggestModelName("Collection")).toBe("Item");
    expect(suggestModelName("Board")).toBe("Item");
    expect(suggestModelName("")).toBe("Item");
  });

  it("compiles local collection fields and untyped extra columns into DCF schema", () => {
    const fields: FormField[] = [
      {
        name: "Status",
        widget: "select",
        dcf_type: "string",
        format: "",
        doc: "@colors(To Do:gray,Done:green)",
        required: false,
        default: "To Do",
        choices: ["To Do", "Done"],
        min: "",
        max: "",
      },
      {
        name: "Due",
        widget: "date",
        dcf_type: "string",
        format: "date",
        doc: "",
        required: false,
        default: "",
        choices: [],
        min: "",
        max: "",
      },
    ];
    const dcf = buildModelSchemaFromFields(fields, ["hours", "page", "_collection"]);
    expect(dcf).toContain("Status");
    expect(dcf).toContain("Due");
    expect(dcf).toContain("hours?: f64");
    expect(dcf).not.toContain("_collection");
    expect(dcf).not.toContain("page?");
  });

  it("compiles quick-start Model presets cleanly", () => {
    expect(QUICK_MODEL_PRESETS.length).toBeGreaterThanOrEqual(4);
    const task = buildPresetModelSchema("task");
    expect(task).not.toBeNull();
    expect(task!.name).toBe("Task");
    expect(task!.schemaDcf).toContain("status");
    expect(task!.schemaDcf).toContain("due");
  });
});

describe("Track 3 & 4: Automations copyItemProps, relation target, connection_event & two-way HTTP", () => {
  it("round-trips copyItemProps and allows blank title when copying from triggering item", () => {
    const draft: AutomationDraft = {
      name: "Submit Entry",
      description: "",
      enabled: true,
      trigger: { kind: "manual", pageContext: true },
      inputs: [],
      steps: [
        {
          kind: "create_item",
          containerId: 2,
          copyItemProps: true,
          props: { Status: "Pending Approval", Source: "{{item.id}}" },
        },
      ],
    };
    const round = fromEditorState(toEditorState(draft));
    expect(round.steps[0].copyItemProps).toBe(true);
    expect(validate(round, [])).toBeNull();
  });

  it("validates and describes relation-field targeting on update_item", () => {
    const missingField: AutomationDraft = {
      name: "Approve Linked",
      description: "",
      enabled: true,
      trigger: { kind: "prop_changed", prop: "Status", to: "Approved" },
      inputs: [],
      steps: [
        {
          kind: "update_item",
          target: "relation",
          relationField: "",
          props: { Status: "Approved" },
        },
      ],
    };
    expect(validate(fromEditorState(toEditorState(missingField)), [])).toContain("relation field");

    const valid: AutomationDraft = {
      ...missingField,
      steps: [
        {
          kind: "update_item",
          target: "relation",
          relationField: "Source",
          props: { Status: "Approved" },
        },
      ],
    };
    const round = fromEditorState(toEditorState(valid));
    expect(validate(round, [])).toBeNull();
    expect(round.steps[0].relationField).toBe("Source");
    const summary = describeRule(round, { page: () => undefined, collectionBlock: () => undefined });
    expect(summary).toContain("the page linked in Source");
  });

  it("supports connection_event triggers, two-way HTTP methods, and Outlook import presets", () => {
    const draft: AutomationDraft = {
      name: "Sync Outlook Calendar",
      description: "",
      enabled: true,
      trigger: {
        kind: "connection_event",
        providerEvent: "outlook_calendar",
        connection: "Outlook",
        pollInterval: 5,
      },
      inputs: [],
      steps: [
        {
          kind: "send_webhook",
          preset: "generic",
          method: "PATCH",
          connection: "Outlook",
          url: "https://graph.microsoft.com/v1.0/me/events/{{input.id}}",
          body: '{"subject": "{{input.subject}}"}',
        },
      ],
    };
    const round = fromEditorState(toEditorState(draft));
    expect(validate(round, [])).toBeNull();
    expect(round.trigger.kind).toBe("connection_event");
    expect(round.trigger.connection).toBe("Outlook");
    expect(round.steps[0].method).toBe("PATCH");
    expect(round.steps[0].connection).toBe("Outlook");
    expect(describeTrigger(round.trigger, () => undefined)).toContain("Outlook calendar changes (Outlook)");

    const customMissingUrl: AutomationDraft = {
      ...draft,
      trigger: { kind: "connection_event", providerEvent: "custom_poll", pollInterval: 5 },
    };
    expect(validate(fromEditorState(toEditorState(customMissingUrl)), [])).toContain("endpoint URL");

    const outlookCal = importPreset("outlook_calendar");
    expect(outlookCal.itemsPath).toBe("value");
    expect(outlookCal.titleField).toBe("subject");
    expect(outlookCal.props?.Date).toBe("start.dateTime");

    const outlookMail = importPreset("outlook_mail");
    expect(outlookMail.props?.From).toBe("from.emailAddress.address");
  });
});
