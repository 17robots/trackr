import { describe, expect, test } from "bun:test";
import {
  matchPickOptions,
  misplacedSecretSteps,
} from "../src/automations/model";

describe("[B] automation secrets (automations/model)", () => {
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
