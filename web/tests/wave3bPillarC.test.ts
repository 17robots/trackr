import { describe, expect, test } from "bun:test";
import {
  encodeFlatDcf,
  TrackrClient,
  type ConnectionInfo,
  type ConnectionInputDef,
  type IntegrationPackInfo,
  type PageBlock,
  type TrackrNode,
} from "../src/api";
import {
  buildAskVaultHistory,
  parseAskVaultInline,
  parseAskVaultMarkdown,
  resolveSelectedAiConnection,
} from "../src/askVaultHelpers";
import { AUTOMATION_RECIPES } from "../src/automations/recipes";
import { getStarterRecipesForConnection } from "../src/automations/starterRecipes";
import { filterAiConnections } from "../src/automations/aiConnectionFilter";
import { buildForkedPackManifest } from "../src/automations/packFork";
import { encodeAutomationConfig, parseAutomationBlock } from "../src/automations/model";
import { renderReportInput } from "../src/reportRender";
import { encodeReportConfig } from "../src/reports";
import {
  collectReportOmittedBodyIds,
  evalItemsBlockData,
  evaluateStudioSpec,
  hydrateReportNodes,
  mergeHydratedNodeBodies,
  reportSpecNeedsBodies,
} from "../src/reportStudio/evaluate";
import { defaultDocStyle, type ReportDocSpec } from "../src/reportStudio/spec";
import { matchChronicleSearchItems, resolveNodeWithHydratedBody } from "../src/chronicleHydration";
import { extractChronicleExcerpt, prepareChronicleData, layoutChronicleViewport } from "../src/chronicleEngine";

function mkNode(id: number, title: string, extra: Partial<TrackrNode> = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    kind: "page",
    title,
    parent_id: null,
    body_md: "",
    view_mode: "",
    models: [],
    props: {},
    updated_at: "2026-12-26T00:00:00Z",
    ...extra,
  };
}

