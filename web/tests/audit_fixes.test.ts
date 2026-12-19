import { beforeAll, describe, expect, test } from "bun:test";
import { createRoot } from "solid-js";

beforeAll(() => {
  if (typeof globalThis.localStorage === "undefined") {
    const store = new Map<string, string>();
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      get length() { return store.size; },
      clear() { store.clear(); },
      getItem(k: string) { return store.has(k) ? store.get(k)! : null; },
      key(i: number) { return Array.from(store.keys())[i] ?? null; },
      removeItem(k: string) { store.delete(k); },
      setItem(k: string, v: string) { store.set(k, String(v)); },
    };
  }
  if (typeof globalThis.window === "undefined") {
    (globalThis as unknown as { window: typeof globalThis }).window = globalThis;
  }
});
import {
  computeBacklinks,
  getNodeTitleMap,
  HttpError,
  linkStructuralNodes,
  type ModelForm,
  type PageBlock,
  type TrackrClient,
  type TrackrNode,
} from "../src/api";
import { createBodySaveQueue } from "../src/app/bodySaveQueue";
import {
  clearAllOfflineEdits,
  flushOfflineEditsFor,
  loadOfflineEdits,
  queueOfflineBodyEdit,
  queueOfflineCreate,
  rewriteOfflineEditUrls,
} from "../src/app/offlineEdits";
import { estimateSnapshotBytes, setSnapshotUserScope, snapshotKeyFor } from "../src/app/vaultSnapshotCache";
import { createDiagramState } from "../src/diagram/diagramState";
import { csvCell } from "../src/exporting";
import { factsMatch } from "../src/filterEval";
import { evaluateExpr, isSafeRegexPattern } from "../src/formulas";
import { renderMathHtml } from "../src/mathRender";
import { classifyRichMediaUrl, parseStandaloneMediaLine } from "../src/mediaEmbeds";
import { encodeReportConfig, parseBulkImportText, parseReportBlock, type ReportDef } from "../src/reports";
import { evaluateStudioSpec } from "../src/reportStudio/evaluate";
import { REPORT_BROWSER_CSP, REPORT_STRICT_CSP, renderStudioHtml } from "../src/reportStudio/renderHtml";
import { defaultReportSpec, type ReportDocSpec } from "../src/reportStudio/spec";
import { isSafeEmbedPdfUrl, safeMediaUrl, safeUrl } from "../src/urlSafety";
import { parseCsvForCollection, parseMarkdownWithFrontmatter } from "../src/vaultTransfer";
import { enforceStrictPdfCsp } from "../scripts/render-report";

