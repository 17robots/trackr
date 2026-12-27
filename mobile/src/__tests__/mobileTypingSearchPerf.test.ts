// @ts-ignore -- bun:test types are provided by the Bun test runner at runtime
import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { TrackrNode } from "../types";

if (typeof (globalThis as Record<string, unknown>).__DEV__ === "undefined") {
  (globalThis as Record<string, unknown>).__DEV__ = false;
}

// In-memory VFS for local page snapshot tests (re-installed cleanly by syncEngine.test.ts when it runs)
const testDirs = new Set<string>(["/doc", "/cache"]);
const testFiles = new Map<string, string>();

function normPath(...parts: Array<string | { uri?: string; path?: string }>): string {
  const flat: string[] = [];
  for (const p of parts) {
    if (typeof p === "string") flat.push(p);
    else if (p && typeof p === "object") flat.push(p.path || p.uri || "");
  }
  return ("/" + flat.join("/")).replace(/\/+/g, "/").replace(/\/$/, "") || "/";
}

class TestMockFile {
  readonly path: string;
  readonly uri: string;
  constructor(...parts: Array<string | { uri?: string; path?: string }>) {
    this.path = normPath(...parts);
    this.uri = this.path;
  }
  get exists(): boolean {
    return testFiles.has(this.path);
  }
  write(content: string): void {
    testFiles.set(this.path, content);
  }
  writeSync(content: string): void {
    testFiles.set(this.path, content);
  }
  async text(): Promise<string> {
    const val = testFiles.get(this.path);
    if (val === undefined) throw new Error(`ENOENT: ${this.path}`);
    return val;
  }
  delete(): void {
    testFiles.delete(this.path);
  }
}

class TestMockDirectory {
  readonly path: string;
  readonly uri: string;
  constructor(...parts: Array<string | { uri?: string; path?: string }>) {
    this.path = normPath(...parts);
    this.uri = this.path;
  }
  get exists(): boolean {
    return testDirs.has(this.path);
  }
  create(): void {
    testDirs.add(this.path);
  }
  list(): Array<TestMockFile | TestMockDirectory> {
    return [];
  }
  delete(): void {
    testDirs.delete(this.path);
  }
}

mock.module("expo-file-system", () => ({
  Directory: TestMockDirectory,
  File: TestMockFile,
  Paths: { document: "/doc", cache: "/cache" },
}));

mock.module("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));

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
      stopAnimation() {}
      interpolate() {
        return 0;
      }
    },
    add: () => 0,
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

const {
  getCachedWikilinkAutocompleteIndex,
  queryWikilinkSuggestions,
} = await import("../PageScreen");
const {
  compileSearchRegexFilters,
  evaluateNodeSearch,
  parseSearchQuery,
  runVaultSearch,
  SEARCH_DEBOUNCE_MS,
  SEARCH_MAX_RESULTS,
} = await import("../SearchModal");
const {
  clearLocalSnapMetaCache,
  getLocalSnapMetaCacheSize,
  hashSnapshotText,
  loadLocalPageSnapshots,
  MAX_LOCAL_SNAP_META_ENTRIES,
  saveLocalPageSnapshot,
} = await import("../PageExtrasModals");

