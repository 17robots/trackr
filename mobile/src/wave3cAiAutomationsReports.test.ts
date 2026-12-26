// @ts-ignore -- bun:test types are provided by the Bun test runner at runtime
import { describe, expect, mock, test } from "bun:test";
import type { ChronicleItem } from "./chronicleEngine";
import type { IntegrationPackInfo, PageBlock, SavedServer, TrackrNode } from "./types";

(globalThis as Record<string, unknown>).__DEV__ = false;

// Mock native/Expo UI modules so this suite runs cleanly both standalone and in full `bun test`.
mock.module("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: "ios", select: (obj: Record<string, unknown>) => obj.ios ?? obj.default },
  StyleSheet: {
    create: <T,>(x: T) => x,
    hairlineWidth: 1,
    absoluteFill: {},
    absoluteFillObject: {},
  },
  Dimensions: { get: () => ({ width: 390, height: 844 }) },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  Appearance: { getColorScheme: () => "dark", addChangeListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Linking: { openURL: async () => {}, canOpenURL: async () => true },
  Share: { share: async () => {} },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  Animated: {
    Value: class {
      constructor(_v: number) {}
      setValue() {}
      interpolate() {
        return 0;
      }
    },
    View: () => null,
    timing: () => ({ start: (cb?: (r: { finished: boolean }) => void) => cb?.({ finished: true }) }),
    spring: () => ({ start: (cb?: (r: { finished: boolean }) => void) => cb?.({ finished: true }) }),
    parallel: () => ({ start: (cb?: (r: { finished: boolean }) => void) => cb?.({ finished: true }) }),
  },
  Alert: { alert: () => {} },
  ActivityIndicator: () => null,
  FlatList: () => null,
  Image: () => null,
  Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
  KeyboardAvoidingView: () => null,
  Modal: () => null,
  Pressable: () => null,
  processColor: (c: unknown) => c,
  RefreshControl: () => null,
  ScrollView: () => null,
  Switch: () => null,
  Text: () => null,
  TextInput: () => null,
  TouchableOpacity: () => null,
  View: () => null,
}));
mock.module("expo-file-system", () => ({
  Directory: class {},
  File: class {},
  Paths: { document: "/tmp/doc", cache: "/tmp/cache" },
}));
mock.module("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
mock.module("expo-haptics", () => ({
  selectionAsync: async () => {},
  impactAsync: async () => {},
  notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: 0, Medium: 1 },
  NotificationFeedbackType: { Success: 0, Warning: 1, Error: 2 },
}));
mock.module("expo-clipboard", () => ({
  setStringAsync: async () => {},
  getStringAsync: async () => "",
}));
mock.module("expo-image-picker", () => ({
  launchImageLibraryAsync: async () => ({ canceled: true }),
  launchCameraAsync: async () => ({ canceled: true }),
  requestCameraPermissionsAsync: async () => ({ granted: true }),
  requestMediaLibraryPermissionsAsync: async () => ({ granted: true }),
  MediaTypeOptions: { Images: "Images", All: "All" },
}));
mock.module("expo-sharing", () => ({
  isAvailableAsync: async () => false,
  shareAsync: async () => {},
}));
mock.module("react-native-safe-area-context", () => ({
  SafeAreaProvider: ({ children }: { children?: unknown }) => children ?? null,
  SafeAreaView: ({ children }: { children?: unknown }) => children ?? null,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
mock.module("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: false }, async () => ({ granted: false })],
}));
mock.module("react-native-svg", () => ({
  __esModule: true,
  default: () => null,
  Svg: () => null,
  Path: () => null,
  Circle: () => null,
  Rect: () => null,
  Line: () => null,
  G: () => null,
  Defs: () => null,
  LinearGradient: () => null,
  RadialGradient: () => null,
  Pattern: () => null,
  ClipPath: () => null,
  Ellipse: () => null,
  Stop: () => null,
  Text: () => null,
  TSpan: () => null,
  Polyline: () => null,
  Polygon: () => null,
}));

const { AI_REQUEST_TIMEOUT_MS, AUTOMATION_RUN_TIMEOUT_MS, trackrApi } = await import("./api");
const { AI_PRESETS } = await import("./AiComposeSheet");
const { buildAskVaultHistory, splitAskVaultWikilinks } = await import("./RightInspectorDrawer");
const { getMobileStarterRecipesForConnection, MOBILE_AUTOMATION_RECIPES } = await import(
  "./automationRecipes"
);
const { getConnectionBadgeStatus } = await import("./PageSettingsModal");
const { buildForkedPackManifest } = await import("./IntegrationsHubView");
const { buildRenderParamsPayload, collectSelectParamChoices } = await import("./RunReportModal");
const {
  computeChronicleFitZoom,
  filterChronicleSearchItems,
  resolveDefaultChronicleOrientation,
} = await import("./ChronicleView");
const { defaultReportSpec, evaluateSpec, renderExportOutput, specNeedsNodeBodies } = await import(
  "./ReportStudioModal"
);

const TEST_SERVER: SavedServer = {
  id: "srv-1",
  name: "Test Server",
  urls: ["https://vault.example.com"],
  activeUrl: "https://vault.example.com",
  username: "alice",
  token: "tok-secret",
  mode: "single",
  vaults: [],
  activeVault: "",
  activeVaultTitle: "",
  addedAt: 0,
};

function makeNode(overrides: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "page",
    models: [],
    props: {},
    updated_at: "2026-12-26T00:00:00Z",
    ...overrides,
  };
}

