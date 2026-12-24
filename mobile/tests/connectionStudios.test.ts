import { describe, expect, test } from "bun:test";
import {
  extractOutputParamNames,
  fillOutputPreview,
  findInputKind,
  findOutputKind,
  inputKindsForProvider,
  outputKindsForProvider,
  resourceOptionsFor,
  sampleParamsFor,
  syncIntegrationPacksToCatalog,
} from "../src/connectionCatalog";

describe("mobile connection studio catalog & helpers", () => {
  test("filters provider-specific + universal input and output kinds", () => {
    const outlookInputs = inputKindsForProvider("outlook").map((k) => k.id);
    expect(outlookInputs).toEqual(["outlook_mail", "outlook_calendar", "outlook_flagged", "custom_poll"]);

    const githubOutputs = outputKindsForProvider("github").map((k) => k.id);
    expect(githubOutputs).toEqual([
      "github_create_issue",
      "github_update_issue",
      "github_add_comment",
      "custom_http",
    ]);

    expect(findInputKind("nonexistent").id).toBe("custom_poll");
    expect(findOutputKind("nonexistent").id).toBe("custom_http");
  });

  test("extracts unique {{param.*}} names across all string config fields", () => {
    const params = extractOutputParamNames({
      to: "{{param.recipient}}",
      subject: "Update: {{ param.title }}",
      body: "Hi {{param.recipient}}, notes for {{param.title}} ({{param.project_id}})",
      saveAsDraft: false,
    });
    expect(params).toEqual(["recipient", "title", "project_id"]);
  });

  test("generates sample params and renders live preview strings", () => {
    const params = sampleParamsFor(["recipient", "start", "end", "issue_number", "title"]);
    expect(params.recipient).toBe("sam@acme.io");
    expect(params.start).toBe("2026-12-25T14:00:00");
    expect(params.end).toBe("2026-12-25T14:45:00");
    expect(params.issue_number).toBe("42");
    expect(params.title).toBe("Sample title");

    const rendered = fillOutputPreview(
      "From {{account.email}} ({{account.timezone}}) on {{today}}: {{param.title}} -> {{param.recipient}}",
      {
        params,
        account: "alex@company.com",
        timezone: "America/New_York",
        today: "2026-12-24",
      },
    );
    expect(rendered).toBe(
      "From alex@company.com (America/New_York) on 2026-12-24: Sample title -> sam@acme.io",
    );
  });

  test("looks up live resource items by group key", () => {
    const opts = resourceOptionsFor(
      {
        ok: true,
        groups: [
          {
            key: "calendars",
            label: "Calendars",
            items: [{ id: "primary", label: "Work Calendar" }],
          },
        ],
      },
      "calendars",
    );
    expect(opts).toEqual([{ id: "primary", label: "Work Calendar" }]);
    expect(resourceOptionsFor(null, "calendars")).toEqual([]);
  });

  test("dynamically syncs installed Official, Community & Custom packs into provider catalogs", () => {
    syncIntegrationPacksToCatalog([
      {
        id: "linear",
        name: "Linear",
        tier: "official",
        version: "1.0.0",
        author: "17robots",
        description: "Linear issues",
        source_url: "",
        enabled: true,
        installed: true,
        updated_at: "",
        manifest: {
          id: "linear",
          name: "Linear",
          allowed_hosts: ["api.linear.app"],
          inputs: [
            {
              id: "linear_issues",
              label: "Team Issues",
              short_label: "issues",
              fields: [{ key: "teamId", label: "team", icon: "▤", kind: "resource", resourceGroup: "teams" }],
              variables: [{ name: "Key", type: "text", sample: "ENG-42", path: "identifier" }],
            },
          ],
          outputs: [
            {
              id: "linear_create_issue",
              label: "Create Linear Issue",
              short_label: "create issue",
              preview_kind: "issue",
              body_mode: "markdown",
              default_config: { title: "{{param.title}}" },
              fields: [{ key: "title", label: "title", icon: "T", kind: "text" }],
              returns: [{ name: "Key", type: "text", sample: "ENG-43", path: "data.issueCreate.issue.identifier" }],
            },
          ],
        },
      },
    ]);

    expect(inputKindsForProvider("linear").map((k) => k.id)).toEqual(["linear_issues", "custom_poll"]);
    expect(outputKindsForProvider("linear").map((k) => k.id)).toEqual(["linear_create_issue", "custom_http"]);
    expect(findInputKind("linear_issues").variables[0]?.name).toBe("Key");
    expect(findOutputKind("linear_create_issue").returns[0]?.name).toBe("Key");

    syncIntegrationPacksToCatalog([]);
  });
});
