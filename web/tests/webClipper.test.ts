import { describe, expect, it } from "bun:test";
// @ts-expect-error plain-JS MV3 module without .d.ts
import clipperCore from "../../extensions/web-clipper/clipper_core.js";

const {
  appendMarkdown,
  buildClipMarkdown,
  buildDailyClipSection,
  buildNodeDeepLink,
  buildWorkspaceBootstrapUrl,
  collectTemplates,
  collectWorkspaceModels,
  detectServerMode,
  extractCollectionBlocks,
  extractTemplatesNodeId,
  filterDestinationPages,
  findDailyNoteNode,
  findDailyNotesParentNode,
  findDuplicateUrlNode,
  formatApiError,
  formatInlineTags,
  formatTagsProp,
  htmlToMarkdown,
  mergeTagsProps,
  normalizeUrlForMatch,
  parseDcfField,
  parseFlatDcf,
  parseTags,
  probeTrackrServer,
  resolveVaultApiPrefix,
  stripVaultPath,
  todayIsoDate,
} = clipperCore;

describe("Trackr Web Clipper core helpers", () => {
  describe("deep-link formatting", () => {
    it("formats single-vault deep links with #node/<id>", () => {
      expect(buildNodeDeepLink("http://127.0.0.1:7331", 42)).toBe("http://127.0.0.1:7331/#node/42");
      expect(buildNodeDeepLink("http://127.0.0.1:7331///", 42)).toBe(
        "http://127.0.0.1:7331/#node/42",
      );
    });

    it("formats multi-vault deep links without duplicating /v/<vault>", () => {
      expect(buildNodeDeepLink("http://127.0.0.1:7331", 42, "work")).toBe(
        "http://127.0.0.1:7331/v/work/#node/42",
      );
      expect(buildNodeDeepLink("http://127.0.0.1:7331/v/work", 42)).toBe(
        "http://127.0.0.1:7331/v/work/#node/42",
      );
      expect(buildNodeDeepLink("http://127.0.0.1:7331/v/work", 42, "/v/work")).toBe(
        "http://127.0.0.1:7331/v/work/#node/42",
      );
    });

    it("falls back to base URL when nodeId is missing or 0", () => {
      expect(buildNodeDeepLink("http://127.0.0.1:7331/", null)).toBe("http://127.0.0.1:7331");
      expect(buildNodeDeepLink("http://127.0.0.1:7331/", 0)).toBe("http://127.0.0.1:7331");
    });
  });

  describe("DCF parsing and templates_node_id extraction", () => {
    it("parses quoted, bare/unquoted, escaped, and commented DCF fields", () => {
      const dcf = [
        "// Workspace config",
        'title = "All Tasks"',
        "bare_title = All Tasks",
        'escaped = "Line 1\\n\\"Quoted\\"\\\\end"',
        "templates_node_id = 17",
      ].join("\n");

      const parsed = parseFlatDcf(dcf);
      expect(parsed.title).toBe("All Tasks");
      expect(parsed.bare_title).toBe("All Tasks");
      expect(parsed.escaped).toBe('Line 1\n"Quoted"\\end');
      expect(parsed.templates_node_id).toBe("17");
      expect(parseDcfField(dcf, "bare_title")).toBe("All Tasks");
      expect(parseDcfField(dcf, "missing")).toBe("");
    });

    it("extracts templates_node_id from both bare and quoted settings_dcf", () => {
      expect(extractTemplatesNodeId("templates_node_id = 42\npinned = 1,2")).toBe(42);
      expect(extractTemplatesNodeId('templates_node_id = "99"')).toBe(99);
      expect(extractTemplatesNodeId("templates_node_id = 0")).toBeNull();
      expect(extractTemplatesNodeId("templates_node_id = nope")).toBeNull();
      expect(extractTemplatesNodeId("")).toBeNull();
    });

    it("extracts collection block titles from both bare and quoted config_dcf", () => {
      const cols = extractCollectionBlocks([
        { id: 1, kind: "collection", container_id: 10, config_dcf: 'title = "Reading List"' },
        {
          id: 2,
          kind: "collection",
          container_id: 10,
          config_dcf: "title = All Tasks\nscope = global",
        },
        { id: 3, kind: "collection", container_id: 10, config_dcf: "scope = local" },
        { id: 4, kind: "embed", container_id: 10, config_dcf: 'title = "Ignored"' },
      ]);
      expect(cols).toEqual([
        { id: 1, title: "Reading List", containerId: 10 },
        { id: 2, title: "All Tasks", containerId: 10 },
        { id: 3, title: "Collection #3", containerId: 10 },
      ]);
    });
  });

  describe("Templates & Models v2 filtering and discovery", () => {
    const sampleNodes = [
      { id: 1, title: "Home", parent_id: null, props: {} },
      { id: 2, title: "Projects", parent_id: null, props: {} },
      { id: 10, title: "Templates", parent_id: null, props: {} },
      { id: 11, title: "Work", parent_id: 10, props: {} },
      { id: 12, title: "Meeting Notes", parent_id: 11, props: {} },
      { id: 13, title: "Article Summary", parent_id: 10, props: {} },
      { id: 14, title: "Trashed Template", parent_id: 10, props: { _trashed: "2026-12-01" } },
      { id: 20, title: "Legacy Template", parent_id: null, props: { _page_template: "true" } },
      { id: 21, title: "Trashed Page", parent_id: null, props: { _trashed: "true" } },
    ];

    it("excludes templates_node_id folder, its subtree, legacy templates, and trashed pages from destinations", () => {
      const dest = filterDestinationPages(sampleNodes, 10);
      expect(dest.map((n: { id: number }) => n.id)).toEqual([1, 2]);
    });

    it("discovers both v2 subtree templates (with group paths) and legacy _page_template pages", () => {
      const templates = collectTemplates(sampleNodes, 10);
      expect(templates).toEqual([
        {
          id: 13,
          title: "Article Summary",
          groupPath: "",
          label: "Article Summary",
          legacy: false,
        },
        { id: 20, title: "Legacy Template", groupPath: "", label: "Legacy Template", legacy: true },
        { id: 11, title: "Work", groupPath: "", label: "Work", legacy: false },
        {
          id: 12,
          title: "Meeting Notes",
          groupPath: "Work",
          label: "Work / Meeting Notes",
          legacy: false,
        },
      ]);
    });

    it("collects workspace-global models including namespaced models while skipping node-scoped models", () => {
      const models = collectWorkspaceModels([
        { id: 1, name: "work/task", scope_node_id: null },
        { id: 2, name: "bookmark" },
        { id: 3, name: "local_only", scope_node_id: 55 },
        { id: 4, name: "work/task", scope_node_id: null },
        { id: 5, name: "research/paper", scope_node_id: 0 },
      ]);
      expect(models).toEqual([
        { id: 2, name: "bookmark", label: "bookmark" },
        { id: 5, name: "research/paper", label: "research / paper" },
        { id: 1, name: "work/task", label: "work / task" },
      ]);
    });
  });

  describe("multi-vault API prefix resolution and probing", () => {
    it("strips /v/<vault> paths cleanly and resolves API prefixes", () => {
      expect(stripVaultPath("http://127.0.0.1:7331")).toEqual({
        originUrl: "http://127.0.0.1:7331",
        vaultId: null,
      });
      expect(stripVaultPath("http://127.0.0.1:7331/v/work/")).toEqual({
        originUrl: "http://127.0.0.1:7331",
        vaultId: "work",
      });
      expect(resolveVaultApiPrefix("http://127.0.0.1:7331", "work")).toBe(
        "http://127.0.0.1:7331/v/work",
      );
      expect(resolveVaultApiPrefix("http://127.0.0.1:7331/v/personal", "/v/work")).toBe(
        "http://127.0.0.1:7331/v/work",
      );
      expect(resolveVaultApiPrefix("http://127.0.0.1:7331", null)).toBe("http://127.0.0.1:7331");
      expect(buildWorkspaceBootstrapUrl("http://127.0.0.1:7331/v/work", 3)).toBe(
        "http://127.0.0.1:7331/v/work/api/v1/workspaces/3/bootstrap?include_bodies=0",
      );
      expect(buildWorkspaceBootstrapUrl("http://127.0.0.1:7331", null)).toBe(
        "http://127.0.0.1:7331/api/v1/bootstrap?include_bodies=0",
      );
    });

    it("detects single-vault and multi-vault server modes and honors URL / saved / default vault", () => {
      const single = detectServerMode({ version: "1.0", workspaces: [{ id: 1, name: "Main" }] });
      expect(single.multiVault).toBe(false);
      expect(single.vaults).toEqual([]);
      expect(single.selectedVaultId).toBeNull();

      const multiMeta = {
        mode: "vaults",
        default_vault: "personal",
        vaults: [
          { name: "work", title: "Work", path: "/v/work" },
          { name: "personal", title: "Personal", path: "/v/personal" },
        ],
      };
      expect(detectServerMode(multiMeta).selectedVaultId).toBe("personal");
      expect(detectServerMode(multiMeta, null, { savedVaultId: "work" }).selectedVaultId).toBe(
        "work",
      );
      expect(
        detectServerMode(multiMeta, null, { urlVaultId: "work", savedVaultId: "personal" })
          .selectedVaultId,
      ).toBe("work");
    });

    it("probes /api/v1/meta and falls back to /api/v1/vaults when vaults are omitted from meta", async () => {
      const calls: string[] = [];
      const mockFetch = async (url: string) => {
        calls.push(url);
        if (url.endsWith("/api/v1/meta")) {
          return new Response(JSON.stringify({ mode: "vaults", default_vault: "notes" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.endsWith("/api/v1/vaults")) {
          return new Response(
            JSON.stringify({
              vaults: [
                { name: "notes", title: "Notes", path: "/v/notes" },
                { name: "team", title: "Team", path: "/v/team" },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      };

      const probed = await probeTrackrServer("http://127.0.0.1:7331", {
        fetchImpl: mockFetch,
      });
      expect(calls).toEqual([
        "http://127.0.0.1:7331/api/v1/meta",
        "http://127.0.0.1:7331/api/v1/vaults",
      ]);
      expect(probed.multiVault).toBe(true);
      expect(probed.selectedVaultId).toBe("notes");
      expect(probed.apiPrefix).toBe("http://127.0.0.1:7331/v/notes");
    });
  });

  describe("HTML-to-Markdown conversion", () => {
    it("preserves headings, links (resolving relative URLs), bold, italic, and inline code", () => {
      const html = `
        <article>
          <h1>Deep Dive</h1>
          <p>Read the <a href="/docs/guide">Trackr <strong>Guide</strong></a> &amp; <em>tips</em> using <code>trackr serve</code>.</p>
          <p>Ignore <a href="javascript:alert(1)">unsafe link</a> safely.</p>
        </article>
      `;
      const md = htmlToMarkdown(html, "https://trackr.dev/blog/post");
      expect(md).toBe(
        [
          "# Deep Dive",
          "Read the [Trackr **Guide**](https://trackr.dev/docs/guide) & *tips* using `trackr serve`.",
          "Ignore unsafe link safely.",
        ].join("\n\n"),
      );
    });

    it("converts lists without duplicating <li><p> text and handles nested lists", () => {
      const html = `
        <ul>
          <li><p>First item with <a href="https://example.com">link</a></p></li>
          <li>
            <p>Parent item</p>
            <ol>
              <li><p>Child step one</p></li>
              <li><p>Child step two</p></li>
            </ol>
          </li>
        </ul>
      `;
      const md = htmlToMarkdown(html, "https://example.com");
      expect(md).toBe(
        [
          "- First item with [link](https://example.com)",
          "- Parent item",
          "  1. Child step one",
          "  2. Child step two",
        ].join("\n"),
      );
      expect(md.match(/First item/g)?.length).toBe(1);
      expect(md.match(/Parent item/g)?.length).toBe(1);
    });

    it("converts blockquotes, fenced code blocks with language, and strips scripts/styles", () => {
      const html = `
        <style>.hidden { display: none; }</style>
        <script>console.log("ignore me");</script>
        <blockquote>
          <p>Simplicity is prerequisite for reliability.</p>
        </blockquote>
        <pre><code class="language-ts">const ok = 1 &lt; 2 &amp;&amp; 3 &gt; 2;\nconsole.log(ok);</code></pre>
      `;
      const md = htmlToMarkdown(html);
      expect(md).toBe(
        [
          "> Simplicity is prerequisite for reliability.",
          "```ts\nconst ok = 1 < 2 && 3 > 2;\nconsole.log(ok);\n```",
        ].join("\n\n"),
      );
    });
  });

  describe("duplicate-URL matching", () => {
    it("normalizes trailing slashes, host casing, and default ports", () => {
      expect(normalizeUrlForMatch("HTTPS://Example.COM:443/posts/hello/")).toBe(
        "https://example.com/posts/hello",
      );
      expect(normalizeUrlForMatch("https://example.com/posts/hello")).toBe(
        "https://example.com/posts/hello",
      );
    });

    it("matches both URL and url props while skipping trashed and template nodes", () => {
      const nodes = [
        {
          id: 1,
          title: "Trashed Clip",
          parent_id: null,
          props: { URL: "https://example.com/a/", _trashed: "true" },
        },
        { id: 2, title: "Templates", parent_id: null, props: {} },
        { id: 3, title: "Clip Template", parent_id: 2, props: { URL: "https://example.com/a/" } },
        { id: 4, title: "Upper Prop", parent_id: null, props: { URL: "https://example.com/a/" } },
        { id: 5, title: "Lower Prop", parent_id: null, props: { url: "https://example.com/b" } },
      ];

      expect(findDuplicateUrlNode(nodes, "https://example.com/a", 2)?.id).toBe(4);
      expect(findDuplicateUrlNode(nodes, "https://example.com/b/", 2)?.id).toBe(5);
      expect(findDuplicateUrlNode(nodes, "https://example.com/c", 2)).toBeNull();
    });
  });

  describe("tags, daily notes, and error hints", () => {
    it("parses and formats comma/space separated #tags with case-insensitive deduplication", () => {
      const tags = parseTags("#ai, #dev reading-list,  #AI  ##notes ");
      expect(tags).toEqual(["ai", "dev", "reading-list", "notes"]);
      expect(formatTagsProp(tags)).toBe("ai, dev, reading-list, notes");
      expect(formatInlineTags(tags)).toBe("#ai #dev #reading-list #notes");
      expect(mergeTagsProps("ai, design", ["AI", "tooling"])).toBe("ai, design, tooling");
    });

    it("finds daily notes, daily note parent folder, and formats appended sections cleanly", () => {
      const today = todayIsoDate(new Date(2026, 11, 30));
      expect(today).toBe("2026-12-30");

      const nodes = [
        { id: 1, title: "Daily Notes", parent_id: null, props: {} },
        { id: 2, title: "2026-12-30", parent_id: 1, props: { date: "2026-12-30" } },
      ];
      expect(findDailyNotesParentNode(nodes, null)?.id).toBe(1);
      expect(findDailyNoteNode(nodes, "2026-12-30", null)?.id).toBe(2);
      expect(findDailyNoteNode(nodes, "2026-12-31", null)).toBeNull();

      const section = buildDailyClipSection({
        title: "Trackr Docs",
        url: "https://trackr.dev",
        notes: "Great overview.",
        tags: ["docs", "trackr"],
      });
      expect(section).toBe(
        "### [Trackr Docs](https://trackr.dev)\n\nGreat overview.\n\n#docs #trackr",
      );
      expect(appendMarkdown("# 2026-12-30\n", section)).toBe(
        "# 2026-12-30\n\n### [Trackr Docs](https://trackr.dev)\n\nGreat overview.\n\n#docs #trackr",
      );
      expect(buildClipMarkdown({ url: "https://trackr.dev", notes: "Notes" })).toBe(
        "Source: https://trackr.dev\n\nNotes",
      );
    });

    it("formats clear auth and connectivity error hints", () => {
      expect(formatApiError(401, "unauthorized", false)).toContain("tka_");
      expect(formatApiError(403, "forbidden", true)).toContain("permissions");
      expect(formatApiError(0, "Failed to fetch", false)).toContain("Server URL");
    });
  });
});