function makeNode(overrides: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "text",
    models: [],
    props: {},
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("WEB-SEC-01 & WEB-SEC-03: urlSafety and mediaEmbeds", () => {
  test("safeUrl rejects dangerous and protocol-relative schemes", () => {
    expect(safeUrl("javascript:alert(1)", false)).toBeNull();
    expect(safeUrl("  JaVa\tScRiPt:alert(1)", false)).toBeNull();
    expect(safeUrl("vbscript:msgbox(1)", false)).toBeNull();
    expect(safeUrl("data:text/html,<script>alert(1)</script>", false)).toBeNull();
    expect(safeUrl("data:text/html,<script>alert(1)</script>", true)).toBeNull();
    expect(safeUrl("file:///etc/passwd", false)).toBeNull();
    expect(safeUrl("//evil.example/payload.js", false)).toBeNull();
    expect(safeUrl("/\\evil.example/payload", false)).toBeNull();
    expect(safeUrl("", false)).toBeNull();

    expect(safeUrl("https://trackr.test/docs", false)).toBe("https://trackr.test/docs");
    expect(safeUrl("http://localhost:8080/page", false)).toBe("http://localhost:8080/page");
    expect(safeUrl("mailto:team@trackr.test", false)).toBe("mailto:team@trackr.test");
    expect(safeUrl("mailto:team@trackr.test", true)).toBeNull();
    expect(safeUrl("/api/v1/blobs/abc", false)).toBe("/api/v1/blobs/abc");
    expect(safeUrl("data:image/png;base64,AAAA", true)).toBe("data:image/png;base64,AAAA");
  });

  test("safeMediaUrl & isSafeEmbedPdfUrl enforce strict allowlists", () => {
    expect(safeMediaUrl("javascript:alert(1)", "pdf")).toBeNull();
    expect(safeMediaUrl("data:text/html,<h1>xss</h1>", "pdf")).toBeNull();
    expect(safeMediaUrl("data:application/pdf;base64,JVBERi0=", "pdf")).toBeNull();
    expect(safeMediaUrl("//evil.test/x.pdf", "pdf")).toBeNull();
    expect(safeMediaUrl("file:///tmp/x.pdf", "pdf")).toBeNull();

    expect(isSafeEmbedPdfUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeEmbedPdfUrl("data:text/html,<script>1</script>")).toBe(false);
    expect(isSafeEmbedPdfUrl("http://evil.example/doc.pdf")).toBe(false);
    expect(isSafeEmbedPdfUrl("/arbitrary/path.html")).toBe(false);

    expect(isSafeEmbedPdfUrl("/api/v1/blobs/abc123.pdf")).toBe(true);
    expect(isSafeEmbedPdfUrl("/v/personal/api/v1/blobs/abc123.pdf")).toBe(true);
    expect(isSafeEmbedPdfUrl("/api/v1/remote/blob?origin=x&path=/api/v1/blobs/abc")).toBe(true);
    expect(isSafeEmbedPdfUrl("blob:https://app.trackr.test/1234")).toBe(true);
    expect(isSafeEmbedPdfUrl("https://cdn.trackr.test/report.pdf")).toBe(true);
    expect(isSafeEmbedPdfUrl("http://127.0.0.1:4173/api/v1/blobs/abc")).toBe(true);
  });

  test("classifyRichMediaUrl never classifies unsafe URLs from alt text", () => {
    expect(classifyRichMediaUrl("javascript:alert(1)", "invoice.pdf")).toBeNull();
    expect(classifyRichMediaUrl("data:text/html,<svg onload=alert(1)>", "doc.pdf")).toBeNull();
    expect(classifyRichMediaUrl("javascript:alert(1)", "song.mp3")).toBeNull();
    expect(classifyRichMediaUrl("file:///etc/passwd", "clip.mp4")).toBeNull();

    expect(classifyRichMediaUrl("/api/v1/blobs/hash", "invoice.pdf")).toBe("pdf");
    expect(classifyRichMediaUrl("https://example.com/clip.mp4")).toBe("video");
    expect(parseStandaloneMediaLine("![doc.pdf](javascript:alert(1))")).toBeNull();
    expect(parseStandaloneMediaLine("![doc.pdf](/api/v1/blobs/abc)")?.kind).toBe("pdf");
  });
});

describe("WEB-SEC-02 & API-SEC-08: Report Studio HTML XSS & strict CSP", () => {
  test("parseReportBlock and renderStudioHtml strip injected CSS/HTML from spec enums and fontSize", () => {
    const maliciousSpec = {
      version: 2,
      params: [],
      sources: [{ id: "src_1", name: "items" }],
      style: {
        pageSize: "a4; } </style><script>alert(1)</script>" as unknown as "a4",
        orientation: 'portrait; } </style><img src=x onerror=alert(1)>' as unknown as "portrait",
        margins: "normal" as const,
        theme: "clean" as const,
        fontFamily: "sans" as const,
        fontSize: '10pt;}</style><script>alert(2)</script>' as unknown as number,
        accentColor: "#111; background:url(javascript:alert(3))",
        currencySymbol: "$",
        showPageNumbers: false,
      },
      blocks: [
        {
          id: "h1",
          kind: "header",
          title: "Report",
          align: 'left" onmouseover="alert(4)' as unknown as "left",
        },
        {
          id: "d1",
          kind: "divider",
          style: 'line"><script>alert(5)</script>' as unknown as "line",
        },
        {
          id: "t1",
          kind: "table",
          sourceId: "src_1",
          columns: [
            {
              id: "c1",
              label: "Name",
              mode: "field",
              field: "title",
              format: "text",
              align: 'left; background:red" onclick="alert(6)' as unknown as "left",
              summary: "none",
            },
          ],
        },
        {
          id: "i1",
          kind: "items",
          sourceId: "src_1",
          fields: "",
          showBody: false,
          layout: 'sections"><script>alert(7)</script>' as unknown as "sections",
        },
      ],
    } as unknown as ReportDocSpec;

    const block: PageBlock = {
      id: 9,
      workspace_id: 1,
      container_id: 1,
      kind: "report",
      config_dcf: encodeReportConfig({ name: "Test", kind: "html", docSpec: maliciousSpec }),
    };
    const parsed = parseReportBlock(block);
    expect(parsed).not.toBeNull();
    expect(parsed!.docSpec.style.pageSize).toBe("letter");
    expect(parsed!.docSpec.style.orientation).toBe("portrait");
    expect(parsed!.docSpec.style.fontSize).toBe(10);
    expect(parsed!.docSpec.style.accentColor).toBe("#1d4ed8");

    const page = makeNode({ id: 1, title: "Home" });
    const row = makeNode({ id: 2, parent_id: 1, title: "Item A" });
    const reportDef: ReportDef = {
      id: 9,
      containerId: 1,
      name: "Test",
      kind: "html",
      docSpec: maliciousSpec,
    };
    const ctx = evaluateStudioSpec(defaultReportSpec(), "Test", page, [page, row], []);
    // Call renderStudioHtml directly with the unsanitized maliciousSpec to verify defense-in-depth
    const rendered = renderStudioHtml(reportDef, maliciousSpec, page, ctx, "test");
    expect(rendered.content).not.toContain("<script>");
    expect(rendered.content).not.toContain("onerror=");
    expect(rendered.content).not.toContain("onmouseover=");
    expect(rendered.content).not.toContain("onclick=");
    expect(rendered.content).toContain(REPORT_BROWSER_CSP);

    const strictHtml = enforceStrictPdfCsp(rendered.content);
    expect(strictHtml).toContain(REPORT_STRICT_CSP);
    expect(strictHtml).not.toContain("https:");
  });
});

describe("WEB-SEC-06: Formula ReDoS, depth limits, and Math depth cap", () => {
  test("rejects catastrophic nested quantifiers and long regex patterns", () => {
    expect(isSafeRegexPattern("(a+)+")).toBe(false);
    expect(isSafeRegexPattern("((a+))+")).toBe(false);
    expect(isSafeRegexPattern("([a-z]+)*")).toBe(false);
    expect(isSafeRegexPattern("(a{1,5}){2,}")).toBe(false);
    expect(isSafeRegexPattern("a".repeat(300))).toBe(false);

    expect(isSafeRegexPattern("^INV-\\d{4}-[A-Z]+$")).toBe(true);
    expect(isSafeRegexPattern("(open|closed)+")).toBe(true);
    expect(isSafeRegexPattern("[a+]+")).toBe(true);

    const res = evaluateExpr('matches("aaaaaaaaaaaaaaaaaaaaaaaaaaaa!", "(a+)+$")', {
      resolveVar: () => null,
    });
    expect(res).toEqual({ ok: true, value: false });
  });

  test("caps expression nesting depth and math recursion depth", () => {
    const deepExpr = "(".repeat(80) + "1" + ")".repeat(80);
    const res = evaluateExpr(deepExpr, { resolveVar: () => null });
    expect(res.ok).toBe(false);

    const deepMath = "\\frac{".repeat(100) + "1" + "}{2}".repeat(100);
    const html = renderMathHtml(deepMath);
    expect(html.length).toBeGreaterThan(0);
    expect(html).not.toContain("<script");
  });
});

describe("WEB-SEC-07: CSV formula injection", () => {
  test("neutralizes formula-leading characters while preserving negative numbers", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    expect(csvCell("-cmd|' /C calc'!A0")).toBe("'-cmd|' /C calc'!A0");
    expect(csvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(csvCell("\t=1+1")).toBe("'\t=1+1");
    expect(csvCell("\r=1+1")).toBe(`"'\r=1+1"`);

    expect(csvCell("-42")).toBe("-42");
    expect(csvCell("-12.34")).toBe("-12.34");
    expect(csvCell("hello")).toBe("hello");
    expect(csvCell("a,b")).toBe('"a,b"');
  });
});

describe("WEB-SEC-08: Prototype safety in filterEval, importers, and report evaluate", () => {
  test("filterEval ignores Object.prototype properties", () => {
    const facts = {
      id: 1,
      title: "Task",
      props: { status: "open" },
      updated_at: "2026-01-01T00:00:00Z",
    };
    const clock = { now: Math.floor(Date.parse("2026-01-02T00:00:00Z") / 1000), offset: () => 0 };
    expect(factsMatch(facts, [{ field: "toString", op: "is_not_empty", value: "" }], clock)).toBe(false);
    expect(factsMatch(facts, [{ field: "constructor", op: "is_not_empty", value: "" }], clock)).toBe(false);
    expect(factsMatch(facts, [{ field: "toString", op: "is_empty", value: "" }], clock)).toBe(true);
    expect(factsMatch(facts, [{ field: "status", op: "is", value: "open" }], clock)).toBe(true);
  });

  test("CSV, JSON, and YAML importers strip __proto__, constructor, prototype", () => {
    const csvRes = parseCsvForCollection("title,__proto__,constructor,prototype,status\nAlpha,bad,bad,bad,ok");
    expect(csvRes.rows).toHaveLength(1);
    expect(Object.keys(csvRes.rows[0].props)).toEqual(["status"]);

    const bulkJson = parseBulkImportText('[{"title":"Beta","__proto__":"bad","constructor":"bad","ok":1}]');
    expect(bulkJson).toHaveLength(1);
    expect(Object.keys(bulkJson[0].props)).toEqual(["ok"]);

    const md = parseMarkdownWithFrontmatter("---\ntitle: Gamma\nconstructor: bad\nprototype: bad\nstatus: live\n---\nHello");
    expect(md).toHaveLength(1);
    expect(Object.keys(md[0].props)).toEqual(["status"]);
  });
});

describe("WEB-BUG-01: offlineEdits retention on 401/503, updatedAt guard, and URL rewrite", () => {
  test("retains queued edits on 401 and 503, only drops on permanent 4xx", async () => {
    clearAllOfflineEdits();
    const url = "https://vault.test";
    queueOfflineBodyEdit(url, 1, 42, "unsaved draft");

    const client401 = {
      updateNode: async () => {
        throw new HttpError("Unauthorized", 401);
      },
    } as unknown as TrackrClient;

    await flushOfflineEditsFor(url, 1, client401, () => {});
    expect(loadOfflineEdits()).toHaveLength(1);

    const client503 = {
      updateNode: async () => {
        throw new HttpError("Service Unavailable", 503);
      },
    } as unknown as TrackrClient;

    await flushOfflineEditsFor(url, 1, client503, () => {});
    expect(loadOfflineEdits()).toHaveLength(1);

    const client404 = {
      updateNode: async () => {
        throw new HttpError("Not Found", 404);
      },
    } as unknown as TrackrClient;

    await flushOfflineEditsFor(url, 1, client404, () => {});
    expect(loadOfflineEdits()).toHaveLength(0);
    clearAllOfflineEdits();
  });

  test("preserves concurrent edit typed while flush is in flight and single-flights creates", async () => {
    clearAllOfflineEdits();
    const url = "https://vault.test";
    queueOfflineCreate(url, 1, -1, { parent_id: null, title: "Offline Note" });
    queueOfflineBodyEdit(url, 1, 77, "v1");

    let createCalls = 0;
    const fakeClient = {
      createNode: async () => {
        createCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return makeNode({ id: 500, title: "Offline Note" });
      },
      updateNode: async (_ws: number, _id: number, patch: { body_md?: string }) => {
        // Simulate a newer edit landing while v1 is in flight
        if (patch.body_md === "v1") {
          await new Promise((r) => setTimeout(r, 10));
          queueOfflineBodyEdit(url, 1, 77, "v2");
        }
        return makeNode({ id: 77, title: "N", body_md: patch.body_md ?? "" });
      },
    } as unknown as TrackrClient;

    // Two concurrent flushes must not duplicate createNode
    await Promise.all([
      flushOfflineEditsFor(url, 1, fakeClient, () => {}),
      flushOfflineEditsFor(url, 1, fakeClient, () => {}),
    ]);
    expect(createCalls).toBe(1);
    const remaining = loadOfflineEdits();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].body_md).toBe("v2");

    // rewriteOfflineEditUrls keeps cache coherent
    queueOfflineBodyEdit(url, 1, 88, "![img](trackr-offline://att_1)");
    expect(rewriteOfflineEditUrls(url, 1, "trackr-offline://att_1", "/api/v1/blobs/real")).toBe(true);
    expect(loadOfflineEdits().find((e) => e.nodeId === 88)?.body_md).toBe("![img](/api/v1/blobs/real)");
    clearAllOfflineEdits();
  });
});