describe("Wave 3C: Mobile AI, Automations, Integrations, Chronicle & Report Studio", () => {
  test("API timeouts are 95s for AI and 100s for runAutomation, with AbortSignal & testConnection", async () => {
    expect(AI_REQUEST_TIMEOUT_MS).toBe(95_000);
    expect(AUTOMATION_RUN_TIMEOUT_MS).toBe(100_000);

    const origFetch = globalThis.fetch;
    const origSetTimeout = globalThis.setTimeout;
    const observedTimeouts: number[] = [];
    const seenRequests: Array<{ url: string; method?: string; body?: string; aborted: boolean }> = [];

    (globalThis as Record<string, unknown>).setTimeout = ((fn: () => void, ms?: number) => {
      if (typeof ms === "number") observedTimeouts.push(ms);
      return origSetTimeout(fn, ms);
    }) as typeof setTimeout;

    (globalThis as Record<string, unknown>).fetch = (async (
      url: string | URL | Request,
      init?: RequestInit,
    ) => {
      const sig = init?.signal as AbortSignal | undefined;
      seenRequests.push({
        url: String(url),
        method: init?.method,
        body: typeof init?.body === "string" ? init.body : undefined,
        aborted: Boolean(sig?.aborted),
      });
      if (sig?.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }
      return new Response(
        JSON.stringify({ ok: true, answer: "Hello", text: "Hello", model: "llama3.2", citations: [] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      await trackrApi.aiComplete(TEST_SERVER, 7, { prompt: "Summarize", mode: "summarize" });
      await trackrApi.aiAskVault(TEST_SERVER, 7, {
        question: "What tasks?",
        connection: "Ollama",
        model: "llama3.2",
        active_node_id: 42,
        history: [
          { role: "user", content: "Hi" },
          { role: "assistant", content: "Hello" },
        ],
      });
      await trackrApi.runAutomation(TEST_SERVER, 7, 99, { item_id: 5 });
      const testRes = await trackrApi.testConnection(TEST_SERVER, 7, "My Ollama");
      expect(testRes.ok).toBe(true);

      expect(observedTimeouts.slice(0, 3)).toEqual([95_000, 95_000, 100_000]);
      expect(seenRequests[1].url).toBe("https://vault.example.com/api/v1/workspaces/7/ai/ask-vault");
      expect(JSON.parse(seenRequests[1].body || "{}").history).toEqual([
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello" },
      ]);
      expect(seenRequests[3].url).toBe(
        "https://vault.example.com/api/v1/workspaces/7/connections/My%20Ollama/test",
      );
      expect(seenRequests[3].method).toBe("POST");

      // Verify caller AbortSignal immediately aborts the underlying fetch
      const ac = new AbortController();
      ac.abort();
      let caughtName = "";
      try {
        await trackrApi.aiComplete(TEST_SERVER, 7, { prompt: "Cancel me" }, { signal: ac.signal });
      } catch (err) {
        caughtName = err instanceof Error ? err.name : "";
      }
      expect(caughtName).toBe("AbortError");
      expect(seenRequests[4].aborted).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
      globalThis.setTimeout = origSetTimeout;
    }
  });

  test("Ask Vault buildAskVaultHistory drops failed assistant turns and orphaned user turns", () => {
    const history = buildAskVaultHistory([
      { role: "user", text: "First question" },
      { role: "assistant", text: "First answer" },
      { role: "user", text: "Second question that failed" },
      { role: "assistant", text: "", error: "HTTP 500 upstream error" },
      { role: "user", text: "Third question cancelled" },
      { role: "assistant", text: "", error: "Request cancelled." },
      { role: "user", text: "Fourth question" },
      { role: "assistant", text: "Fourth answer" },
      { role: "user", text: "Trailing unanswered user turn" },
    ]);

    expect(history).toEqual([
      { role: "user", content: "First question" },
      { role: "assistant", content: "First answer" },
      { role: "user", content: "Fourth question" },
      { role: "assistant", content: "Fourth answer" },
    ]);

    // Ensure consecutive user turns never occur and window always starts on user
    const capped = buildAskVaultHistory(
      [
        { role: "user", text: "Q1" },
        { role: "assistant", text: "A1" },
        { role: "user", text: "Q2" },
        { role: "assistant", text: "A2" },
        { role: "user", text: "Q3" },
        { role: "assistant", text: "A3" },
      ],
      3,
    );
    expect(capped).toEqual([
      { role: "user", content: "Q3" },
      { role: "assistant", content: "A3" },
    ]);

    // Wikilink tokenization
    const segs = splitAskVaultWikilinks("See [[Roadmap 2026]] and [[Project Alpha|Alpha]] for details.");
    expect(segs).toEqual([
      { kind: "text", value: "See " },
      { kind: "link", value: "Roadmap 2026", target: "Roadmap 2026" },
      { kind: "text", value: " and " },
      { kind: "link", value: "Alpha", target: "Project Alpha" },
      { kind: "text", value: " for details." },
    ]);
  });

  test("AiComposeSheet includes all 7 core AI modes (including fix_grammar, explain, translate)", () => {
    const modes = AI_PRESETS.map((p) => p.mode);
    expect(modes).toEqual([
      "summarize",
      "continue",
      "improve",
      "fix_grammar",
      "tasks",
      "explain",
      "translate",
    ]);
  });

  test("automationRecipes fixes broken template variables and starter connection_event fields", () => {
    const allBuiltConfigs = MOBILE_AUTOMATION_RECIPES.flatMap((r) =>
      r.buildConfigs({
        containerId: 10,
        collectionBlockId: 20,
        outlookConnection: "WorkOutlook",
      }),
    );
    const serializedAll = allBuiltConfigs.map((c) => JSON.stringify(c)).join("\n");

    expect(serializedAll).not.toContain("{{actor}}");
    expect(serializedAll).not.toContain("{{item.prop.");
    expect(serializedAll).not.toContain("{{step.1.json.");
    expect(serializedAll).toContain("{{user}}");
    expect(serializedAll).toContain("{{item.Date}}");
    expect(serializedAll).toContain("{{item.End}}");
    expect(serializedAll).toContain("{{steps.1.response.id}}");

    // Starter connection_event recipes for Google, Todoist, Linear, RSS & custom packs
    const googleStarters = getMobileStarterRecipesForConnection("MyGoogle", "google");
    expect(googleStarters[0].draft.trigger.providerEvent).toBe("google_calendar");
    expect(googleStarters[0].draft.trigger.pollUrl).toContain("googleapis.com/calendar/v3");

    const todoistStarters = getMobileStarterRecipesForConnection("MyTodoist", "todoist");
    expect(todoistStarters[0].draft.trigger.providerEvent).toBe("todoist_tasks");

    const linearStarters = getMobileStarterRecipesForConnection("MyLinear", "linear");
    expect(linearStarters[0].draft.trigger.providerEvent).toBe("linear_issues");

    const rssStarters = getMobileStarterRecipesForConnection("NewsRSS", "rss");
    expect(rssStarters[0].draft.trigger.providerEvent).toBe("rss_feed");

    const customPack: IntegrationPackInfo = {
      id: "acme",
      name: "Acme",
      tier: "custom",
      version: "1.0.0",
      description: "",
      author: "me",
      enabled: true,
      installed: true,
      source_url: "",
      updated_at: "2026-12-26T00:00:00Z",
      manifest: {
        id: "acme",
        name: "Acme",
        allowed_hosts: ["api.acme.test"],
        inputs: [
          {
            id: "acme_tickets",
            request: { method: "GET", url: "https://api.acme.test/tickets" },
            items_path: "data",
            id_field: "ticket_id",
          },
        ],
      },
    };
    const customStarters = getMobileStarterRecipesForConnection("MyAcme", "acme", customPack);
    expect(customStarters[0].draft.trigger.providerEvent).toBe("acme_tickets");
    expect(customStarters[0].draft.trigger.pollUrl).toBe("https://api.acme.test/tickets");
    expect(customStarters[0].draft.trigger.idField).toBe("ticket_id");

    // When a saved inputId is provided, it binds inputId directly
    const boundStarters = getMobileStarterRecipesForConnection("MyGoogle", "google", undefined, 77);
    expect(boundStarters[0].draft.trigger.inputId).toBe(77);
  });

  test("Connection status badge marks local Ollama (auth_kind=none) as Connected & native pack fork populates endpoints", () => {
    expect(
      getConnectionBadgeStatus({ status: "connected", has_token: false, auth_kind: "none" }),
    ).toEqual({ kind: "connected", label: "Connected" });
    expect(
      getConnectionBadgeStatus({ status: "error", has_token: true, auth_kind: "oauth2" }),
    ).toEqual({ kind: "error", label: "Error" });
    expect(
      getConnectionBadgeStatus({ status: "disconnected", has_token: false, auth_kind: "oauth2" }),
    ).toEqual({ kind: "needs_signin", label: "Needs sign-in" });

    const nativeGithub: IntegrationPackInfo = {
      id: "github",
      name: "GitHub",
      tier: "official",
      version: "1.0.0",
      description: "GitHub integration",
      author: "17robots",
      enabled: true,
      installed: true,
      source_url: "",
      updated_at: "2026-12-26T00:00:00Z",
      manifest: {
        id: "github",
        name: "GitHub",
        allowed_hosts: ["api.github.com"],
        native_provider: "github",
        inputs: [],
        outputs: [],
      },
    };
    const forked = buildForkedPackManifest(nativeGithub);
    expect(forked.id).toBe("github_custom");
    expect(forked.native_provider).toBeUndefined();
    expect((forked.inputs ?? []).length).toBeGreaterThan(0);
    expect((forked.outputs ?? []).length).toBeGreaterThan(0);
  });

  test("RunReportModal preserves explicitly cleared empty-string overrides and collects select choices", () => {
    const fixedNow = new Date(2026, 11, 15); // 2026-12-15
    const params = [
      { key: "status", label: "Status", type: "select", defaultValue: "Open", sourceField: "Status", choices: "Archived, Open" },
      { key: "from", label: "From", type: "date", defaultValue: "{{month_start}}" },
    ];
    // User cleared "status" to "" ("All") while keeping "from" as "{{month_start}}"
    const payload = buildRenderParamsPayload(
      params,
      { status: "", from: "{{month_start}}" },
      fixedNow,
    );
    expect(payload).toEqual({
      status: "",
      from: "2026-12-01",
    });

    const nodes = [
      makeNode({ id: 1, title: "A", props: { Status: "In Progress" } }),
      makeNode({ id: 2, title: "B", props: { Status: "Done" } }),
      makeNode({ id: 3, title: "C", props: { Status: "In Progress" } }),
    ];
    const choices = collectSelectParamChoices(params[0], [], nodes, []);
    expect(choices).toEqual(["Done", "In Progress", "Archived", "Open"]);
  });

  test("ChronicleView defaults to vertical on phones, computes true fit-to-span zoom, and searches props & body", () => {
    expect(resolveDefaultChronicleOrientation(undefined, 390)).toBe("vertical");
    expect(resolveDefaultChronicleOrientation(undefined, 640)).toBe("vertical");
    expect(resolveDefaultChronicleOrientation(undefined, 1024)).toBe("horizontal");
    expect(resolveDefaultChronicleOrientation("horizontal", 390)).toBe("horizontal");

    // 4000px span at zoom=2 => baseSpanAt1 = 2000; viewportSpan = 520 => targetSpan = 400 => fitZ = 0.2
    const fitWide = computeChronicleFitZoom([{ px: 100 }, { px: 4100 }], 2, 520);
    expect(fitWide).toBe(0.2);

    // 400px span at zoom=1 => baseSpanAt1 = 400; viewportSpan = 920 => targetSpan = 800 => fitZ = 2
    const fitNarrow = computeChronicleFitZoom([{ px: 100 }, { px: 500 }], 1, 920);
    expect(fitNarrow).toBe(2);

    const makeChronItem = (id: number, title: string, props: Record<string, string>, body_md: string): ChronicleItem => ({
      node: makeNode({ id, title, props, body_md }),
      index: id,
      coord: id * 1000,
      rawAxisStr: "2026-01-01",
      excerpt: "",
      hasAxisValue: true,
      dateLabel: "2026-01-01",
      era: "Q1",
      px: id * 100,
    });
    const items = [
      makeChronItem(1, "Kickoff", { Owner: "Elena", Location: "Zurich" }, "Initial architecture review"),
      makeChronItem(2, "Launch", { Owner: "Marcus", Location: "Tokyo" }, "Shipped public beta with telemetry"),
    ];
    // Matches visible property column
    expect(filterChronicleSearchItems(items, "zurich", ["Owner", "Location"]).map((i) => i.node.id)).toEqual([1]);
    // Matches body_md text
    expect(filterChronicleSearchItems(items, "telemetry", ["Owner"]).map((i) => i.node.id)).toEqual([2]);
  });

  test("ReportStudioModal applies spec.style in HTML export and detects body hydration needs", () => {
    const spec = defaultReportSpec();
    spec.style = {
      ...spec.style,
      pageSize: "a4",
      orientation: "landscape",
      margins: "wide",
      theme: "executive",
      fontFamily: "serif",
      fontSize: 11,
      accentColor: "#0f766e",
      showPageNumbers: true,
      headerText: "Confidential — {{report}}",
      footerText: "Generated for {{page}}",
    };
    spec.blocks.push({
      id: "b_items",
      kind: "items",
      sourceId: spec.sources[0].id,
      heading: "Notes",
      fields: "Status",
      showBody: true,
      layout: "cards",
    });

    expect(specNeedsNodeBodies(spec)).toBe(true);

    const host = makeNode({ id: 1, title: "Q4 Review" });
    const row = makeNode({
      id: 2,
      parent_id: 1,
      title: "Hydrated Note",
      body_md: "Full body paragraph here",
      props: { Status: "Done" },
    });
    const blocks: PageBlock[] = [];
    const ctx = evaluateSpec(spec, "Executive Brief", host, [host, row], blocks, {});
    const html = renderExportOutput("html", "Executive Brief", spec, host, ctx, {});

    expect(html).toContain('data-theme="executive"');
    expect(html).toContain("@page { size: A4 landscape; margin: 24mm;");
    expect(html).toContain("@bottom-right");
    expect(html).toContain("--accent: #0f766e;");
    expect(html).toContain("max-width: 1060px");
    expect(html).toContain('"Georgia", "Times New Roman", serif');
    expect(html).toContain('<div class="running-header">Confidential — Executive Brief</div>');
    expect(html).toContain('<footer class="running-footer">Generated for Q4 Review</footer>');
    expect(html).toContain("Full body paragraph here");
  });
});
