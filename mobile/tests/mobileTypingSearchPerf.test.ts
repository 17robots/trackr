import { beforeEach, describe, expect, test } from "bun:test";
import type { TrackrNode } from "../src/types";
import { resetMockVfs, setupMobileTestMocks } from "./setupMocks";

setupMobileTestMocks();

const {
  getCachedWikilinkAutocompleteIndex,
  queryWikilinkSuggestions,
} = await import("../src/PageScreen");
const {
  clearMobileBodyLowCache,
  compileSearchRegexFilters,
  evaluateNodeSearch,
  getMobileBodyLow,
  getMobileBodyLowCacheStats,
  MOBILE_BODY_LOW_CACHE_MAX_CHARS,
  MOBILE_BODY_LOW_CACHE_MAX_ENTRIES,
  parseSearchQuery,
  runVaultSearch,
  SEARCH_DEBOUNCE_MS,
  SEARCH_MAX_RESULTS,
} = await import("../src/SearchModal");
const {
  clearLocalSnapMetaCache,
  getLocalSnapMetaCacheSize,
  hashSnapshotText,
  loadLocalPageSnapshots,
  MAX_LOCAL_SNAP_META_ENTRIES,
  saveLocalPageSnapshot,
} = await import("../src/PageExtrasModals");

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
    resetMockVfs();
    clearLocalSnapMetaCache();
    clearMobileBodyLowCache();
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

  test("runVaultSearch preserves conceptual hits and server ranking in hybrid and semantic modes", () => {
    const exact = makeNode({ id: 1, title: "Budget Forecast", body_md: "Budget forecast notes" });
    const conceptual = makeNode({
      id: 2,
      title: "Q3 Financial Projections",
      body_md: "Revenue outlook and runway estimate",
    });
    const nodes = [exact, conceptual];
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const parsed = parseSearchQuery("budget forecast");

    const hybrid = runVaultSearch({
      nodes,
      nodesById: byId,
      remoteResults: [conceptual, exact],
      rawQuery: "budget forecast",
      parsed,
      tab: "all",
      searchMode: "hybrid",
    });
    expect(hybrid.results.map((r) => r.node.id)).toEqual([2, 1]);
    expect(hybrid.results[0].semanticMatch).toBe(true);
    expect(hybrid.results[0].semanticExcerpt).toContain("Revenue outlook");
    expect(hybrid.results[1].semanticMatch).toBeUndefined();

    const semantic = runVaultSearch({
      nodes,
      nodesById: byId,
      remoteResults: [conceptual],
      rawQuery: "budget forecast",
      parsed,
      tab: "all",
      searchMode: "semantic",
    });
    expect(semantic.results.map((r) => r.node.id)).toEqual([2]);
    expect(semantic.results[0].semanticMatch).toBe(true);
  });

  test("SearchModal bodyLow LRU cache enforces char and entry caps while preserving 100% search parity", () => {
    // 1. Char-budget cap: inserting >5 MB of bodies evicts oldest entries and never exceeds 4M chars
    const chunkBody = (idx: number) => `Body_${idx}_` + "A".repeat(10_000);
    for (let i = 0; i < 520; i += 1) {
      const low = getMobileBodyLow(chunkBody(i));
      expect(low.startsWith(`body_${i}_aaa`)).toBe(true);
    }
    const statsAfterCharOverflow = getMobileBodyLowCacheStats();
    expect(statsAfterCharOverflow.chars).toBeLessThanOrEqual(MOBILE_BODY_LOW_CACHE_MAX_CHARS);
    expect(statsAfterCharOverflow.entries).toBeLessThan(520);
    expect(statsAfterCharOverflow.entries).toBeGreaterThan(350);

    // 2. Oversized single body (>256 KB) still lowercases accurately without evicting existing entries
    const beforeHuge = getMobileBodyLowCacheStats();
    const hugeBody = "BIG_" + "Z".repeat(300 * 1024);
    expect(getMobileBodyLow(hugeBody).startsWith("big_zzz")).toBe(true);
    expect(getMobileBodyLowCacheStats()).toEqual(beforeHuge);

    // 3. populateCache=false does not mutate cache stats
    expect(getMobileBodyLow("Uncached_Token_123", false)).toBe("uncached_token_123");
    expect(getMobileBodyLowCacheStats()).toEqual(beforeHuge);

    // 4. Entry-count cap: inserting >MOBILE_BODY_LOW_CACHE_MAX_ENTRIES small bodies stays capped
    clearMobileBodyLowCache();
    for (let i = 0; i < MOBILE_BODY_LOW_CACHE_MAX_ENTRIES + 250; i += 1) {
      expect(getMobileBodyLow(`SmallNote_${i}`)).toBe(`smallnote_${i}`);
    }
    const statsAfterEntryOverflow = getMobileBodyLowCacheStats();
    expect(statsAfterEntryOverflow.entries).toBe(MOBILE_BODY_LOW_CACHE_MAX_ENTRIES);
    expect(statsAfterEntryOverflow.chars).toBeLessThanOrEqual(MOBILE_BODY_LOW_CACHE_MAX_CHARS);

    // 5. Full search parity on >500-node vault with large bodies (>5 MB total) + edge cases
    clearMobileBodyLowCache();
    const largePad = "Filler paragraph text with MixedCase words. ".repeat(180); // ~8.2 KB per node
    const longHashes = Array.from({ length: 45 }, (_, k) => `#longtag_${k}_abcdefghij`).join(" ");
    const vault: TrackrNode[] = [];
    for (let i = 1; i <= 650; i += 1) {
      let body = `Doc ${i} ${largePad}`;
      let props: TrackrNode["props"] = { status: i % 2 === 0 ? "draft" : "active" };
      let models: string[] = i % 3 === 0 ? ["Spec"] : ["Note"];
      if (i === 101) {
        body = `HyperEngine note with #Eng/Perf and foo#BarTag plus #MyTag!\n- [ ] Ship cache fix\n${largePad}`;
        props = { tags: "core", aliases: "EngineAlias", status: "active" };
      } else if (i === 202) {
        body = `Long hash overflow ${longHashes} #OverflowNeedle\n${largePad}`;
      } else if (i === 303) {
        body = `Quoted tag test #multi word tag and Unicode \u0130stanbul \u212Aelvin\n${largePad}`;
      } else if (i === 404) {
        body = `Excluded draft note with HyperEngine #Eng/Perf\n${largePad}`;
        props = { status: "draft" };
      }
      vault.push(
        makeNode({
          id: i,
          parent_id: i === 101 ? 1 : null,
          title: i === 1 ? "RootFolder" : `VaultPage ${i}`,
          body_md: body,
          models,
          props,
        }),
      );
    }
    const vaultById = new Map(vault.map((n) => [n.id, n]));

    // Narrowing + negation + nested inline tag
    const res1 = runVaultSearch({
      nodes: vault,
      nodesById: vaultById,
      remoteResults: [],
      rawQuery: "hyperengine #eng/perf -draft",
      parsed: parseSearchQuery("hyperengine #eng/perf -draft"),
      tab: "all",
    });
    expect(res1.results.map((r) => r.node.id)).toEqual([101]);

    // Mid-word #BarTag and punctuation-adjacent #MyTag
    expect(
      runVaultSearch({
        nodes: vault,
        nodesById: vaultById,
        remoteResults: [],
        rawQuery: "#bartag #mytag",
        parsed: parseSearchQuery("#bartag #mytag"),
        tab: "all",
      }).results.map((r) => r.node.id),
    ).toEqual([101]);

    // >512-char hash-token fallback to getMobileBodyLow
    expect(
      runVaultSearch({
        nodes: vault,
        nodesById: vaultById,
        remoteResults: [],
        rawQuery: "#overflowneedle",
        parsed: parseSearchQuery("#overflowneedle"),
        tab: "all",
      }).results.map((r) => r.node.id),
    ).toEqual([202]);

    // Quoted whitespace tag + Unicode İ (U+0130) & K (U+212A) tokenization fallback
    expect(
      runVaultSearch({
        nodes: vault,
        nodesById: vaultById,
        remoteResults: [],
        rawQuery: 'tag:"multi word" kelvin',
        parsed: parseSearchQuery('tag:"multi word" kelvin'),
        tab: "all",
      }).results.map((r) => r.node.id),
    ).toEqual([303]);

    // Path + task-todo + model filters
    expect(
      runVaultSearch({
        nodes: vault,
        nodesById: vaultById,
        remoteResults: [],
        rawQuery: "path:RootFolder model:Note task-todo:cache",
        parsed: parseSearchQuery("path:RootFolder model:Note task-todo:cache"),
        tab: "all",
      }).results.map((r) => r.node.id),
    ).toEqual([101]);

    // Full-vault non-narrowing scan across >5 MB of bodies keeps bodyLow LRU strictly <= 4M chars
    const missRes = runVaultSearch({
      nodes: vault,
      nodesById: vaultById,
      remoteResults: [],
      rawQuery: "zz",
      parsed: parseSearchQuery("zz"),
      tab: "all",
    });
    expect(missRes.results).toEqual([]);
    const finalStats = getMobileBodyLowCacheStats();
    expect(finalStats.chars).toBeLessThanOrEqual(MOBILE_BODY_LOW_CACHE_MAX_CHARS);
    expect(finalStats.entries).toBeLessThanOrEqual(MOBILE_BODY_LOW_CACHE_MAX_ENTRIES);
  });
});
