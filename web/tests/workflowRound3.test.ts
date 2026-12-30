import { describe, expect, test } from "bun:test";
import { BUILTIN_TEMPLATES, type ModelForm, type PageBlock, type TrackrNode } from "../src/api";
import { buildBuiltinBlocks } from "../src/app/templateCloning";
import type { Automation } from "../src/automations/model";
import { parseTabularPaste } from "../src/collection/collectionHelpers";
import { evaluateMetricWidget } from "../src/dashboard/dashboardEngine";
import {
  buildInitialFormDraft,
  resolveAutomationFormFields,
  resolveCollectionFormFields,
  serializeCollectionFormProps,
} from "../src/dashboard/formBlockHelpers";
import {
  buildInlineTokenSuggestions,
  collectVaultTags,
  detectInlineTokenTrigger,
} from "../src/editor/inlineSuggest";
import {
  applyTemplatePromptsToProps,
  applyTemplatePromptValues,
  extractTemplatePrompts,
} from "../src/editor/templateInsert";
import {
  formatRelativeDateChip,
  parseImageAltWidth,
  tokenizeInline,
} from "../src/markdownHelpers";
import {
  collectVaultPropertyUsage,
  collectVaultTagUsage,
  planVaultPropertyRename,
  planVaultTagRefactor,
  previewVaultReplace,
} from "../src/vaultRefactor";

function makeNode(
  id: number,
  title: string,
  opts?: { body_md?: string; props?: Record<string, string | number | boolean>; models?: string[] },
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md: opts?.body_md ?? "",
    view_mode: "text",
    updated_at: "2026-12-22T10:00:00Z",
    models: opts?.models ?? [],
    props: opts?.props ?? {},
  };
}

describe("Inline token autocomplete (#tag, @date/@page, !priority)", () => {
  const fixedNow = new Date(2026, 11, 22, 10, 0, 0); // Tue Dec 22, 2026
  const vault = [
    makeNode(1, "Alpha Roadmap", { body_md: "Work on #launch and #design", props: { Tags: "launch, q4" } }),
    makeNode(2, "Beta Notes", { body_md: "Review #launch checklist" }),
  ];

  test("ignores bare # at column 0 so headings never trigger tag popup", () => {
    expect(detectInlineTokenTrigger("#", 0, 1)).toBeNull();
    expect(detectInlineTokenTrigger("##", 0, 2)).toBeNull();
    expect(detectInlineTokenTrigger("#launch", 0, 7)?.kind).toBe("tag");
    expect(detectInlineTokenTrigger("Note #", 0, 6)?.kind).toBe("tag");
  });

  test("ignores emails and inline code spans", () => {
    expect(detectInlineTokenTrigger("email user@example", 0, 18)).toBeNull();
    expect(detectInlineTokenTrigger("code `#tag", 0, 10)).toBeNull();
  });

  test("ranks vault tags by frequency and offers creating new tags", () => {
    const tags = collectVaultTags(vault);
    expect(tags[0]).toEqual({ tag: "launch", count: 3 });

    const trig = detectInlineTokenTrigger("- [ ] Ship #la", 0, 14)!;
    expect(trig.kind).toBe("tag");
    const suggs = buildInlineTokenSuggestions(trig, vault, fixedNow);
    expect(suggs[0].insertText).toBe("#launch ");
    expect(suggs.some((s) => s.label === "Create #la")).toBe(true);
  });

  test("resolves relative @+5d date offsets, date presets, and @Page mentions", () => {
    const relTrig = detectInlineTokenTrigger("- [ ] Call @+5d", 0, 15)!;
    const relSuggs = buildInlineTokenSuggestions(relTrig, vault, fixedNow);
    expect(relSuggs[0].insertText).toBe("@2026-12-27 ");

    const pageTrig = detectInlineTokenTrigger("Check with @alph", 0, 16)!;
    const pageSuggs = buildInlineTokenSuggestions(pageTrig, vault, fixedNow);
    expect(pageSuggs.some((s) => s.insertText === "[[Alpha Roadmap]] ")).toBe(true);
  });

  test("detects !priority on task lines without false positives on prose exclamation marks", () => {
    expect(detectInlineTokenTrigger("Great job!", 0, 10)).toBeNull();
    expect(detectInlineTokenTrigger("Wait !", 0, 6)).toBeNull();
    const taskTrig = detectInlineTokenTrigger("- [ ] Deploy !", 0, 14)!;
    expect(taskTrig.kind).toBe("priority");
    const prios = buildInlineTokenSuggestions(taskTrig, vault, fixedNow);
    expect(prios.map((p) => p.label)).toEqual(["!urgent", "!high", "!medium", "!low"]);
  });
});