describe("WEB-BUG-02: Canvas diagram switch flushes against source node, never destination", () => {
  test("syncFromProps flushes pending edit with previous nodeId", () => {
    createRoot((dispose) => {
      const saved: Array<{ targetNodeId: number; body: string }> = [];
      let currentNodeId = 10;
      const state = createDiagramState({
        nodeId: () => currentNodeId,
        bodyMd: () => '{"nodes":[],"edges":[]}',
        allNodes: () => [],
        onSaveBody: (body, targetNodeId) => {
          saved.push({ targetNodeId, body });
        },
      });

      // Edit Page 10 (schedules 240ms debounced save)
      state.commitDoc({
        nodes: [{ id: "c1", type: "text", text: "Page 10 card", x: 0, y: 0, width: 200, height: 100 }],
        edges: [],
      });

      // Immediately switch to Page 20 before debounce fires
      currentNodeId = 20;
      state.syncFromProps(20, '{"nodes":[],"edges":[]}');

      expect(saved).toHaveLength(1);
      expect(saved[0].targetNodeId).toBe(10);
      expect(saved[0].body).toContain("Page 10 card");
      dispose();
    });
  });
});

describe("WEB-BUG-03: bodySaveQueue pumps newer pending edit immediately after failure", () => {
  test("does not sleep for retry delay when newer text arrived during a failed request", async () => {
    const sent: string[] = [];
    let sleepCalls = 0;
    let releaseFirst!: () => void;
    const queue = createBodySaveQueue<string>({
      onSaved: () => {},
      onError: () => {},
      retryDelaysMs: [5000],
      setTimer: (fn, ms) => {
        sleepCalls += 1;
        return setTimeout(fn, ms);
      },
    });

    const p1 = queue.save("v|1|1", "bad-v1", async (b) => {
      sent.push(b);
      await new Promise<void>((r) => {
        releaseFirst = r;
      });
      throw new Error("boom");
    });

    // Queue newer edit while first save is still in flight
    const p2 = queue.save("v|1|1", "good-v2", async (b) => {
      sent.push(b);
      return b;
    });

    releaseFirst();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBeNull();
    expect(r2).toBe("good-v2");
    expect(sent).toEqual(["bad-v1", "good-v2"]);
    expect(sleepCalls).toBe(0);
  });
});

