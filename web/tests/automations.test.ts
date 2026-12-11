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

describe("[B] items_match rules read as plain English (automations/model)", () => {
  const names = {
    page: (id: number) => ({ 1: "Home", 2: "Archive" })[id],
    collectionBlock: (id: number) => ({ 10: "Events · Home", 11: "Tasks · Home", 12: "Tasks · Work" })[id],
  };

  test("an event a month old", async () => {
    const { describeRule } = await import("../src/automations/model");
    expect(
      describeRule(
        {
          trigger: { kind: "items_match", collectionBlock: 10, filters: [{ field: "Date", op: "ago_more", value: "1 month" }] },
          steps: [{ kind: "update_item", target: "item", props: { Status: "Archived", Reviewed: "" } }],
        },
        names,
      ),
    ).toBe("When Date is more than 1 month ago (pages in Events · Home): set Status to Archived, clear Reviewed on it.");
  });

  test("Done for a day goes to Trash", async () => {
    const { describeRule } = await import("../src/automations/model");
    expect(
      describeRule(
        {
          trigger: {
            kind: "items_match",
            collectionBlock: 11,
            filters: [
              { field: "Done", op: "is", value: "true" },
              { field: "Done", op: "unchanged_for", value: "1 day" },
            ],
          },
          steps: [{ kind: "trash_item", target: "item" }],
        },
        names,
      ),
    ).toBe("When Done has been Yes for more than 1 day (pages in Tasks · Home): move it to Trash.");
  });

  test("a status cascade to another collection, and Only if", async () => {
    const { describeRule } = await import("../src/automations/model");
    expect(
      describeRule(
        {
          trigger: { kind: "prop_changed", prop: "Status", to: "Done", filters: [{ field: "Priority", op: "is_not", value: "Low" }] },
          steps: [
            {
              kind: "update_item",
              target: "matches",
              match: { collectionBlock: 12, filters: [{ field: "Project", op: "is", value: "{{item.id}}" }] },
              props: { Status: "Done", Due: "today + 7 days" },
            },
            { kind: "move_item", target: "item", toPage: 2 },
          ],
        },
        names,
      ),
    ).toBe(
      "When Status changes to “Done”, only if Priority is not “Low”: set Status to Done, Due to today + 7 days on every page in Tasks · Work where Project is “{{item.id}}”, then move it to Archive.",
    );
  });

  test("the builder refuses rows without a value and steps without a target", async () => {
    const { validate } = await import("../src/automations/editorState");
    const base = { name: "x", description: "", enabled: true, inputs: [] };
    expect(validate({ ...base, trigger: { kind: "items_match", filters: [] }, steps: [{ kind: "trash_item" }] }, [])).toContain("Add at least one filter");
    expect(validate({ ...base, trigger: { kind: "items_match", filters: [{ field: "Date", op: "ago_more", value: "soon" }] }, steps: [{ kind: "trash_item" }] }, [])).toContain("not an amount");
    expect(validate({ ...base, trigger: { kind: "items_match", filters: [{ field: "Status", op: "is", value: "" }] }, steps: [{ kind: "trash_item" }] }, [])).toContain("give “Status” a value");
    expect(validate({ ...base, trigger: { kind: "items_match", filters: [{ field: "Done", op: "is_not_empty", value: "" }] }, steps: [{ kind: "move_item", target: "item" }] }, [])).toContain("choose where to move");
    expect(validate({ ...base, trigger: { kind: "manual" }, steps: [{ kind: "trash_item", target: "item" }] }, [])).toContain("no page starts this run");
    expect(validate({ ...base, trigger: { kind: "manual" }, steps: [{ kind: "trash_item", target: "matches", match: { collectionBlock: 3 } }] }, [])).toBeNull();
  });
});