describe("Vault-wide Find & Replace and Tag Manager", () => {
  const nodes = [
    makeNode(1, "Doc A", {
      body_md: "Intro #q4-plan\n:::trackr-embed 42:::\nFollow up #q4-plan and #q4\n```\n#q4-plan in code\n```",
      props: { Tags: "q4-plan, q4, ops" },
    }),
    makeNode(2, "Doc B", {
      body_md: "Ship q4-plan milestone\nLegacy foo bar foo",
      props: { Tags: "q4-plan" },
    }),
  ];

  test("previewVaultReplace replaces literal & regex matches while skipping embed marker lines", () => {
    const res = previewVaultReplace(nodes, {
      query: "foo",
      replacement: "baz",
      wholeWord: true,
    });
    expect(res.totalMatches).toBe(2);
    expect(res.plans).toHaveLength(1);
    expect(res.plans[0].nextBody).toContain("Legacy baz bar baz");

    const markerSafe = previewVaultReplace(nodes, {
      query: "42",
      replacement: "99",
    });
    expect(markerSafe.totalMatches).toBe(0);
  });

  test("collectVaultTagUsage aggregates inline and property tags while skipping fenced code", () => {
    const usage = collectVaultTagUsage(nodes);
    const q4Plan = usage.find((u) => u.low === "q4-plan")!;
    expect(q4Plan.pageCount).toBe(2);
    expect(q4Plan.inlineCount).toBe(2); // fenced code block skipped
    expect(q4Plan.propCount).toBe(2);
  });

  test("planVaultTagRefactor merges tags cleanly with property deduplication and code-fence safety", () => {
    const edits = planVaultTagRefactor(nodes, "q4-plan", "q4");
    expect(edits).toHaveLength(2);
    const docA = edits.find((e) => e.node.id === 1)!;
    expect(docA.propPatch?.Tags).toBe("q4, ops"); // deduplicated!
    expect(docA.nextBody).toContain("Intro #q4");
    expect(docA.nextBody).toContain("#q4-plan in code"); // code fence preserved!
  });

  test("planVaultTagRefactor removes tags cleanly when replacement is blank", () => {
    const edits = planVaultTagRefactor(nodes, "q4-plan", "");
    const docB = edits.find((e) => e.node.id === 2)!;
    expect(docB.propPatch?.Tags).toBe("");
  });
});

describe("Generalized Summary block target & trend sparklines", () => {
  const clock = { now: Math.floor(new Date("2026-12-22T12:00:00Z").getTime() / 1000), offset: () => 0 };
  const items = [
    makeNode(1, "Mon Log", { props: { _collection: "logs", Date: "2026-12-21", Hours: 5 } }),
    makeNode(2, "Tue Log", { props: { _collection: "logs", Date: "2026-12-22", Hours: 7 } }),
    makeNode(3, "Last Week Log", { props: { _collection: "logs", Date: "2026-12-12", Hours: 8 } }),
  ];

  test("computes target progress percentage and 7d trend sparkline + delta", () => {
    const res = evaluateMetricWidget(
      items,
      {
        collection_tag: "logs",
        metric: "sum",
        field: "Hours",
        suffix: " hrs",
        target: "40",
        trend_field: "Date",
        trend_window: "7d",
      },
      clock,
    );
    expect(res.value).toBe(20);
    expect(res.targetValue).toBe(40);
    expect(res.targetFormatted).toBe("40 hrs");
    expect(res.percent).toBe(50);
    expect(res.trend).not.toBeNull();
    expect(res.trend!.points).toHaveLength(7);
    expect(res.trend!.currentTotal).toBe(12);
    expect(res.trend!.previousTotal).toBe(8);
    expect(res.trend!.delta).toBe(4);
    expect(res.trend!.deltaPct).toBe(50);
  });
});