function makeNode(overrides: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "text",
    updated_at: "2026-12-26T00:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

describe("Mobile Typing & Search Performance Fixes", () => {
  beforeEach(() => {
    testFiles.clear();
    clearLocalSnapMetaCache();
  });

  test("wikilink autocomplete caches vault index and resolves titles, aliases, unresolved targets, headings & block IDs", () => {
    const notes: TrackrNode[] = [
      makeNode({
        id: 1,
        title: "Current Note",
        body_md: "Links to [[Future Idea]] and [[image.png]]",
      }),
      makeNode({
        id: 2,
        title: "Architecture Spec",
        props: { aliases: "Arch, System Design", related: "[[Future Idea]] and [[Roadmap Q4]]" },
        body_md: "# Overview\nDetails here ^blk1\n## Sync Engine\nBody text",
      }),
      makeNode({
        id: 3,
        title: "Trashed Page",
        props: { _trashed: true },
        body_md: "[[Should Ignore]]",
      }),
    ];

    const idx1 = getCachedWikilinkAutocompleteIndex(notes);
    const idx2 = getCachedWikilinkAutocompleteIndex(notes);
    // Exact same reference returned on repeat calls for unchanged vault array
    expect(idx1).toBe(idx2);
    expect(idx1.unresolved.map((u) => u.title)).toEqual(["Future Idea", "Roadmap Q4"]);

    // Title & alias match, excluding current note (id=1)
    const archSuggestions = queryWikilinkSuggestions(idx1, "arch", 1, "");
    expect(archSuggestions.map((s) => s.insertValue)).toEqual([
      "Architecture Spec",
      "Architecture Spec|Arch",
    ]);

    // Unresolved targets ordered by frequency (Future Idea has 2 refs, Roadmap Q4 has 1)
    const unresolvedHits = queryWikilinkSuggestions(idx1, "idea", 1, "");
    expect(unresolvedHits).toEqual([
      {
        key: "unres-future idea",
        title: "Future Idea",
        insertValue: "Future Idea",
        unresolved: true,
      },
    ]);

    // [[Page#Heading]] and [[Page#^block]] resolution via alias & title
    const headingHits = queryWikilinkSuggestions(idx1, "Arch#sync", 1, "");
    expect(headingHits).toEqual([
      { key: "hdg-Sync Engine", title: "#Sync Engine", insertValue: "Architecture Spec#Sync Engine" },
    ]);

    const blockHits = queryWikilinkSuggestions(idx1, "Architecture Spec#^blk", 1, "");
    expect(blockHits).toHaveLength(1);
    expect(blockHits[0].insertValue).toBe("Architecture Spec#^blk1");

    // Updating a single note creates a fresh index reflecting the edit while reusing unchanged nodes
    const updatedNotes = [
      notes[0],
      makeNode({
        ...notes[1],
        body_md: "Now links to [[Brand New Phantom]]",
      }),
    ];
    const idx3 = getCachedWikilinkAutocompleteIndex(updatedNotes);
    expect(idx3).not.toBe(idx1);
    expect(queryWikilinkSuggestions(idx3, "phantom", 1, "").map((s) => s.title)).toEqual([
      "Brand New Phantom",
    ]);
  });

  test("SearchModal hoists RegExp compilation outside per-node loop and caps broad queries", () => {
    expect(SEARCH_DEBOUNCE_MS).toBeGreaterThanOrEqual(100);
    expect(SEARCH_DEBOUNCE_MS).toBeLessThanOrEqual(200);
    expect(SEARCH_MAX_RESULTS).toBeGreaterThanOrEqual(100);
    expect(SEARCH_MAX_RESULTS).toBeLessThanOrEqual(200);

    const manyNodes: TrackrNode[] = Array.from({ length: 400 }, (_, i) =>
      makeNode({
        id: i + 1,
        title: `Alpha Note ${i + 1}`,
        body_md: `Ticket FIX-${i + 100} contains letter a`,
      }),
    );
    const byId = new Map(manyNodes.map((n) => [n.id, n]));

    // 1-letter query caps cleanly at maxResults and reports capped: true
    const broadParsed = parseSearchQuery("a");
    const broadOut = runVaultSearch({
      nodes: manyNodes,
      nodesById: byId,
      remoteResults: [],
      rawQuery: "a",
      parsed: broadParsed,
      tab: "all",
    });
    expect(broadOut.results).toHaveLength(SEARCH_MAX_RESULTS);
    expect(broadOut.capped).toBe(true);

    // Narrow query is not capped
    const narrowParsed = parseSearchQuery("FIX-399");
    const narrowOut = runVaultSearch({
      nodes: manyNodes,
      nodesById: byId,
      remoteResults: [],
      rawQuery: "FIX-399",
      parsed: narrowParsed,
      tab: "all",
    });
    expect(narrowOut.results).toHaveLength(1);
    expect(narrowOut.results[0].node.id).toBe(300);
    expect(narrowOut.capped).toBe(false);

    // Pre-compiled regexes strip stateful flags and work reliably across many nodes
    const regexParsed = parseSearchQuery("/FIX-\\d+/gi -/FIX-100/");
    const compiled = compileSearchRegexFilters(regexParsed.regexFilters);
    expect(compiled.positive).toHaveLength(1);
    expect(compiled.negated).toHaveLength(1);
    expect(compiled.positive[0].flags).not.toContain("g");
    expect(compiled.positive[0].flags).not.toContain("y");

    // Node 1 has FIX-100 (excluded by negated regex), nodes 2..10 match
    expect(evaluateNodeSearch(manyNodes[0], regexParsed, "", compiled)).toBeNull();
    const match2 = evaluateNodeSearch(manyNodes[1], regexParsed, "", compiled);
    expect(match2).not.toBeNull();
    expect(match2!.matches[0].text).toContain("FIX-101");

    const regexOut = runVaultSearch({
      nodes: manyNodes.slice(0, 20),
      nodesById: byId,
      remoteResults: [],
      rawQuery: "/FIX-\\d+/gi -/FIX-100/",
      parsed: regexParsed,
      tab: "all",
      maxResults: 50,
    });
    expect(regexOut.results).toHaveLength(19);
    expect(regexOut.capped).toBe(false);
  });

  test("lastLocalSnapMeta uses compact hashes, preserves auto-snapshot throttling, and bounds LRU size", async () => {
    const bigBodyA = "x".repeat(50_000) + "A";
    const bigBodyB = "x".repeat(50_000) + "B";
    const hashA = hashSnapshotText(bigBodyA);
    const hashB = hashSnapshotText(bigBodyB);
    expect(hashA.length).toBeLessThan(40);
    expect(hashA).not.toBe(hashB);

    // First auto-snapshot writes to disk
    const first = await saveLocalPageSnapshot("srv1", "main", 1, "Doc 1", "Initial body text");
    expect(first).toHaveLength(1);

    // Identical content immediately skipped
    const dup = await saveLocalPageSnapshot("srv1", "main", 1, "Doc 1", "Initial body text");
    expect(dup).toEqual([]);

    // Small edit (< 120 chars) within 45s interval skipped
    const smallEdit = await saveLocalPageSnapshot("srv1", "main", 1, "Doc 1", "Initial body text + tiny");
    expect(smallEdit).toEqual([]);

    // Large edit (>= 120 chars) persists immediately even within 45s
    const largeEdit = await saveLocalPageSnapshot(
      "srv1",
      "main",
      1,
      "Doc 1",
      "Initial body text " + "z".repeat(140),
    );
    expect(largeEdit).toHaveLength(2);
    const stored = await loadLocalPageSnapshots("srv1", "main", 1);
    expect(stored).toHaveLength(2);

    // Saving across many nodes/vaults keeps in-memory meta strictly bounded by MAX_LOCAL_SNAP_META_ENTRIES
    for (let i = 0; i < MAX_LOCAL_SNAP_META_ENTRIES + 30; i += 1) {
      await saveLocalPageSnapshot(i % 2 === 0 ? "srv1" : "srv2", "main", i + 100, `Note ${i}`, `Body ${i}`);
    }
    expect(getLocalSnapMetaCacheSize()).toBe(MAX_LOCAL_SNAP_META_ENTRIES);

    // Scoped clear removes only targeted server entries
    clearLocalSnapMetaCache("srv1");
    expect(getLocalSnapMetaCacheSize()).toBeLessThan(MAX_LOCAL_SNAP_META_ENTRIES);
    expect(getLocalSnapMetaCacheSize()).toBeGreaterThan(0);

    // Full clear empties cache completely
    clearLocalSnapMetaCache();
    expect(getLocalSnapMetaCacheSize()).toBe(0);
  });
});
