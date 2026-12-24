import { describe, expect, test } from "bun:test";
import {
  extractOutputParamNames,
  findInputKind,
  findOutputKind,
  inputKindsForProvider,
  outputKindsForProvider,
  resourceOptionsFor,
} from "../src/automations/providerCatalog";
import { fromEditorState, toEditorState, validate } from "../src/automations/editorState";
import { describeTrigger, type AutomationDraft } from "../src/automations/model";

describe("Connection Studios provider catalog & editor state", () => {
  test("provider catalogs load tailored event & output kinds plus universal fallback", () => {
    const outlookIn = inputKindsForProvider("outlook").map((k) => k.id);
    expect(outlookIn).toContain("outlook_mail");
    expect(outlookIn).toContain("outlook_calendar");
    expect(outlookIn).toContain("outlook_flagged");
    expect(outlookIn).toContain("custom_poll");

    const outlookOut = outputKindsForProvider("outlook").map((k) => k.id);
    expect(outlookOut).toContain("outlook_send_email");
    expect(outlookOut).toContain("outlook_create_event");
    expect(outlookOut).toContain("outlook_reply_email");
    expect(outlookOut).toContain("custom_http");

    const ghOut = outputKindsForProvider("github").map((k) => k.id);
    expect(ghOut).toContain("github_create_issue");
    expect(ghOut).toContain("github_update_issue");
    expect(ghOut).toContain("github_add_comment");
  });

  test("extractOutputParamNames discovers caller parameters across all string config fields", () => {
    const params = extractOutputParamNames({
      to: "{{param.recipient}}",
      subject: "Update: {{param.project}} ({{today}})",
      body: "Hi,\nStatus: {{param.status}} for {{param.project}}",
      saveAsDraft: false,
    });
    expect(params).toEqual(["recipient", "project", "status"]);
  });

  test("resourceOptionsFor extracts live folders/calendars/repos cleanly", () => {
    const res = {
      ok: true,
      groups: [
        { key: "folders", label: "Mail Folders", items: [{ id: "f1", label: "Inbox" }, { id: "f2", label: "Work" }] },
        { key: "calendars", label: "Calendars", items: [{ id: "c1", label: "Team" }] },
      ],
    };
    expect(resourceOptionsFor(res, "folders")).toHaveLength(2);
    expect(resourceOptionsFor(res, "calendars")[0].label).toBe("Team");
    expect(resourceOptionsFor(res, "missing")).toEqual([]);
  });

  test("saved connection_event inputId and connection_output step round-trip and validate", () => {
    const draft: AutomationDraft = {
      name: "Work Inbox -> Book Event",
      description: "",
      enabled: true,
      trigger: { kind: "connection_event", connection: "Outlook", inputId: 7, pollInterval: 15 },
      inputs: [],
      steps: [
        {
          kind: "connection_output",
          connection: "Outlook",
          outputId: 12,
          params: { title: "{{input.Subject}}", attendee: "{{input.From Email}}" },
        },
      ],
    };
    const roundTripped = fromEditorState(toEditorState(draft));
    expect(roundTripped.trigger.inputId).toBe(7);
    expect(roundTripped.steps[0].kind).toBe("connection_output");
    expect(roundTripped.steps[0].outputId).toBe(12);
    expect(roundTripped.steps[0].params?.title).toBe("{{input.Subject}}");
    expect(validate(roundTripped, [])).toBeNull();
    expect(describeTrigger(roundTripped.trigger, () => undefined)).toContain("input #7");

    // Missing outputId fails validation cleanly
    const broken: AutomationDraft = {
      ...draft,
      steps: [{ kind: "connection_output", params: {} }],
    };
    expect(validate(broken, [])).toContain("saved connection output");
  });

  test("kind lookups expose pre-loaded emitted and return variables", () => {
    expect(findInputKind("outlook_mail").variables.some((v) => v.name === "From Email")).toBe(true);
    expect(findOutputKind("outlook_create_event").returns.some((v) => v.name === "Teams Join URL")).toBe(true);
    expect(findOutputKind("github_create_issue").returns.some((v) => v.name === "Issue #")).toBe(true);
  });
});