describe("Generalized Embedded Form block helpers", () => {
  const colBlock: PageBlock = {
    id: 10,
    workspace_id: 1,
    container_id: 5,
    kind: "collection",
    config_dcf: [
      'title = "Expenses"',
      'collection_tag = "col_exp"',
      'model = "Expense"',
      'extra_fields = "Notes"',
    ].join("\n"),
  };

  const formsByModel: Record<string, ModelForm> = {
    Expense: {
      model: "Expense",
      version: 1,
      fields: [
        { name: "Date", widget: "date", dcf_type: "str", format: "date", doc: "", required: false, default: "today", min: "", max: "", choices: [] },
        { name: "Amount", widget: "number", dcf_type: "num", format: "", doc: "", required: true, default: "", min: "", max: "", choices: [] },
        { name: "Category", widget: "select", dcf_type: "str", format: "", doc: "", required: false, default: "Ops", min: "", max: "", choices: ["Ops", "Travel"] },
        { name: "Tax", widget: "text", dcf_type: "str", format: "", doc: "@formula(Amount * 0.1)", required: false, default: "", min: "", max: "", choices: [] },
      ],
    },
  };

  test("resolves collection fields skipping computed formulas and supports subset filtering", () => {
    const all = resolveCollectionFormFields(colBlock, formsByModel);
    expect(all.fields.map((f) => f.key)).toEqual(["Date", "Amount", "Category", "Notes"]);

    const sub = resolveCollectionFormFields(colBlock, formsByModel, "Amount, Category");
    expect(sub.fields.map((f) => f.key)).toEqual(["Amount", "Category"]);
  });

  test("expands today/{{self}} defaults and serializes typed props", () => {
    const { fields, collectionTag } = resolveCollectionFormFields(colBlock, formsByModel);
    const draft = buildInitialFormDraft(fields, "My Hub", new Date(2026, 11, 22));
    expect(draft.Date).toBe("2026-12-22");
    expect(draft.Category).toBe("Ops");

    const props = serializeCollectionFormProps(fields, { ...draft, Amount: "42.5" }, collectionTag);
    expect(props._collection).toBe("col_exp");
    expect(props.Amount).toBe(42.5);
    expect(props.Category).toBe("Ops");
  });

  test("resolves automation inputs for automation-bound forms", () => {
    const auto: Automation = {
      id: 99,
      containerId: 1,
      name: "Log Intake",
      description: "",
      enabled: true,
      trigger: { kind: "manual" },
      inputs: [{ id: "summary", label: "Summary", type: "text", required: true }],
      steps: [],
    };
    const fields = resolveAutomationFormFields(auto);
    expect(fields).toHaveLength(1);
    expect(fields[0].key).toBe("summary");
    expect(fields[0].required).toBe(true);
  });
});

describe("Table TSV spreadsheet batch paste", () => {
  test("maps header-prefixed TSV columns by name", () => {
    const tsv = "Title\tStatus\tHours\nDesign spec\tIn Progress\t4\nShip fix\tDone\t2";
    const rows = parseTabularPaste(tsv, ["Status", "Hours", "Owner"]);
    expect(rows).toEqual([
      { title: "Design spec", props: { Status: "In Progress", Hours: "4" } },
      { title: "Ship fix", props: { Status: "Done", Hours: "2" } },
    ]);
  });

  test("maps headerless TSV rows positionally to title + visible columns", () => {
    const tsv = "Item One\tTodo\t3\nItem Two\tDone\t5";
    const rows = parseTabularPaste(tsv, ["Status", "Hours"]);
    expect(rows).toEqual([
      { title: "Item One", props: { Status: "Todo", Hours: "3" } },
      { title: "Item Two", props: { Status: "Done", Hours: "5" } },
    ]);
  });

  test("returns null for plain non-tabular text", () => {
    expect(parseTabularPaste("One\nTwo", ["Status"])).toBeNull();
  });
});