describe("Wave 3B — Pillar C Web AI, Automations, Integrations, Chronicle & Report Studio", () => {
  describe("Ask Vault history cleanup, connection validation & Markdown+wikilink parsing", () => {
    test("buildAskVaultHistory drops assistant error turns AND their preceding user turn", () => {
      const history = buildAskVaultHistory([
        { role: "user", content: "What is Project Alpha?" },
        { role: "assistant", content: "Project Alpha is our Q4 launch." },
        { role: "user", content: "Who leads it?" },
        { role: "assistant", content: "", error: "HTTP 503 Upstream unavailable" },
      ]);

      expect(history).toEqual([
        { role: "user", content: "What is Project Alpha?" },
        { role: "assistant", content: "Project Alpha is our Q4 launch." },
      ]);
    });

    test("buildAskVaultHistory returns empty when the first turn failed and prevents consecutive user turns", () => {
      const firstFailed = buildAskVaultHistory([
        { role: "user", content: "Hello?" },
        { role: "assistant", content: "", error: "Cancelled" },
      ]);
      expect(firstFailed).toEqual([]);

      const trailingUser = buildAskVaultHistory([
        { role: "user", content: "Q1" },
        { role: "assistant", content: "A1" },
        { role: "user", content: "Orphaned Q2" },
      ]);
      expect(trailingUser).toEqual([
        { role: "user", content: "Q1" },
        { role: "assistant", content: "A1" },
      ]);
    });

    test("resolveSelectedAiConnection validates saved selection against current workspace connections", () => {
      const res = {
        default_connection: "Claude",
        connections: [
          {
            name: "Ollama",
            provider: "ollama",
            protocol: "openai_compat",
            base_url: "http://127.0.0.1:11434/v1",
            default_model: "llama3.2",
            allow_local: true,
            status: "connected",
            account_label: "",
          },
          {
            name: "Claude",
            provider: "anthropic",
            protocol: "anthropic",
            base_url: "https://api.anthropic.com/v1",
            default_model: "claude-sonnet-4-5",
            allow_local: false,
            status: "connected",
            account_label: "",
          },
        ],
      };

      expect(resolveSelectedAiConnection("Ollama", res)).toBe("Ollama");
      expect(resolveSelectedAiConnection("DeletedProvider", res)).toBe("Claude");
      expect(resolveSelectedAiConnection("OtherWsConn", { default_connection: "Missing", connections: res.connections })).toBe("Ollama");
      expect(resolveSelectedAiConnection("Ollama", { default_connection: "", connections: [] })).toBe("");
    });

    test("parseAskVaultMarkdown and parseAskVaultInline handle headings, fences, lists, blockquotes, links & wikilinks", () => {
      const md = [
        "## Summary for [[Roadmap 2026|2026 Roadmap]]",
        "",
        "See **important** *notes* and `inline_code()` plus [Docs](https://example.com/docs) and [bad](javascript:alert(1)).",
        "",
        "> Quoted context from [[Architecture]]",
        "",
        "- [x] Ship [[Ask Vault]]",
        "- Regular bullet with ~~old~~ text",
        "",
        "1. First step",
        "2. Second step",
        "",
        "```ts",
        "const x = '[[not a wikilink]]';",
        "```",
      ].join("\n");

      const blocks = parseAskVaultMarkdown(md);
      expect(blocks.map((b) => b.kind)).toEqual([
        "heading",
        "paragraph",
        "blockquote",
        "ul",
        "ol",
        "code",
      ]);

      const h = blocks[0];
      expect(h.kind === "heading" && h.level).toBe(2);
      const hTokens = parseAskVaultInline(h.kind === "heading" ? h.text : "");
      expect(hTokens).toEqual([
        { kind: "text", value: "Summary for " },
        { kind: "wikilink", target: "Roadmap 2026", label: "2026 Roadmap" },
      ]);

      const pTokens = parseAskVaultInline(blocks[1].kind === "paragraph" ? blocks[1].text : "");
      expect(pTokens.some((t) => t.kind === "bold")).toBe(true);
      expect(pTokens.some((t) => t.kind === "italic")).toBe(true);
      expect(pTokens.some((t) => t.kind === "code" && t.value === "inline_code()")).toBe(true);
      expect(pTokens.some((t) => t.kind === "link" && t.href === "https://example.com/docs")).toBe(true);
      // javascript: links must stay inert plain text
      expect(pTokens.some((t) => t.kind === "link" && t.href.startsWith("javascript:"))).toBe(false);

      const ul = blocks[3];
      expect(ul.kind === "ul" && ul.items[0].checked).toBe(true);

      const code = blocks[5];
      expect(code.kind === "code" && code.lang === "ts" && code.code.includes("[[not a wikilink]]")).toBe(true);
    });
  });

  describe("TrackrClient AI AbortSignal & testConnection", () => {
    test("aiComplete and aiAskVault pass AbortSignal to fetch and strip signal from JSON body", async () => {
      const calls: Array<{ url: string; init?: RequestInit }> = [];
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return new Response(
          JSON.stringify({ ok: true, answer: "hi", text: "hi", model: "m", connection: "c", provider: "ollama", citations: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as typeof fetch;

      try {
        const client = new TrackrClient("http://localhost:8080");
        const ctrl1 = new AbortController();
        await client.aiAskVault(7, { question: "hello", signal: ctrl1.signal });
        expect(calls[0].url).toBe("http://localhost:8080/api/v1/workspaces/7/ai/ask-vault");
        expect(calls[0].init?.signal).toBe(ctrl1.signal);
        expect(JSON.parse(String(calls[0].init?.body))).toEqual({ question: "hello" });

        const ctrl2 = new AbortController();
        await client.aiComplete(7, { prompt: "summarize" }, { signal: ctrl2.signal });
        expect(calls[1].url).toBe("http://localhost:8080/api/v1/workspaces/7/ai/complete");
        expect(calls[1].init?.signal).toBe(ctrl2.signal);
        expect(JSON.parse(String(calls[1].init?.body))).toEqual({ prompt: "summarize" });

        await client.testConnection(7, 42);
        expect(calls[2].url).toBe("http://localhost:8080/api/v1/workspaces/7/connections/42/test");
        expect(calls[2].init?.method).toBe("POST");
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

  describe("Automations recipes, starter connection_event triggers, AI picker & pack forking", () => {
    test("built-in recipes use valid engine template variables (no {{actor}}, {{item.prop.*}}, {{step.1.json.*}})", () => {
      const allDrafts = AUTOMATION_RECIPES.flatMap((r) =>
        r.buildDrafts({ containerId: 10, collectionBlockId: 20, outlookConnection: "Outlook" }),
      );
      const serialized = JSON.stringify(allDrafts);
      expect(serialized).not.toContain("{{actor}}");
      expect(serialized).not.toContain("{{item.prop.");
      expect(serialized).not.toContain("{{step.1.json.");

      const timesheet = AUTOMATION_RECIPES.find((r) => r.id === "timesheet-approval")!;
      const approveStep = timesheet.buildDrafts({})[1].steps[0];
      expect(approveStep.props?.["Approved By"]).toBe("{{user}}");

      const outlookCal = AUTOMATION_RECIPES.find((r) => r.id === "outlook-calendar-sync")!;
      const pushSteps = outlookCal.buildDrafts({ outlookConnection: "Outlook" })[1].steps;
      expect(pushSteps[0].body).toContain("{{item.Date}}");
      expect(pushSteps[0].body).toContain("{{item.End}}");
      expect(pushSteps[1].props?.["Outlook ID"]).toBe("{{steps.1.response.id}}");
    });

    test("starter connection_event recipes include providerEvent / inputId so triggers are not silent no-ops", () => {
      const google = getStarterRecipesForConnection("Google", "google")[0];
      expect(google.draft.trigger.providerEvent).toBe("google_calendar");
      expect(google.draft.trigger.pollUrl).toContain("googleapis.com/calendar");

      const todoist = getStarterRecipesForConnection("Todoist", "todoist")[0];
      expect(todoist.draft.trigger.providerEvent).toBe("todoist_tasks");
      expect(todoist.draft.trigger.pollUrl).toContain("api.todoist.com/rest/v2/tasks");

      const linear = getStarterRecipesForConnection("Linear", "linear")[0];
      expect(linear.draft.trigger.providerEvent).toBe("linear_issues");

      const rss = getStarterRecipesForConnection("Feeds", "rss")[0];
      expect(rss.draft.trigger.providerEvent).toBe("json_feed");
      expect(rss.draft.trigger.pollUrl).toBeTruthy();

      const savedInputs: ConnectionInputDef[] = [
        {
          id: 99,
          workspace_id: 1,
          connection_name: "Linear",
          container_id: 1,
          name: "Eng Issues",
          event_kind: "linear_issues",
          config: { teamId: "team_1" },
          updated_at: "2026-12-26T00:00:00Z",
        },
      ];
      const linearWithSaved = getStarterRecipesForConnection("Linear", "linear", undefined, savedInputs)[0];
      expect(linearWithSaved.draft.trigger.inputId).toBe(99);
      expect(linearWithSaved.draft.trigger.providerEvent).toBe("linear_issues");
    });

    test("filterAiConnections filters non-AI connections and falls back gracefully for custom endpoints", () => {
      const infos: ConnectionInfo[] = [
        {
          id: 1, name: "WorkMail", provider: "outlook", auth_kind: "oauth2", client_id: "", authorize_url: "",
          token_url: "", scopes: "", account_label: "", status: "connected", last_error: "",
          has_client_secret: false, has_token: true, has_refresh_token: true, expires_at: 0, updated_at: "",
        },
        {
          id: 2, name: "Code", provider: "github", auth_kind: "bearer", client_id: "", authorize_url: "",
          token_url: "", scopes: "", account_label: "", status: "connected", last_error: "",
          has_client_secret: false, has_token: true, has_refresh_token: false, expires_at: 0, updated_at: "",
        },
        {
          id: 3, name: "MyClaude", provider: "anthropic", auth_kind: "api_key", client_id: "", authorize_url: "",
          token_url: "", scopes: "", account_label: "", status: "connected", last_error: "",
          has_client_secret: false, has_token: true, has_refresh_token: false, expires_at: 0, updated_at: "",
        },
        {
          id: 4, name: "LocalBox", provider: "ollama", auth_kind: "none", client_id: "", authorize_url: "",
          token_url: "", scopes: "", account_label: "", status: "connected", last_error: "",
          has_client_secret: false, has_token: false, has_refresh_token: false, expires_at: 0, updated_at: "",
        },
      ];

      expect(filterAiConnections(infos.map((c) => c.name), { connectionInfos: infos })).toEqual([
        "MyClaude",
        "LocalBox",
      ]);

      // Name-only mode (when only string[] is passed)
      expect(filterAiConnections(["Outlook", "GitHub", "Slack", "OpenAI", "Ollama"])).toEqual([
        "OpenAI",
        "Ollama",
      ]);
      expect(filterAiConnections(["Outlook", "GitHub", "Slack"])).toEqual([]);
      // Custom AI gateway fallback when no standard AI names exist
      expect(filterAiConnections(["Outlook", "InternalGateway"])).toEqual(["InternalGateway"]);
      // Preserves existing saved selection
      expect(filterAiConnections(["Outlook", "OpenAI"], { currentValue: "LegacyAI" })).toEqual([
        "OpenAI",
        "LegacyAI",
      ]);
    });

    test("buildForkedPackManifest scaffolds working inputs & outputs when forking a native pack", () => {
      const nativeGithub: IntegrationPackInfo = {
        id: "github",
        name: "GitHub",
        tier: "official",
        version: "1.0.0",
        author: "17robots",
        description: "GitHub",
        source_url: "",
        enabled: true,
        installed: true,
        updated_at: "",
        manifest: {
          schema_version: 1,
          id: "github",
          name: "GitHub",
          tier: "official",
          allowed_hosts: ["api.github.com"],
          native_provider: "github",
          inputs: [],
          outputs: [],
        },
      };

      const { manifest, note } = buildForkedPackManifest(nativeGithub);
      expect(manifest.id).toBe("github_custom");
      expect(manifest.tier).toBe("custom");
      expect(manifest.native_provider).toBeUndefined();
      expect((manifest.inputs ?? []).length).toBeGreaterThan(0);
      expect((manifest.outputs ?? []).length).toBeGreaterThan(0);
      expect(note).toContain("starter declarative");
    });

    test("parseAutomationBlock extracts delta_last_error when present", () => {
      const cfg = encodeAutomationConfig({
        name: "Poll Gmail",
        description: "",
        enabled: true,
        trigger: { kind: "connection_event", connection: "Google", providerEvent: "google_calendar" },
        inputs: [],
        steps: [{ kind: "notify", message: "Hi" }],
      });
      const blk: PageBlock & { delta_last_error?: string } = {
        id: 12,
        workspace_id: 1,
        container_id: 1,
        kind: "automation",
        config_dcf: cfg,
        delta_last_error: "HTTP 401 token expired",
      };
      const parsed = parseAutomationBlock(blk);
      expect(parsed?.delta_last_error).toBe("HTTP 401 token expired");
    });
  });

  describe("Report Studio cleared default params & body_omitted hydration", () => {
    const colBlock: PageBlock = {
      id: 10,
      workspace_id: 1,
      container_id: 1,
      kind: "collection",
      config_dcf: encodeFlatDcf({ title: "Tasks", collection_tag: "tasks" }),
    };

    const reportSpec: ReportDocSpec = {
      version: 2,
      params: [
        { id: "p1", key: "status", label: "Status", type: "select", defaultValue: "Open", choices: "Open,Done" },
      ],
      sources: [
        {
          id: "s1",
          name: "tasks",
          collectionBlockId: 10,
          collectionTag: "tasks",
          filterRules: [{ id: "f1", field: "Status", op: "is", param: "status" }],
          sortField: "title",
          sortDir: "asc",
        },
      ],
      blocks: [
        { id: "b1", kind: "items", heading: "Task Notes", sourceId: "s1", fields: "Status", showBody: true, layout: "sections" },
      ],
      style: defaultDocStyle(),
    };

    test("renderReportInput preserves explicit empty-string override ('') for 'All' instead of re-applying defaultValue", () => {
      const container = mkNode(1, "Workspace");
      const openTask = mkNode(2, "Open Task", { parent_id: 1, props: { _collection: "tasks", Status: "Open" } });
      const doneTask = mkNode(3, "Done Task", { parent_id: 1, props: { _collection: "tasks", Status: "Done" } });
      const reportBlock: PageBlock = {
        id: 20,
        workspace_id: 1,
        container_id: 1,
        kind: "report",
        config_dcf: encodeReportConfig({ name: "Status Report", kind: "markdown", docSpec: reportSpec }),
      };

      // Omitted param applies defaultValue ("Open")
      const withDefault = renderReportInput({
        reportId: 20,
        params: {},
        nodes: [container, openTask, doneTask],
        blocks: [colBlock, reportBlock],
        models: [],
        forms: [],
      });
      expect(withDefault.ok).toBe(true);
      if (withDefault.ok) {
        expect(withDefault.itemCount).toBe(1);
        expect(withDefault.content).toContain("Open Task");
        expect(withDefault.content).not.toContain("Done Task");
      }

      // Explicit empty string "" honors "All"
      const clearedAll = renderReportInput({
        reportId: 20,
        params: { status: "" },
        nodes: [container, openTask, doneTask],
        blocks: [colBlock, reportBlock],
        models: [],
        forms: [],
      });
      expect(clearedAll.ok).toBe(true);
      if (clearedAll.ok) {
        expect(clearedAll.itemCount).toBe(2);
        expect(clearedAll.content).toContain("Open Task");
        expect(clearedAll.content).toContain("Done Task");
      }
    });

    test("hydrateReportNodes detects body_omitted rows and overlays fetched bodies before evaluation", async () => {
      const container = mkNode(1, "Workspace");
      const evicted = mkNode(2, "Evicted Note", {
        parent_id: 1,
        body_md: "",
        body_omitted: true,
        props: { _collection: "tasks", Status: "Open" },
      });

      expect(reportSpecNeedsBodies(reportSpec)).toBe(true);
      expect(collectReportOmittedBodyIds(reportSpec, container, [container, evicted], [colBlock])).toEqual([2]);

      const fetchedIds: number[] = [];
      const hydrated = await hydrateReportNodes(
        reportSpec,
        container,
        [container, evicted],
        [colBlock],
        async (ids) => {
          fetchedIds.push(...ids);
          return new Map([[2, "Full hydrated body text for export."]]);
        },
      );
      expect(fetchedIds).toEqual([2]);
      expect(hydrated.find((n) => n.id === 2)?.body_omitted).toBe(false);

      const ctx = evaluateStudioSpec(reportSpec, "Status Report", container, hydrated, [colBlock], { status: "" });
      const itemsData = evalItemsBlockData(
        reportSpec.blocks[0] as Extract<ReportDocSpec["blocks"][number], { kind: "items" }>,
        ctx,
      );
      expect(itemsData.rows[0].body).toBe("Full hydrated body text for export.");

      // mergeHydratedNodeBodies returns same array reference when empty
      const unchanged = mergeHydratedNodeBodies([container], new Map());
      expect(unchanged).toHaveLength(1);
    });
  });

  describe("ChronicleView body_omitted hydration & search helpers", () => {
    test("resolveNodeWithHydratedBody and matchChronicleSearchItems surface hydrated excerpts and body search hits", () => {
      const evicted = mkNode(5, "Battle of Helm", {
        body_md: "",
        body_omitted: true,
        props: { Date: "2026-05-01", Era: "Third Age" },
      });
      const prepared = prepareChronicleData({
        nodes: [evicted],
        dateField: "Date",
        eraField: "Era",
        scale: "proportional",
      });
      const layout = layoutChronicleViewport(prepared, {
        orientation: "horizontal",
        zoom: 1,
        viewportSpan: 800,
        winMinPx: 0,
        winMaxPx: 1200,
        eagerExcerpts: false,
      });

      // Before hydration: body search misses and excerpt is empty
      expect(matchChronicleSearchItems(layout.items, "hornburg", ["Era"])).toHaveLength(0);
      expect(extractChronicleExcerpt(evicted)).toBe("");

      // After hydration: body search finds the item and spotlight excerpt populates
      const hydratedMap = new Map([[5, "Defenders held the Hornburg until dawn arrived."]]);
      const hits = matchChronicleSearchItems(layout.items, "hornburg", ["Era"], hydratedMap);
      expect(hits).toHaveLength(1);
      expect(hits[0].node.id).toBe(5);

      const resolved = resolveNodeWithHydratedBody(evicted, hydratedMap);
      expect(resolved.body_omitted).toBe(false);
      expect(extractChronicleExcerpt(resolved)).toContain("Hornburg");
    });
  });
});
