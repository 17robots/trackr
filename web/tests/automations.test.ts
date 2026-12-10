import { describe, expect, test } from "bun:test";
import { encodeFlatDcf, type ContainerBlock } from "../src/api";
import {
  encodeAutomationConfig,
  matchPickOptions,
  hasLegacyBlocks,
  misplacedSecretSteps,
  planLegacyMigration,
  renameSecretRefs,
  type AutomationDraft,
} from "../src/automations/model";

// Legacy-block upgrade cases from the 2026-12-08 audit (area B).
describe("[B] automation upgrade (automations/model)", () => {
  const block = (id: number, kind: string, cfg: Record<string, string>, containerId = 7): ContainerBlock =>
    ({ id, container_id: containerId, kind, config_dcf: encodeFlatDcf(cfg), x: 0, y: 0, w: 1, h: 1 }) as ContainerBlock;
  const output = (id: number, p: Record<string, unknown>) => block(id, "report", { report_json: JSON.stringify(p) });
  const integration = (id: number, p: Record<string, unknown>) => block(id, "integration", { integration_json: JSON.stringify(p) });
  const draftOf = (blocks: ContainerBlock[], name: string) => planLegacyMigration(blocks).automations.find((a) => a.draft.name === name)?.draft;

  test("webhook outputs stored as flat DCF are detected (the old regex never matched)", () => {
    const slack = output(1, { name: "Ping", kind: "slack", event: "node.created", url: "https://hooks.slack.com/x" });
    expect(slack.config_dcf).toContain('\\"kind\\":\\"slack\\"');
    expect(hasLegacyBlocks([slack])).toBe(true);
    expect(hasLegacyBlocks([output(2, { name: "Doc", kind: "pdf" })])).toBe(false);
  });

  test("re-planning skips sources already migrated and never deletes unparseable blocks", () => {
    const src = output(5, { name: "Ping", kind: "slack", url: "https://hooks.slack.com/x" });
    const first = planLegacyMigration([src]);
    expect(first.automations).toHaveLength(1);
    expect(first.automations[0].draft.migratedFrom).toBe(5);
    // A reload after the automation was saved but before the source was deleted.
    const saved = { ...block(50, "automation", {}), config_dcf: encodeAutomationConfig(first.automations[0].draft) };
    const again = planLegacyMigration([src, saved]);
    expect(again.automations).toHaveLength(0);
    expect(again.secrets).toHaveLength(0);
    expect(again.deleteBlocks.map((b) => b.id)).toEqual([5]);

    const broken = [block(8, "input", { input_json: "{not json" }), block(9, "integration", { integration_json: "nope" })];
    const plan = planLegacyMigration(broken);
    expect(plan.automations).toHaveLength(0);
    expect(plan.deleteBlocks).toHaveLength(0);
    expect(hasLegacyBlocks(broken)).toBe(false);
  });

  test("the same secret value gets one name", () => {
    const plan = planLegacyMigration([
      output(1, { name: "A", kind: "slack", url: "https://hooks.slack.com/same" }),
      output(2, { name: "B", kind: "discord", url: "https://hooks.slack.com/same" }),
    ]);
    expect(plan.secrets).toEqual([{ name: "a_url", value: "https://hooks.slack.com/same" }]);
    expect(plan.automations.map((a) => a.draft.steps[0].url)).toEqual(["{{secret.a_url}}", "{{secret.a_url}}"]);
    expect(plan.automations[1].secrets).toEqual([{ name: "a_url", value: "https://hooks.slack.com/same" }]);
    const renamed = renameSecretRefs(plan.automations[1].draft, "a_url", "a_url_2");
    expect(renamed.steps[0].url).toBe("{{secret.a_url_2}}");
  });

  test("output auth headers keep the old parsing", () => {
    const hook = (authHeader: string) => ({ name: "H", kind: "webhook", url: "https://example.com/h", authHeader });
    const headerOf = (authHeader: string) => {
      const plan = planLegacyMigration([output(1, hook(authHeader))]);
      return { header: plan.automations[0].draft.steps[0].headers?.[0], secret: plan.secrets[0]?.value as string | undefined };
    };
    expect(headerOf("X-Api-Key: abc")).toEqual({ header: { name: "X-Api-Key", value: "{{secret.h_auth}}" }, secret: "abc" });
    expect(headerOf("abc123")).toEqual({ header: { name: "Authorization", value: "Bearer {{secret.h_auth}}" }, secret: "abc123" });
    expect(headerOf("Bearer xyz")).toEqual({ header: { name: "Authorization", value: "Bearer {{secret.h_auth}}" }, secret: "xyz" });
    expect(headerOf("")).toEqual({ header: undefined, secret: undefined });
  });

  test("integration tokens keep Bearer / token schemes", () => {
    const headerOf = (authToken: string) =>
      draftOf([integration(1, { name: "GH", provider: "github", endpoint: "https://api.github.com/x", authToken })], "GH")?.steps[0].headers?.[0].value;
    expect(headerOf("ghp_1")).toBe("Bearer {{secret.gh_token}}");
    expect(headerOf("token ghp_1")).toBe("token {{secret.gh_token}}");
    expect(headerOf("Bearer ghp_1")).toBe("Bearer {{secret.gh_token}}");
    const plan = planLegacyMigration([integration(1, { name: "GH", provider: "github", endpoint: "https://api.github.com/x", authToken: "token ghp_1" })]);
    expect(plan.secrets).toEqual([{ name: "gh_token", value: "ghp_1" }]);
  });

  test("templated Slack/Discord outputs send the template as the whole body", () => {
    const tpl = '{"text": "New: {{trigger.title}}"}';
    const step = draftOf([output(1, { name: "S", kind: "slack", url: "https://hooks.slack.com/x", payloadTemplate: tpl })], "S")?.steps[0];
    expect(step).toMatchObject({ kind: "send_webhook", preset: "generic", url: "{{secret.s_url}}", body: '{"text": "New: {{item.title}}"}' });
    expect(step?.message).toBeUndefined();
    const plain = draftOf([output(1, { name: "D", kind: "discord", url: "https://discord.com/api/webhooks/x" })], "D")?.steps[0];
    expect(plain).toMatchObject({ preset: "discord", message: "{{item.title}}" });
  });

  test("migrated outputs fire only for direct children, as before", () => {
    const created = draftOf([output(1, { name: "C", kind: "webhook", event: "node.created", url: "https://e.com" })], "C");
    expect(created?.trigger).toMatchObject({ kind: "item_created", containerId: 7, directChildren: true });
    const changed = draftOf([output(1, { name: "P", kind: "webhook", event: "prop.changed", filterField: "status", url: "https://e.com" })], "P");
    expect(changed?.trigger).toMatchObject({ kind: "prop_changed", containerId: 7, directChildren: true, prop: "status" });
  });

  test("v1 step.N maps to the step that created the Nth item; items land in the step's container", () => {
    const v1 = block(3, "automation", {
      automation_json: JSON.stringify({
        name: "Project kit",
        trigger: { kind: "manual" },
        steps: [
          { kind: "notify", message: "starting" },
          { kind: "create_container", title: "Project {{input.name}}" },
          { kind: "update_prop", target: "matching", propKey: "x" },
          { kind: "create_item", title: "Kickoff for {{step.1.title}}" },
          { kind: "create_item", title: "Fixed", containerId: 42 },
          { kind: "notify", message: "{{step.1.id}} {{step.2.title}} {{step.9.title}}" },
        ],
      }),
    });
    const draft = planLegacyMigration([v1]).automations[0].draft as AutomationDraft;
    expect(draft.steps.map((s) => s.kind)).toEqual(["notify", "create_item", "create_item", "create_item", "notify"]);
    expect(draft.steps[1]).toMatchObject({ title: "Project {{input.name}}" });
    expect(draft.steps[1].view).toBeUndefined();
    expect(draft.steps[1].containerStep).toBeUndefined();
    expect(draft.steps[2]).toMatchObject({ title: "Kickoff for {{steps.2.title}}", containerStep: 2 });
    expect(draft.steps[3]).toMatchObject({ containerId: 42 });
    expect(draft.steps[3].containerStep).toBeUndefined();
    expect(draft.steps[4].message).toBe("{{steps.2.id}} {{steps.3.title}} ");
  });

  test("secrets outside a URL or header are flagged", () => {
    expect(
      misplacedSecretSteps([
        { kind: "send_webhook", url: "{{secret.u}}", headers: [{ name: "A", value: "{{secret.t}}" }], body: "{}" },
        { kind: "send_webhook", url: "https://x", body: '{"k": "{{ secret.t }}"}' },
        { kind: "create_item", title: "{{secret.t}}" },
        { kind: "notify", message: "hi" },
      ]),
    ).toEqual([2, 3]);
  });
});

describe("[R] page search", () => {
  test("matchPickOptions needs every word, ranks prefix matches and shorter labels first, and caps the list", () => {
    const opts = ["Weekly notes · Journal", "Notes", "Timesheets · Work", "Old notes archive"].map((label) => ({ value: label, label }));
    expect(matchPickOptions(opts, "notes").map((o) => o.label)).toEqual(["Notes", "Old notes archive", "Weekly notes · Journal"]);
    expect(matchPickOptions(opts, "journal WEEKLY").map((o) => o.label)).toEqual(["Weekly notes · Journal"]);
    expect(matchPickOptions(opts, "missing")).toEqual([]);
    expect(matchPickOptions(opts, "  ", 2).length).toBe(2);
  });
});