describe("Interactive template prompts", () => {
  const fixedNow = new Date(2026, 11, 22, 9, 0, 0);

  test("extracts deduplicated prompt/choose/date tokens from body and props", () => {
    const prompts = extractTemplatePrompts(
      {
        body_md: "# {{prompt:Client|Acme}} Kickoff\nPriority: {{choose:Priority|High,Medium,Low}}\nDue: {{date:Due Date|today}}",
        props: { Client: "{{prompt:Client}}", Priority: "{{choose:Priority|High,Medium,Low}}" },
      },
      fixedNow,
    );
    expect(prompts.map((p) => `${p.kind}:${p.label}:${p.defaultValue}`)).toEqual([
      "text:Client:Acme",
      "choose:Priority:High",
      "date:Due Date:2026-12-22",
    ]);
  });

  test("substitutes prompt answers and built-in tokens into body and prop patches", () => {
    const body = applyTemplatePromptValues(
      "# {{title}} for {{prompt:Client}} ({{choose:Tier|Pro,Team}}) on {{date}}",
      { client: "Orbit", tier: "Team" },
      { title: "Kickoff", now: fixedNow },
    );
    expect(body).toBe("# Kickoff for Orbit (Team) on 2026-12-22");

    const props = applyTemplatePromptsToProps(
      { Client: "{{prompt:Client}}", Due: "{{date:Due Date|today}}", Count: 3 },
      { client: "Orbit", "due date": "2026-12-30" },
      { now: fixedNow },
    );
    expect(props).toEqual({ Client: "Orbit", Due: "2026-12-30", Count: 3 });
  });
});

describe("Generalized built-in hub templates (My Day Hub)", () => {
  test("creates sidebar-hidden backing collection and wires tasks, linked view, and inline form", async () => {
    const tpl = BUILTIN_TEMPLATES.find((t) => t.id === "builtin_my_day_hub");
    expect(tpl).toBeDefined();
    expect(tpl?.defaultTitle).toBe("My Day");

    let nextNodeId = 100;
    let nextBlockId = 500;
    const addedBlocks: Array<{ kind: string; cfg: Record<string, string>; id: number }> = [];
    const createdPages: Array<{ title: string; props?: Record<string, unknown> }> = [];

    const fakeClient = {
      createPage: async (_wsId: number, input: { title: string; props?: Record<string, unknown> }) => {
        createdPages.push({ title: input.title, props: input.props });
        const node = makeNode(nextNodeId++, input.title, (input.props as Record<string, string>) ?? {});
        return { node, blocks: [], pages: [] };
      },
      createNode: async (_wsId: number, input: { title: string; props?: Record<string, unknown> }) => {
        createdPages.push({ title: input.title, props: input.props });
        return makeNode(nextNodeId++, input.title, (input.props as Record<string, string>) ?? {});
      },
      addBlock: async (_wsId: number, pageId: number, input: { kind: string; config_dcf: string }) => {
        const block: PageBlock = {
          id: nextBlockId++,
          workspace_id: 1,
          container_id: pageId,
          kind: input.kind,
          config_dcf: input.config_dcf,
        };
        return { block, page: makeNode(pageId, "Backing") };
      },
    };

    const host = makeNode(1, "My Day");
    const result = await buildBuiltinBlocks(
      fakeClient as never,
      1,
      tpl!,
      host,
      async (kind, cfg) => {
        const id = nextBlockId++;
        addedBlocks.push({ kind, cfg, id });
        return { id, workspace_id: 1, container_id: host.id, kind, config_dcf: "" };
      },
    );

    // Backing calendar collection is sidebar-hidden
    const backing = createdPages.find((p) => p.title === "My Day Calendar");
    expect(backing?.props?._sidebar_hidden).toBe("true");
    expect(result.blocks.length).toBe(1);
    const backingColId = String(result.blocks[0].id);

    // Host page gets tasks rollup, linked collection (locked Today view), and inline capture form all wired to backingColId
    expect(addedBlocks.map((b) => b.kind)).toEqual(["tasks", "collection", "form"]);
    expect(addedBlocks[0].cfg.source_collections).toBe(backingColId);
    expect(addedBlocks[0].cfg.filter_field).toBe("Date");
    expect(addedBlocks[0].cfg.filter_op).toBe("is_today");
    expect(addedBlocks[0].cfg.include_self).toBe("true");

    expect(addedBlocks[1].cfg.source_collections).toBe(backingColId);
    expect(addedBlocks[1].cfg.fields_json).toContain("Recurrence");
    expect(addedBlocks[1].cfg.views_json).toContain('"locked":true');

    expect(addedBlocks[2].cfg.collection_block_id).toBe(backingColId);
    expect(addedBlocks[2].cfg.target_kind).toBe("collection");
    expect(addedBlocks[2].cfg.include_fields).toContain("Date");
    expect(addedBlocks[2].cfg.include_body).toBe("true");
  });
});

