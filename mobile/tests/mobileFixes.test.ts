import { describe, expect, mock, test } from "bun:test";
import {
  buildPageRenderFlow,
  insertTextRow,
  isTextItem,
  normalizeBlockMarkers,
  removeTextCell,
  setTextCell,
  stripAllEmbedMarkers,
} from "../src/docBlocks";
import {
  evaluateMetricWidget,
  evaluateQueryWidget,
  matchesSavedFilters,
} from "../src/filterEval";
import {
  computeColumnSummary,
  evaluateComputedField,
  evaluateHighlightRules,
  resolveFieldValueForFilter,
} from "../src/formulas";
import { activeCollectionLabels, parseSummaryNumber } from "../src/collectionLabels";
import type { FormField, ModelForm, PageBlock, TrackrNode } from "../src/types";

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
}));
mock.module("expo-sharing", () => ({
  isAvailableAsync: async () => false,
  shareAsync: async () => {},
}));
mock.module("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: async () => ({ granted: false }),
  launchImageLibraryAsync: async () => ({ canceled: true }),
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
mock.module("react-native-safe-area-context", () => ({
  SafeAreaProvider: ({ children }: { children?: unknown }) => children ?? null,
  SafeAreaView: ({ children }: { children?: unknown }) => children ?? null,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
mock.module("react-native", () => ({
  Platform: { OS: "ios", select: (m: Record<string, unknown>) => m.ios ?? m.default },
  StyleSheet: {
    create: <T,>(s: T): T => s,
    hairlineWidth: 1,
    absoluteFill: {},
    absoluteFillObject: {},
  },
  Dimensions: { get: () => ({ width: 390, height: 844 }) },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  Appearance: { getColorScheme: () => "dark", addChangeListener: () => ({ remove: () => {} }) },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
  Linking: { openURL: async () => {}, canOpenURL: async () => true },
  Alert: { alert: () => {} },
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
  ActivityIndicator: () => null,
  FlatList: () => null,
  Image: () => null,
  KeyboardAvoidingView: () => null,
  Modal: () => null,
  Pressable: () => null,
  RefreshControl: () => null,
  ScrollView: () => null,
  Switch: () => null,
  Text: () => null,
  TextInput: () => null,
  TouchableOpacity: () => null,
  View: () => null,
}));

const { legacyTokenKeyFor, normalizeServerUrl, tokenKeyFor } = await import("../src/hosts");
const { buildModelDcfSchema, parseModelDcfSchema } = await import("../src/ModelEditorModal");
const { expandReportParamTemplate, resolveReportParamDefaults } = await import("../src/RunReportModal");
const { evalExpression, resolveCollectionNodesMobile, resolveSourceRows } = await import(
  "../src/ReportStudioModal"
);
const { slugifyHeading } = await import("../src/MarkdownView");
const {
  clearCompletedMarkdownTasks,
  countMarkdownChecklist,
  sortMarkdownChecklist,
} = await import("../src/PageScreen");
const { resolveResetLinkUrl } = await import("../src/ServerAdminModal");
const { parseSearchQuery } = await import("../src/SearchModal");
const { cleanTrigger } = await import("../src/AutomationEditorModal");

function makeNode(partial: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "",
    updated_at: "2026-12-21T00:00:00Z",
    models: [],
    props: {},
    ...partial,
  };
}

function makeBlock(partial: Partial<PageBlock> & { id: number; container_id: number }): PageBlock {
  return {
    workspace_id: 1,
    kind: "collection",
    config_dcf: "",
    sort_order: 0,
    ...partial,
  };
}

describe("Mobile fixes: URL normalization", () => {
  test("normalizeServerUrl rejects non-http(s) and malformed inputs, strips /v/<vault>, keeps host:port", () => {
    expect(normalizeServerUrl("javascript:alert(1)")).toBe("");
    expect(normalizeServerUrl("file:///etc/passwd")).toBe("");
    expect(normalizeServerUrl("not a valid url with spaces")).toBe("");
    expect(normalizeServerUrl("http://bad host:abc")).toBe("");
    expect(normalizeServerUrl("https://trackr.example.ts.net/v/personal/")).toBe(
      "https://trackr.example.ts.net",
    );
    expect(normalizeServerUrl("192.168.1.50:7331")).toBe("http://192.168.1.50:7331");
    expect(normalizeServerUrl("mybox.tail1234.ts.net")).toBe("https://mybox.tail1234.ts.net");
  });
});

describe("Mobile fixes: docBlocks negative cell ID alignment & sourceLines", () => {
  test("setTextCell & removeTextCell target the exact cell shown by buildPageRenderFlow when a stale block row dissolves", () => {
    const body = [
      "Intro paragraph",
      ":::trackr-row 6:999 6:text",
      "Dissolved stale row text",
      ":::",
      "- [ ] Task after dissolved row",
      ":::trackr-row 6:text 6:text",
      "Real Col 1",
      ":::trackr-text:::",
      "Real Col 2",
      ":::",
    ].join("\n");

    const liveBlocks: PageBlock[] = [makeBlock({ id: 42, container_id: 1 })];
    const flow = buildPageRenderFlow(body, liveBlocks, 1);
    const valid = (id: number) => flow.blocksById.has(id);

    // Prose segment preserves exact original line index of "- [ ] Task after dissolved row" (line 4)
    const prose = flow.segments.find((s) => s.kind === "prose");
    expect(prose?.kind).toBe("prose");
    if (prose?.kind === "prose") {
      const lines = prose.text.split("\n");
      const taskRelIdx = lines.findIndex((l) => l.includes("Task after dissolved row"));
      expect(taskRelIdx).toBeGreaterThanOrEqual(0);
      expect(prose.sourceLines?.[taskRelIdx]).toBe(4);
    }

    // Live pure-text row's first cell edits "Real Col 1", NOT "Dissolved stale row text"
    const rowSeg = flow.segments.find((s) => s.kind === "row");
    expect(rowSeg?.kind).toBe("row");
    if (rowSeg?.kind === "row") {
      const firstItem = rowSeg.row[0]?.items[0];
      expect(firstItem && isTextItem(firstItem)).toBe(true);
      const cellId = firstItem && isTextItem(firstItem) ? rowSeg.cellIds.get(firstItem) : undefined;
      expect(cellId).toBe(-1);

      const edited = setTextCell(body, cellId!, "Updated Col 1", valid);
      expect(edited).toContain("Updated Col 1");
      expect(edited).toContain("Real Col 2");
      expect(edited).toContain("Dissolved stale row text");

      const removed = removeTextCell(edited, cellId!, valid);
      expect(removed).not.toContain("Updated Col 1");
      expect(removed).toContain("Real Col 2");
    }

    const normalized = normalizeBlockMarkers(body, liveBlocks);
    expect(normalized).not.toContain("6:999");
    expect(stripAllEmbedMarkers(body)).not.toContain(":::trackr-row");
  });

  test("insertTextRow respects atLine parameter", () => {
    const body = "Line 0\nLine 1\nLine 2";
    const res = insertTextRow(body, 2, 1, 1);
    const idxRow = res.body.indexOf(":::trackr-row");
    const idxLine2 = res.body.indexOf("Line 2");
    expect(idxRow).toBeGreaterThan(0);
    expect(idxRow).toBeLessThan(idxLine2);
  });
});

describe("Mobile fixes: formulas chained evaluation & column summaries", () => {
  test("evaluateComputedField resolves formula-to-formula references via formsByModel and catches cycles", () => {
    const subtotalField: FormField = {
      name: "subtotal",
      widget: "text",
      doc: "@formula(price * qty)",
    };
    const totalField: FormField = {
      name: "total",
      widget: "text",
      doc: "@formula(subtotal * 1.1)",
    };
    const cycleA: FormField = { name: "a", widget: "text", doc: "@formula(b + 1)" };
    const cycleB: FormField = { name: "b", widget: "text", doc: "@formula(a + 1)" };

    const formsByModel: Record<string, ModelForm> = {
      Order: {
        name: "Order",
        fields: [subtotalField, totalField, cycleA, cycleB],
      },
    };
    const order = makeNode({
      id: 1,
      title: "Order 1",
      models: ["Order"],
      props: { price: 10, qty: 5 },
    });

    const res = evaluateComputedField(order, totalField, [order], formsByModel);
    expect(res?.error).toBeFalsy();
    expect(res?.numeric).toBeCloseTo(55, 5);

    const cyc = evaluateComputedField(order, cycleA, [order], formsByModel);
    expect(cyc?.error).toBeTruthy();
    expect(cyc?.display).toBe("ERR");

    // Column summary evaluates computed formula columns & human durations
    const order2 = makeNode({
      id: 2,
      title: "Order 2",
      models: ["Order"],
      props: { price: 20, qty: 2, effort: "2h 30m" },
    });
    const order1WithEffort = { ...order, props: { ...order.props, effort: "90m" } };
    const sumTotal = computeColumnSummary([order1WithEffort, order2], "total", "sum", {
      allNodes: [order1WithEffort, order2],
      formsByModel,
    });
    expect(sumTotal).toBe("Sum 99");

    const sumEffort = computeColumnSummary([order1WithEffort, order2], "effort", "sum");
    expect(sumEffort).toBe("Sum 4");
  });
});

describe("Mobile fixes: filterEval backing lists, Infinity, hasOwnProperty, id & created_at", () => {
  test("evaluateMetricWidget & evaluateQueryWidget exclude private _backing_list nodes", () => {
    const normal = makeNode({ id: 1, title: "Task A", parent_id: 10 });
    const backing = makeNode({
      id: 2,
      title: "Status Options",
      parent_id: 10,
      props: { _backing_list: "true" },
    });
    const metric = evaluateMetricWidget([normal, backing], {
      scope: "local",
      agg: "count",
    });
    expect(metric.count).toBe(1);

    const query = evaluateQueryWidget([normal, backing], { scope: "local" });
    expect(query.items.map((r) => r.id)).toEqual([1]);
  });

  test("matchesSavedFilters handles id, created_at, Infinity, and prototype keys safely", () => {
    const n = makeNode({
      id: 42,
      title: "Alpha",
      created_at: "2026-10-01T12:00:00Z",
      props: { score: "-Infinity" },
    });

    // Prototype key "toString" must NOT match is_not_empty
    expect(matchesSavedFilters(n, [{ field: "toString", op: "is_not_empty", value: "" }])).toBe(
      false,
    );
    // "-Infinity" must NOT be coerced to numeric -Infinity (which would satisfy lt 0; as string "-infinity" < "0" -> check gt "-999" where numeric -Infinity > -999 is false, string "-infinity" > "-999" is true!)
    expect(matchesSavedFilters(n, [{ field: "score", op: "gt", value: "-999" }])).toBe(true);
    // id & created_at supported
    expect(matchesSavedFilters(n, [{ field: "id", op: "is", value: "42" }])).toBe(true);
    expect(
      matchesSavedFilters(n, [{ field: "created_at", op: "after", value: "2026-09-01" }]),
    ).toBe(true);
    const query = evaluateQueryWidget([n], {
      scope: "global",
      filter_field: "id",
      filter_op: "is",
      filter_val: "42",
    });
    expect(query.items.length).toBe(1);
  });
});

describe("Second-pass audit fixes: hosts, filters, formulas & labels", () => {
  test("tokenKeyFor avoids SecureStore truncation collisions on >= 55-char hostnames", () => {
    const longPrefix = "my-very-long-tailscale-magicdns-server-hostname-example.tail1234.ts.net";
    const idA = `${longPrefix}-accA`;
    const idB = `${longPrefix}-accB`;
    // Legacy truncation collided on identical 64-char prefix
    expect(legacyTokenKeyFor(idA)).toBe(legacyTokenKeyFor(idB));
    // Hashed tokenKeyFor stays distinct and within SecureStore key limits
    const keyA = tokenKeyFor(idA);
    const keyB = tokenKeyFor(idB);
    expect(keyA).not.toBe(keyB);
    expect(keyA.length).toBeLessThanOrEqual(80);
    expect(keyB.length).toBeLessThanOrEqual(80);
  });

  test("duration filter shorthands (24h, 7d, 30d, 90d) match recent rows", () => {
    const now = Date.now();
    const twoHoursAgo = new Date(now - 2 * 3600 * 1000).toISOString();
    const tenDaysAgo = new Date(now - 10 * 86400 * 1000).toISOString();
    const recent = makeNode({ id: 1, title: "Recent", updated_at: twoHoursAgo });
    const old = makeNode({ id: 2, title: "Old", updated_at: tenDaysAgo });

    expect(matchesSavedFilters(recent, [{ field: "updated_at", op: "within_last", value: "24h" }])).toBe(true);
    expect(matchesSavedFilters(old, [{ field: "updated_at", op: "within_last", value: "24h" }])).toBe(false);
    expect(matchesSavedFilters(old, [{ field: "updated_at", op: "within_last", value: "7d" }])).toBe(false);
    expect(matchesSavedFilters(old, [{ field: "updated_at", op: "within_last", value: "30d" }])).toBe(true);
    expect(matchesSavedFilters(old, [{ field: "updated_at", op: "within_last", value: "90d" }])).toBe(true);
  });

  test("computed, relation & virtual fields work in saved filters, highlight rules & status labels", () => {
    const project = makeNode({ id: 100, title: "Apollo" });
    const totalField: FormField = { name: "total", widget: "text", doc: "@formula(hours * rate)" };
    const formsByModel: Record<string, ModelForm> = {
      Work: { name: "Work", fields: [totalField] },
    };
    const row = makeNode({
      id: 1,
      title: "Sprint 1",
      parent_id: 100,
      view_mode: "canvas",
      models: ["Work"],
      props: { hours: 5, rate: 40, project: "[[Apollo]]" },
    });
    const allNodes = [project, row];
    const collectionNameByNodeId = new Map<number, string>([[1, "Engineering"]]);
    const evalCtx = {
      allNodes,
      formsByModel,
      modelForm: formsByModel.Work,
      collectionNameByNodeId,
      relationFields: new Set(["project"]),
    };
    const resolveField = (n: TrackrNode, f: string) => resolveFieldValueForFilter(n, f, evalCtx);

    expect(
      matchesSavedFilters(
        row,
        [
          { field: "total", op: "gt", value: "150" },
          { field: "view", op: "is", value: "Canvas" },
          { field: "collection", op: "is", value: "Engineering" },
          { field: "project", op: "contains", value: "Apollo" },
        ],
        { collectionNameByNodeId, resolveFieldValue: resolveField },
      ),
    ).toBe(true);

    const hl = evaluateHighlightRules(
      row,
      [{ id: "h1", field: "total", op: "gt", value: "150", color: "green" }],
      evalCtx,
    );
    expect(hl).toBe("green");

    const labels = activeCollectionLabels(
      [
        {
          id: "l1",
          text: "High Value",
          color: "blue",
          condition: "sum_gte",
          field: "total",
          value: "150",
        },
      ],
      [row],
      { resolveFieldValue: resolveField, collectionNameByNodeId },
    );
    expect(labels.map((l) => l.text)).toEqual(["High Value"]);
    expect(Number.isNaN(parseSummaryNumber("$"))).toBe(true);
    expect(Number.isNaN(parseSummaryNumber("%"))).toBe(true);
  });
});

describe("Second-pass audit fixes: DCF ModelEditor, RunReport & ReportStudio", () => {
  test("ModelEditorModal preserves integer types, constraints, @rating(10), plain tags & optional formulas", () => {
    const dcf = [
      "model Ticket {",
      "  /// @rating(10)",
      "  score?: i64 min 0 max 100",
      "  points: u8 = 3 min 1 max 21",
      "  tags?: [string]",
      "  /// @formula(score * 2)",
      "  doubled?: string",
      "}",
    ].join("\n");
    const parsed = parseModelDcfSchema(dcf);
    expect(parsed.fields.length).toBe(4);
    const score = parsed.fields.find((f) => f.name === "score");
    const points = parsed.fields.find((f) => f.name === "points");
    const tags = parsed.fields.find((f) => f.name === "tags");
    const doubled = parsed.fields.find((f) => f.name === "doubled");
    expect(score?.ratingMax).toBe(10);
    expect(score?.rawDcfType).toBe("i64");
    expect(points?.rawDcfType).toBe("u8");
    expect(tags?.plainTags).toBe(true);
    expect(doubled?.required).toBe(false);

    // Even if a caller forces required=true on a formula field, serializer keeps it optional (?)
    const rebuilt = buildModelDcfSchema(
      "Ticket",
      parsed.fields.map((f) => (f.name === "doubled" ? { ...f, required: true } : f)),
    );
    expect(rebuilt).toContain("/// @rating(10)");
    expect(rebuilt).not.toContain("@rating (10)");
    expect(rebuilt).toContain("score?: i64 min 0 max 100");
    expect(rebuilt).toContain("points: u8 = 3 min 1 max 21");
    expect(rebuilt).toContain("tags?: [string]");
    expect(rebuilt).not.toContain("@multiselect()");
    expect(rebuilt).toContain("doubled?: string");
  });

  test("RunReportModal expands {{month_start}}, {{month_end}}, {{today}} into YYYY-MM-DD", () => {
    const fixedNow = new Date(2026, 4, 15, 10, 0, 0); // 2026-05-15 local
    expect(expandReportParamTemplate("{{today}}", fixedNow)).toBe("2026-05-15");
    expect(expandReportParamTemplate("{{month_start}}", fixedNow)).toBe("2026-05-01");
    expect(expandReportParamTemplate("{{month_end}}", fixedNow)).toBe("2026-05-31");
    expect(expandReportParamTemplate("{{year_start}}", fixedNow)).toBe("2026-01-01");
    const defaults = resolveReportParamDefaults(
      [
        { key: "from", label: "From", type: "date", defaultValue: "{{month_start}}" },
        { key: "to", label: "To", type: "date", defaultValue: "{{today}}" },
      ],
      fixedNow,
    );
    expect(defaults).toEqual({ from: "2026-05-01", to: "2026-05-15" });
  });

  test("ReportStudioModal supports quoted row-expression aggregates, helper functions, subtree & !isBackingList", () => {
    const root = makeNode({ id: 10, title: "Workspace" });
    const sub = makeNode({ id: 11, title: "Subpage", parent_id: 10 });
    const row1 = makeNode({ id: 12, title: "W1", parent_id: 11, props: { Hours: 2, Rate: 100 } });
    const row2 = makeNode({ id: 13, title: "W2", parent_id: 11, props: { Hours: 3, Rate: 50 } });
    const backing = makeNode({
      id: 14,
      title: "Backing",
      parent_id: 11,
      props: { _backing_list: "true", Hours: 99, Rate: 99 },
    });
    const colBlk = makeBlock({
      id: 50,
      container_id: 10,
      config_dcf: 'scope = "subtree"\n',
    });

    const scoped = resolveCollectionNodesMobile(colBlk, [root, sub, row1, row2, backing], [colBlk]);
    expect(scoped.map((n) => n.id)).toEqual([11, 12, 13]);

    const filtered = resolveSourceRows(
      { key: "work", collectionBlockId: 50, filterScript: "Hours >= 2" },
      root,
      [root, sub, row1, row2, backing],
      [colBlk],
      {},
    );
    expect(filtered.error).toBeUndefined();
    expect(filtered.rows.map((r) => r.id)).toEqual([12, 13]);

    const sourcesByName = { work: filtered.rows };
    const rSum = evalExpression('sum("work", "Hours * Rate")', {}, sourcesByName, undefined, "$");
    expect(rSum).toEqual({ ok: true, value: 350 });
    expect(
      evalExpression('currency(sum("work", "Hours * Rate"))', {}, sourcesByName, undefined, "$"),
    ).toEqual({ ok: true, value: "$350.00" });
    expect(evalExpression("fixed(3.14159, 2)", {}, sourcesByName)).toEqual({
      ok: true,
      value: "3.14",
    });
    expect(evalExpression("percent(25.6)", {}, sourcesByName)).toEqual({
      ok: true,
      value: "25.6%",
    });
    expect(evalExpression('coalesce("", "fallback")', {}, sourcesByName)).toEqual({
      ok: true,
      value: "fallback",
    });
    const rToday = evalExpression("today()", {}, sourcesByName);
    expect(rToday.ok).toBe(true);
    if (rToday.ok) expect(String(rToday.value)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("Second-pass audit fixes: Markdown, Checklist, Search, Admin & Automations", () => {
  test("slugifyHeading handles underscores and non-ASCII Unicode consistently", () => {
    expect(slugifyHeading("api_v2")).toBe("apiv2");
    expect(slugifyHeading("Résumé & 日本語")).toBe("résumé-日本語");
  });

  test("checklist count/sort/clear keep indented subtasks attached and ignore inline triple backticks", () => {
    const md = [
      "Note with ```inline``` code",
      "- [x] Done parent",
      "  - [ ] Done child A",
      "  - [x] Done child B",
      "- [ ] Open parent",
      "  - [ ] Open child",
      "```md",
      "- [x] Inside fenced block",
      "```",
    ].join("\n");

    const stats = countMarkdownChecklist(md);
    expect(stats).toEqual({ total: 5, done: 2 });

    const sorted = sortMarkdownChecklist(md);
    const openIdx = sorted.indexOf("- [ ] Open parent");
    const openChildIdx = sorted.indexOf("  - [ ] Open child");
    const doneIdx = sorted.indexOf("- [x] Done parent");
    const doneChildIdx = sorted.indexOf("  - [ ] Done child A");
    expect(openIdx).toBeLessThan(openChildIdx);
    expect(openChildIdx).toBeLessThan(doneIdx);
    expect(doneIdx).toBeLessThan(doneChildIdx);
    expect(sorted).toContain("- [x] Inside fenced block");

    const cleared = clearCompletedMarkdownTasks(md);
    expect(cleared).not.toContain("- [x] Done parent");
    expect(cleared).not.toContain("Done child A");
    expect(cleared).toContain("- [ ] Open parent");
    expect(cleared).toContain("  - [ ] Open child");
    expect(cleared).toContain("- [x] Inside fenced block");
  });

  test("resolveResetLinkUrl, parseSearchQuery, and cleanTrigger handle edge cases", () => {
    expect(resolveResetLinkUrl("/?reset=tok123", "https://notes.example.com/")).toBe(
      "https://notes.example.com/?reset=tok123",
    );
    expect(resolveResetLinkUrl("https://other.example/?reset=1", "https://notes.example.com")).toBe(
      "https://other.example/?reset=1",
    );

    const parsed = parseSearchQuery("model:Task #urgent ship release");
    expect(parsed.modelFilters).toEqual(["task"]);
    expect(parsed.tagFilters).toEqual(["urgent"]);
    expect(parsed.freeText).toBe("ship release");
    expect(parsed.remoteQuery).toBe("ship release");

    const trig = cleanTrigger({
      kind: "connection_event",
      connection: "outlook",
      eventType: "email_received",
      runExisting: true,
    });
    expect(trig.runExisting).toBe(true);
  });
});
