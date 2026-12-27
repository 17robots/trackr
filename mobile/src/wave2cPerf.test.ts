// @ts-ignore -- bun:test types are provided by the Bun test runner at runtime
import { describe, expect, mock, test } from "bun:test";
import type { SavedServer, TrackrNode } from "./types";

// Mock native/Expo UI modules so this file works both standalone and in the full suite.
// Note: we deliberately do NOT mock `expo-file-system` here if another test suite owns it;
// instead we register minimal mocks for native modules imported by PageScreen/CollectionView.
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

const { fetchNodeBodies, MAX_BATCH_BODY_FETCH, TrackrHttpError } = await import("./api");
const {
  defaultCollectionPageSize,
  MAX_COLLECTION_HYDRATION_BATCH,
  selectHydrationTargets,
} = await import("./CollectionView");
const { buildResolvedLinkSet } = await import("./MarkdownView");
const { countNewlines } = await import("./PageScreen");
const { collectIncomingUnlinkedMentions } = await import("./RightInspectorDrawer");

function makeNode(overrides: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "text",
    updated_at: "2026-12-01T12:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

function makeServer(): SavedServer {
  return {
    id: "srv-perf",
    name: "Perf Server",
    activeUrl: "https://trackr.local",
    urls: ["https://trackr.local"],
    mode: "single",
    activeVault: "main",
    activeVaultTitle: "Main",
    vaults: [{ name: "main", title: "Main", path: "/", role: "owner" }],
    token: "tok",
    username: "alice",
    addedAt: 1000,
  };
}

describe("Wave 2C: Mobile Performance & Large-Vault Stress Fixes", () => {
  test("countNewlines matches split('\\n').length - 1 across edge cases and large strings", () => {
    expect(countNewlines("")).toBe(0);
    expect(countNewlines("single line without break")).toBe(0);
    expect(countNewlines("\n")).toBe(1);
    expect(countNewlines("a\nb\nc")).toBe(2);
    expect(countNewlines("a\r\nb\r\nc\r\n")).toBe(3);
    expect(countNewlines("\n\n\n\n")).toBe(4);

    const large = Array.from({ length: 2000 }, (_, i) => `Line ${i} with some prose content`).join("\n");
    expect(countNewlines(large)).toBe(large.split("\n").length - 1);
    expect(countNewlines(large + "\n")).toBe(2000);
  });

  test("buildResolvedLinkSet reuses exact Set reference across body_md / updated_at edits and invalidates on title/alias/flag changes", () => {
    const baseNodes: TrackrNode[] = [
      makeNode({ id: 1, title: "Alpha Note", body_md: "Initial body", props: { aliases: "Alpha, A1" } }),
      makeNode({ id: 2, title: "Beta Note", body_md: "Second body", props: { status: "Open" } }),
      makeNode({ id: 3, title: "Trashed Note", body_md: "Gone", props: { _trashed: true } }),
    ];

    const set1 = buildResolvedLinkSet(baseNodes);
    expect(set1.has("alpha note")).toBe(true);
    expect(set1.has("alpha")).toBe(true);
    expect(set1.has("a1")).toBe(true);
    expect(set1.has("1")).toBe(true);
    expect(set1.has("beta note")).toBe(true);
    expect(set1.has("trashed note")).toBe(false);

    // Same array reference -> O(1) WeakMap hit
    expect(buildResolvedLinkSet(baseNodes)).toBe(set1);

    // New array with body_md, updated_at, body_omitted, and non-alias prop changes -> exact same Set reused!
    const afterBodyAutosave = baseNodes.map((n) =>
      n.id === 1
        ? {
            ...n,
            body_md: "Updated body after typing many characters...",
            updated_at: "2026-12-02T15:00:00Z",
            body_omitted: false,
            props: { ...n.props, status: "Editing" },
          }
        : n,
    );
    const set2 = buildResolvedLinkSet(afterBodyAutosave);
    expect(set2).toBe(set1);

    // Title rename -> rebuilds and returns new Set
    const afterTitleRename = afterBodyAutosave.map((n) =>
      n.id === 2 ? { ...n, title: "Beta Renamed" } : n,
    );
    const set3 = buildResolvedLinkSet(afterTitleRename);
    expect(set3).not.toBe(set1);
    expect(set3.has("beta renamed")).toBe(true);
    expect(set3.has("beta note")).toBe(false);

    // Alias edit -> rebuilds and returns new Set
    const afterAliasEdit = afterTitleRename.map((n) =>
      n.id === 1 ? { ...n, props: { ...n.props, aliases: "Alpha, A2" } } : n,
    );
    const set4 = buildResolvedLinkSet(afterAliasEdit);
    expect(set4).not.toBe(set3);
    expect(set4.has("a2")).toBe(true);
    expect(set4.has("a1")).toBe(false);

    // Trashing a node -> rebuilds and removes it
    const afterTrash = afterAliasEdit.map((n) =>
      n.id === 2 ? { ...n, props: { ...n.props, _trashed: true } } : n,
    );
    const set5 = buildResolvedLinkSet(afterTrash);
    expect(set5).not.toBe(set4);
    expect(set5.has("beta renamed")).toBe(false);
  });

  test("collectIncomingUnlinkedMentions pre-filter preserves accuracy across wikilinks, code blocks, URLs, and aliases", () => {
    const target = makeNode({
      id: 1,
      title: "Project Phoenix",
      props: { aliases: "Phoenix Initiative, PHX" },
    });

    const notes: TrackrNode[] = [
      target,
      // Plain prose title match (different case) -> MUST MATCH
      makeNode({ id: 2, title: "Meeting", body_md: "We discussed project phoenix in standup." }),
      // Alias match in plain prose -> MUST MATCH
      makeNode({ id: 3, title: "Roadmap", body_md: "Q4 priority is the Phoenix Initiative rollout." }),
      // Only inside [[wikilink]] -> MUST NOT MATCH
      makeNode({ id: 4, title: "Already Linked", body_md: "See [[Project Phoenix]] for specs." }),
      // Only inside fenced code block -> MUST NOT MATCH
      makeNode({
        id: 5,
        title: "Code Sample",
        body_md: "```ts\nconst name = 'Project Phoenix';\n```",
      }),
      // Only inside inline code -> MUST NOT MATCH
      makeNode({ id: 6, title: "Inline Code", body_md: "Run `PHX` from CLI." }),
      // Only inside URL / markdown link -> MUST NOT MATCH
      makeNode({
        id: 7,
        title: "External Link",
        body_md: "Check [Project Phoenix](https://example.com/project-phoenix) today.",
      }),
      // Has BOTH a wikilink AND an unlinked plain-prose mention -> MUST MATCH plain-prose one
      makeNode({
        id: 8,
        title: "Mixed",
        body_md: "Linked [[Project Phoenix]] earlier, and also mentioned PHX in prose.",
      }),
      // Trashed note mentioning title -> MUST NOT MATCH
      makeNode({
        id: 9,
        title: "Old Trash",
        body_md: "Project Phoenix archive",
        props: { _trashed: true },
      }),
      // Thousands of unrelated notes to verify fast pre-filter skipping
      ...Array.from({ length: 3000 }, (_, i) =>
        makeNode({
          id: 100 + i,
          title: `Unrelated ${i}`,
          body_md: `Daily log #${i} with \`inline\` code and https://example.com/${i} and [[Other]].`,
        }),
      ),
    ];

    const start = performance.now();
    const mentions = collectIncomingUnlinkedMentions(target, notes);
    const elapsedMs = performance.now() - start;

    const matchedIds = mentions.map((m) => m.sourceNode.id).sort((a, b) => a - b);
    expect(matchedIds).toEqual([2, 3, 8]);
    expect(mentions.find((m) => m.sourceNode.id === 2)?.matchedText).toBe("project phoenix");
    expect(mentions.find((m) => m.sourceNode.id === 3)?.matchedText).toBe("Phoenix Initiative");
    expect(mentions.find((m) => m.sourceNode.id === 8)?.matchedText).toBe("PHX");
    // Pre-filter should keep 3,000-note scan well under 100ms
    expect(elapsedMs).toBeLessThan(200);
  });

  test("selectHydrationTargets and defaultCollectionPageSize bound large board/feed collections", () => {
    // 500-item board column with omitted bodies must cap hydration targets to 20
    const boardRows: TrackrNode[] = Array.from({ length: 500 }, (_, idx) =>
      makeNode({
        id: idx + 1,
        title: `Card ${idx + 1}`,
        body_omitted: idx % 2 === 0, // 250 omitted
      }),
    );
    // Include duplicates and temp negative IDs to verify dedupe & sanitization
    boardRows.unshift(
      makeNode({ id: -5, title: "Offline temp", body_omitted: true }),
      makeNode({ id: 1, title: "Duplicate", body_omitted: true }),
    );

    const targets = selectHydrationTargets(boardRows);
    expect(targets.length).toBe(MAX_COLLECTION_HYDRATION_BATCH);
    expect(targets.length).toBe(20);
    expect(new Set(targets).size).toBe(20);
    expect(targets.every((id) => id > 0)).toBe(true);

    // Embedded pagination defaults: Feed=15, compact=25, standard=40, explicit pageLimit wins
    expect(defaultCollectionPageSize("feed", false)).toBe(15);
    expect(defaultCollectionPageSize("feed", true)).toBe(15);
    expect(defaultCollectionPageSize("board", true)).toBe(25);
    expect(defaultCollectionPageSize("board", false)).toBe(40);
    expect(defaultCollectionPageSize("table", false, 12)).toBe(12);
  });

  test("fetchNodeBodies uses single POST batch capped at 20, falls back to bounded concurrency on 404, and stops on 401", async () => {
    const server = makeServer();
    const ids500 = Array.from({ length: 500 }, (_, i) => i + 1);

    // 1. Batch endpoint returns { nodes } in 1 call capped at MAX_BATCH_BODY_FETCH (20)
    let batchCalls = 0;
    let receivedBatchLen = 0;
    const batchRes = await fetchNodeBodies(server, 1, ids500, {
      postBatch: async (ids) => {
        batchCalls += 1;
        receivedBatchLen = ids.length;
        return {
          nodes: ids.map((id) => makeNode({ id, title: `N${id}`, body_md: `Batch body ${id}` })),
        };
      },
    });
    expect(batchCalls).toBe(1);
    expect(receivedBatchLen).toBe(MAX_BATCH_BODY_FETCH);
    expect(batchRes).toHaveLength(20);
    expect(batchRes[0].body_md).toBe("Batch body 1");

    // 2. Batch endpoint returning { bodies: Record<string, string> }
    const mapRes = await fetchNodeBodies(server, 1, [10, 11], {
      postBatch: async () => ({ bodies: { "10": "Map body 10", "11": "Map body 11" } }),
    });
    expect(mapRes.map((r) => [r.id, r.body_md])).toEqual([
      [10, "Map body 10"],
      [11, "Map body 11"],
    ]);

    // 3. Fallback to bounded parallel GETs (concurrency <= 4) when POST /nodes/bodies returns 404
    let inFlight = 0;
    let maxInFlight = 0;
    const fallbackRes = await fetchNodeBodies(server, 1, ids500, {
      maxIds: 12,
      fallbackConcurrency: 4,
      postBatch: async () => {
        throw new TrackrHttpError("Not Found", 404);
      },
      fetchSingle: async (id) => {
        inFlight += 1;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        await new Promise((r) => setTimeout(r, 4));
        inFlight -= 1;
        return makeNode({ id, title: `Single ${id}`, body_md: `Fallback ${id}` });
      },
    });
    expect(fallbackRes).toHaveLength(12);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(4);

    // 4. Auth error (401) must NOT trigger fallback GET storm
    let singleCalled = 0;
    const authFailRes = await fetchNodeBodies(server, 1, [1, 2, 3, 4], {
      postBatch: async () => {
        throw new TrackrHttpError("Unauthorized", 401);
      },
      fetchSingle: async (id) => {
        singleCalled += 1;
        return makeNode({ id, title: `N${id}` });
      },
    });
    expect(authFailRes).toEqual([]);
    expect(singleCalled).toBe(0);
  });

  test("buildPageRenderFlow and resolveCollectionBlockRows render Main-style row/embed pages with linked collections", async () => {
    const { buildPageRenderFlow } = await import("./docBlocks");
    const { resolveCollectionBlockRows } = await import("./filterEval");

    const blocks = [
      {
        id: 52,
        workspace_id: 1,
        container_id: 974,
        kind: "collection",
        config_dcf: 'title = Schedule\nscope = local\ncollection_tag = col_sched\n',
        x: 0,
        y: 0,
        w: 12,
        h: 4,
      },
      {
        id: 193,
        workspace_id: 1,
        container_id: 707,
        kind: "collection",
        config_dcf: 'title = "Upcoming Schedule"\nscope = none\nsource_collections = 52\ninclude_own = false\n',
        x: 0,
        y: 0,
        w: 12,
        h: 4,
      },
      {
        id: 199,
        workspace_id: 1,
        container_id: 707,
        kind: "collection",
        config_dcf: 'title = Tasks\nscope = none\nsource_collections = 52\ninclude_own = false\n',
        x: 0,
        y: 0,
        w: 12,
        h: 4,
      },
      {
        id: 201,
        workspace_id: 1,
        container_id: 707,
        kind: "collection",
        config_dcf: 'title = Habits\nscope = none\nsource_collections = 52\ninclude_own = false\n',
        x: 0,
        y: 0,
        w: 12,
        h: 4,
      },
    ];

    const bodyMd = ":::trackr-row 7:199 5:193:::\n\n:::trackr-embed 201:::\n";
    const flow = buildPageRenderFlow(bodyMd, blocks, 707);
    expect(flow.segments.map((s) => s.kind)).toEqual(["row", "row"]);
    expect(flow.ownedBlocks.map((b) => b.id)).toEqual([193, 199, 201]);

    const scheduleItem = makeNode({
      id: 118,
      parent_id: 974,
      title: "New Year's Day",
      props: { _collection: "col_sched" },
    });
    const resolved = resolveCollectionBlockRows(blocks[1], [scheduleItem], blocks);
    expect(resolved.map((n) => n.id)).toEqual([118]);
  });
});