describe("WEB-BUG-08 & WEB-PERF-01: multi-relation backlinks & structural cache reuse", () => {
  test("computeBacklinks parses comma and space separated multi-relation IDs and reuses structural cache", () => {
    const targetA = makeNode({ id: 12, title: "Alpha" });
    const targetB = makeNode({ id: 34, title: "Beta" });
    const linker = makeNode({
      id: 99,
      title: "Hub",
      models: ["Task"],
      props: { related: "12, 34", tags_ref: "34 12" },
      body_md: "Links to [[Alpha]]",
    });
    const makeRelField = (name: string) => ({
      name,
      widget: "relation" as const,
      relation_model: "any",
      dcf_type: "string",
      format: "",
      doc: "",
      required: false,
      default: "",
      min: "",
      max: "",
      choices: [],
    });
    const forms: Record<string, ModelForm> = {
      Task: {
        model: "Task",
        version: 1,
        fields: [makeRelField("related"), makeRelField("tags_ref")],
      },
    };
    const structural = [targetA, targetB, linker];
    const backlinksA = computeBacklinks(targetA, structural, forms);
    expect(backlinksA.filter((b) => b.via === "relation").map((b) => b.detail).sort()).toEqual([
      "Task.related",
      "Task.tags_ref",
    ]);
    expect(backlinksA.some((b) => b.via === "wikilink")).toBe(true);

    const backlinksB = computeBacklinks(targetB, structural, forms);
    expect(backlinksB.filter((b) => b.via === "relation")).toHaveLength(2);

    // Body-only autosave on targetA must reuse the cached title map
    const map1 = getNodeTitleMap(structural);
    const updatedTargetA = { ...targetA, body_md: "edited body" };
    const live = [updatedTargetA, targetB, linker];
    linkStructuralNodes(live, structural);
    const map2 = getNodeTitleMap(live);
    expect(map2).toBe(map1);
  });
});

describe("WEB-SEC-04 & WEB-PERF-03: snapshot key scoping & fast size estimation", () => {
  test("scopes snapshot keys by user and estimates bytes without JSON.stringify", () => {
    setSnapshotUserScope("Alice");
    expect(snapshotKeyFor("https://app.test", 1)).toBe("https://app.test::u:alice::1");
    setSnapshotUserScope("");
    expect(snapshotKeyFor("https://app.test", 1)).toBe("https://app.test::1");

    const bytes = estimateSnapshotBytes({
      workspace: { id: 1, slug: "main", name: "Main", settings_dcf: "", created_at: "2026-01-01T00:00:00Z" },
      serverWorkspaces: [],
      models: [],
      nodes: [makeNode({ id: 1, title: "Hello", body_md: "x".repeat(500) })],
      blocks: [],
      formsByModelId: {},
    });
    expect(bytes).toBeGreaterThan(1000);
  });
});