describe("Image resize syntax, relative @date chips, and All Properties Explorer", () => {
  test("parseImageAltWidth parses caption|width, |width, and plain alt text", () => {
    expect(parseImageAltWidth("Architecture|420")).toEqual({ alt: "Architecture", width: 420 });
    expect(parseImageAltWidth("|300")).toEqual({ alt: "", width: 300 });
    expect(parseImageAltWidth("Diagram|500x300")).toEqual({ alt: "Diagram", width: 500 });
    expect(parseImageAltWidth("Plain caption")).toEqual({ alt: "Plain caption", width: null });
    expect(parseImageAltWidth("Too small|10")).toEqual({ alt: "Too small|10", width: null });
  });

  test("formatRelativeDateChip & tokenizeInline handle @YYYY-MM-DD while ignoring emails", () => {
    const now = new Date(2026, 11, 24); // 2026-12-24
    expect(formatRelativeDateChip("2026-12-24", now)).toEqual({ label: "Today", tone: "today" });
    expect(formatRelativeDateChip("2026-12-25", now)).toEqual({ label: "Tomorrow", tone: "soon" });
    expect(formatRelativeDateChip("2026-12-23", now)).toEqual({ label: "Yesterday", tone: "past" });
    expect(formatRelativeDateChip("2026-12-27", now)).toEqual({ label: "In 3 days", tone: "soon" });
    expect(formatRelativeDateChip("2026-12-21", now)).toEqual({ label: "3 days ago", tone: "past" });

    const toks = tokenizeInline("Due @2026-12-25 contact a@2026-12-25.com");
    expect(toks.filter((t) => t.kind === "date")).toEqual([{ kind: "date", iso: "2026-12-25" }]);
  });

  test("collectVaultPropertyUsage and planVaultPropertyRename aggregate and safely merge keys", () => {
    const nodes = [
      makeNode(1, "Alpha", { props: { status: "Open", _page_locked: "true", icon: "★" } }),
      makeNode(2, "Beta", { props: { status: "Done", Status: "Existing" } }),
      makeNode(3, "Gamma", { props: { Status: "In Progress", priority: "High" } }),
    ];
    const usage = collectVaultPropertyUsage(nodes);
    expect(usage.map((u) => [u.key, u.pageCount])).toEqual([
      ["status", 2],
      ["Status", 2],
      ["priority", 1],
    ]);

    const edits = planVaultPropertyRename(nodes, "status", "Status");
    expect(edits.length).toBe(1);
    expect(edits[0].node.id).toBe(1);
    expect(edits[0].patch).toEqual({ status: "", Status: "Open" });

    // Explicit overwrite mode updates colliding pages as well
    const overwriteEdits = planVaultPropertyRename(nodes, "status", "Status", "overwrite");
    expect(overwriteEdits.length).toBe(2);
    expect(overwriteEdits[1].node.id).toBe(2);
    expect(overwriteEdits[1].patch).toEqual({ status: "", Status: "Done" });
  });
});
