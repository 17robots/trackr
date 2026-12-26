// @ts-ignore -- bun:test types are provided by the Bun test runner at runtime
import { describe, expect, it } from "bun:test";
import {
  applySmartUrlPaste,
  continueListOnEnter,
  expandTemplateContent,
  extractHeadingSectionToNote,
  extractMarkdownSubpath,
  extractNestedTagTree,
  extractNoteBlocks,
  extractNoteHeadings,
  extractSelectionToNote,
  extractTemplatePrompts,
  extractUnresolvedLinks,
  formatDailyTitle,
  formatMonthlyTitle,
  formatWeeklyTitle,
  getAdjacentDailyTitles,
  getSlashFilterContext,
  getTagAutocompleteContext,
  indentLines,
  mergeNotesContent,
  mergeTemplateProperties,
  moveLines,
  parseAliases,
  parseDailyTitle,
  parseWikilinkTarget,
  rewriteIncomingWikilinks,
  toggleCheckboxLines,
  wrapSelectionMarkdown,
  insertCalloutAtCursor,
} from "./obsidianUtils";

describe("obsidianUtils — alias parsing", () => {
  it("parses arrays, comma-separated, JSON arrays, YAML bracket/dash lists, trims & dedupes", () => {
    expect(parseAliases(undefined)).toEqual([]);
    expect(parseAliases({ aliases: ["Alpha", " beta ", "ALPHA", ""] })).toEqual(["Alpha", "beta"]);
    expect(parseAliases({ aliases: "One, Two, one, 'Three'" })).toEqual(["One", "Two", "Three"]);
    expect(parseAliases({ aliases: '["Foo", "Bar", "foo"]' })).toEqual(["Foo", "Bar"]);
    expect(parseAliases({ aliases: "[YAML One, 'YAML Two']" })).toEqual(["YAML One", "YAML Two"]);
    expect(parseAliases({ aliases: "- First\n- Second\n- first" })).toEqual(["First", "Second"]);
    expect(parseAliases({ aliases: "Main", alias: "Secondary, main" })).toEqual(["Main", "Secondary"]);
  });
});

describe("obsidianUtils — wikilinks, subpath extraction, unresolved & rename rewriting", () => {
  it("splits Page#Heading|Alias, Page#^block, and #Heading cleanly without leaking heading into page", () => {
    expect(parseWikilinkTarget("Page#Heading|My Alias")).toEqual({
      page: "Page",
      subpath: "#Heading",
      alias: "My Alias",
      isBlock: false,
    });
    expect(parseWikilinkTarget("[[Roadmap#^blk-42|Key Block]]")).toEqual({
      page: "Roadmap",
      subpath: "#^blk-42",
      alias: "Key Block",
      isBlock: true,
    });
    expect(parseWikilinkTarget("#Local Section")).toEqual({
      page: "",
      subpath: "#Local Section",
      alias: "",
      isBlock: false,
    });
    expect(parseWikilinkTarget("![[Note#^abc]]")).toEqual({
      page: "Note",
      subpath: "#^abc",
      alias: "",
      isBlock: true,
    });
    expect(parseWikilinkTarget("Simple Page")).toEqual({
      page: "Simple Page",
      subpath: "",
      alias: "",
      isBlock: false,
    });
  });

  it("extracts headings and blocks while ignoring fenced code blocks", () => {
    const md = [
      "# Top Title",
      "Intro paragraph ^intro-1",
      "```md",
      "# Fake Heading Inside Code",
      "Fake block ^fake-blk",
      "```",
      "## Section Two",
      "- Task item ^task-9",
      "### Subheading",
    ].join("\n");

    const headings = extractNoteHeadings(md);
    expect(headings.map((h) => [h.level, h.text])).toEqual([
      [1, "Top Title"],
      [2, "Section Two"],
      [3, "Subheading"],
    ]);

    const blocks = extractNoteBlocks(md);
    expect(blocks.map((b) => [b.id, b.text])).toEqual([
      ["intro-1", "Intro paragraph"],
      ["task-9", "- Task item"],
    ]);
  });

  it("extracts heading sections and block subpaths from Markdown", () => {
    const md = [
      "# Overview",
      "Summary line.",
      "## Q2 Plan",
      "Ship mobile parity.",
      "### Details",
      "Detail item ^det-1",
      "## Q3 Plan",
      "Next quarter.",
    ].join("\n");

    const q2 = extractMarkdownSubpath(md, "#Q2 Plan");
    expect(q2).toContain("## Q2 Plan");
    expect(q2).toContain("### Details");
    expect(q2).not.toContain("## Q3 Plan");

    const blk = extractMarkdownSubpath(md, "#^det-1");
    expect(blk).toBe("Detail item");
  });

  it("extracts unresolved links ignoring existing titles, aliases, attachments, local headings, and code", () => {
    const nodes = [
      {
        id: 1,
        title: "Home",
        props: { aliases: ["Index", "Start"] },
        body: [
          "See [[Index]], [[Missing Page#Section|Display]], [[Missing Page]], [[#Local]],",
          "![[photo.png]], `[[Inline Code Link]]`",
          "```",
          "[[Fenced Link]]",
          "```",
          "And [[Another Ghost]]",
        ].join("\n"),
      },
      {
        id: 2,
        title: "Notes",
        body: "Back to [[Home]] and [[missing page]] again.",
      },
    ];

    const unresolved = extractUnresolvedLinks(nodes);
    expect(unresolved).toEqual([
      { title: "Missing Page", count: 3, sources: ["Home", "Notes"] },
      { title: "Another Ghost", count: 1, sources: ["Home"] },
    ]);
  });

  it("rewrites incoming wikilinks case-insensitively across variants while skipping code", () => {
    const body = [
      "Links: [[Old]], [[old|Display]], [[Old#Heading]], [[OLD#Heading|Nice]], [[Old#^blk]],",
      "Embeds: ![[Old]] and ![[old#Sec]].",
      "Other: [[Old Enough]] stays.",
      "Inline code `[[Old]]` stays.",
      "```md",
      "[[Old]] inside fence stays.",
      "```",
    ].join("\n");

    const res = rewriteIncomingWikilinks(body, "Old", "New Name");
    expect(res.changed).toBe(true);
    expect(res.body).toContain("[[New Name]]");
    expect(res.body).toContain("[[New Name|Display]]");
    expect(res.body).toContain("[[New Name#Heading]]");
    expect(res.body).toContain("[[New Name#Heading|Nice]]");
    expect(res.body).toContain("[[New Name#^blk]]");
    expect(res.body).toContain("![[New Name]]");
    expect(res.body).toContain("![[New Name#Sec]]");
    expect(res.body).toContain("[[Old Enough]] stays.");
    expect(res.body).toContain("`[[Old]]` stays.");
    expect(res.body).toContain("[[Old]] inside fence stays.");

    const noChange = rewriteIncomingWikilinks("Nothing here", "Old", "New");
    expect(noChange.changed).toBe(false);
    expect(noChange.body).toBe("Nothing here");
  });
});

describe("obsidianUtils — templates & frontmatter merging", () => {
  it("extracts {{prompt:...}} without colliding with date/time/yesterday/tomorrow tokens", () => {
    const tpl = [
      "---",
      "date: {{date:YYYY-MM-DD}}",
      "client: {{prompt:Client Name|Acme}}",
      "---",
      "# {{title}} ({{date:MMM D, YYYY}} at {{time:HH:mm}})",
      "Prev: {{yesterday:YYYY/MM/DD}} Next: {{tomorrow:YYYY/MM/DD}}",
      "Goal: {{prompt:Sprint Goal}}",
      "Repeat: {{prompt:client name|IgnoredDup}}",
    ].join("\n");

    expect(extractTemplatePrompts(tpl)).toEqual([
      { key: "client name", label: "Client Name", defaultValue: "Acme" },
      { key: "sprint goal", label: "Sprint Goal", defaultValue: "" },
    ]);
  });

  it("expands date/time/yesterday/tomorrow/title/prompts and extracts YAML frontmatter props", () => {
    const now = new Date(2026, 11, 26, 9, 5, 3); // Dec 26, 2026 09:05:03
    const tpl = [
      "---",
      "tags: [meeting, weekly]",
      "owner: {{prompt:Owner|Team}}",
      "created: {{date}}",
      "draft: true",
      "priority: 2",
      "---",
      "# {{title}}",
      "Date: {{date}} ({{date:MMMM D, YYYY}})",
      "Time: {{time}} ({{time:HH:mm:ss}})",
      "Yesterday: {{yesterday}} ({{yesterday:MMM DD}})",
      "Tomorrow: {{tomorrow}} ({{tomorrow:MMM DD}})",
      "Topic: {{prompt:Topic|General}}",
    ].join("\n");

    const expanded = expandTemplateContent(tpl, {
      title: "Sync Notes",
      now,
      promptValues: { owner: "Maya" },
    });

    expect(expanded.props).toEqual({
      tags: ["meeting", "weekly"],
      owner: "Maya",
      created: "2026-12-26",
      draft: true,
      priority: 2,
    });
    expect(expanded.body).toContain("# Sync Notes");
    expect(expanded.body).toContain("Date: 2026-12-26 (December 26, 2026)");
    expect(expanded.body).toContain("Time: 09:05 (09:05:03)");
    expect(expanded.body).toContain("Yesterday: 2026-12-25 (Dec 25)");
    expect(expanded.body).toContain("Tomorrow: 2026-12-27 (Dec 27)");
    expect(expanded.body).toContain("Topic: General");
  });

  it("merges template properties by unioning arrays and never clobbering existing values", () => {
    const merged = mergeTemplateProperties(
      {
        status: "In Progress",
        owner: "",
        tags: ["work", "Q4"],
      },
      {
        status: "Todo",
        owner: "Alex",
        tags: ["q4", "mobile"],
        aliases: ["Sprint"],
      },
    );

    expect(merged).toEqual({
      status: "In Progress",
      owner: "Alex",
      tags: ["work", "Q4", "mobile"],
      aliases: ["Sprint"],
    });
  });
});

describe("obsidianUtils — periodic notes", () => {
  it("formats, parses, and computes adjacent daily, weekly, and monthly titles", () => {
    const d = new Date(2026, 11, 26); // Sat Dec 26, 2026
    expect(formatDailyTitle(d)).toBe("2026-12-26");
    expect(formatMonthlyTitle(d)).toBe("2026-12");
    expect(formatWeeklyTitle(d)).toBe("2026-W52");

    const parsed = parseDailyTitle("2024-02-29");
    expect(parsed).not.toBeNull();
    expect(formatDailyTitle(parsed!)).toBe("2024-02-29");
    expect(parseDailyTitle("2026-02-29")).toBeNull(); // not a leap year
    expect(parseDailyTitle("2026-13-01")).toBeNull();
    expect(parseDailyTitle("not-a-date")).toBeNull();

    expect(getAdjacentDailyTitles("2026-01-01")).toEqual({
      yesterday: "2025-12-31",
      tomorrow: "2026-01-02",
    });
    expect(getAdjacentDailyTitles("2024-03-01")).toEqual({
      yesterday: "2024-02-29",
      tomorrow: "2024-03-02",
    });
    expect(getAdjacentDailyTitles("bad")).toBeNull();
  });
});

describe("obsidianUtils — note composer", () => {
  it("extracts selection to note and replaces with wikilink", () => {
    const body = "Intro\nImportant details here\nOutro";
    const start = body.indexOf("Important");
    const end = start + "Important details here".length;
    const res = extractSelectionToNote(body, start, end, "Deep Dive");
    expect(res.extractedBody).toBe("Important details here");
    expect(res.updatedSourceBody).toBe("Intro\n[[Deep Dive]]\nOutro");
  });

  it("extracts heading section to note respecting nested subheadings and code fences", () => {
    const body = [
      "# Main",
      "Top text",
      "## Architecture",
      "Overview",
      "### Details",
      "```",
      "## Not a real heading",
      "```",
      "## Next Section",
      "Keep me",
    ].join("\n");

    const res = extractHeadingSectionToNote(body, 2);
    expect(res).not.toBeNull();
    expect(res!.title).toBe("Architecture");
    expect(res!.extractedBody).toContain("Overview");
    expect(res!.extractedBody).toContain("### Details");
    expect(res!.extractedBody).toContain("## Not a real heading");
    expect(res!.extractedBody).not.toContain("## Next Section");
    expect(res!.updatedSourceBody).toContain("[[Architecture]]");
    expect(res!.updatedSourceBody).toContain("## Next Section\nKeep me");

    expect(extractHeadingSectionToNote(body, 1)).toBeNull();
  });

  it("merges source note cleanly into target note", () => {
    expect(mergeNotesContent("Meeting Notes", "Action items", "# Project Hub")).toBe(
      "# Project Hub\n\n## Meeting Notes\n\nAction items",
    );
    expect(mergeNotesContent("Empty Target", "Body", "")).toBe("## Empty Target\n\nBody");
  });
});

describe("obsidianUtils — smart mobile editor transforms", () => {
  it("continues bullet, checkbox, and numbered lists on enter and exits empty markers", () => {
    const bullet = continueListOnEnter("  - First item", "  - First item".length);
    expect(bullet).toEqual({ text: "  - First item\n  - ", cursor: "  - First item\n  - ".length });

    const doneTask = continueListOnEnter("- [x] Finished", "- [x] Finished".length);
    expect(doneTask).toEqual({
      text: "- [x] Finished\n- [ ] ",
      cursor: "- [x] Finished\n- [ ] ".length,
    });

    const numbered = continueListOnEnter("1. Step one", "1. Step one".length);
    expect(numbered).toEqual({ text: "1. Step one\n2. ", cursor: "1. Step one\n2. ".length });

    const exitBullet = continueListOnEnter("Keep\n  - ", "Keep\n  - ".length);
    expect(exitBullet).toEqual({ text: "Keep\n", cursor: 5 });

    const exitTask = continueListOnEnter("- [ ] ", "- [ ] ".length);
    expect(exitTask).toEqual({ text: "", cursor: 0 });

    expect(continueListOnEnter("Regular paragraph", 17)).toBeNull();
  });

  it("wraps selected text on smart URL paste and ignores non-URLs or empty selections", () => {
    const text = "Check Trackr docs now";
    const s = text.indexOf("Trackr docs");
    const e = s + "Trackr docs".length;
    const res = applySmartUrlPaste(text, s, e, "https://trackr.app/docs");
    expect(res?.text).toBe("Check [Trackr docs](https://trackr.app/docs) now");

    expect(applySmartUrlPaste(text, s, s, "https://trackr.app")).toBeNull();
    expect(applySmartUrlPaste(text, s, e, "not a url")).toBeNull();
  });

  it("indents, outdents, moves, and toggles checkboxes across lines", () => {
    const src = "Alpha\nBeta\nGamma";
    const ind = indentLines(src, 0, 10, "indent");
    expect(ind.text).toBe("  Alpha\n  Beta\nGamma");

    const out = indentLines(ind.text, ind.selStart, ind.selEnd, "outdent");
    expect(out.text).toBe(src);

    const movedUp = moveLines(src, 6, 10, "up");
    expect(movedUp.text).toBe("Beta\nAlpha\nGamma");

    const movedDown = moveLines(src, 6, 10, "down");
    expect(movedDown.text).toBe("Alpha\nGamma\nBeta");

    const checked = toggleCheckboxLines("- [ ] One\n- [x] Two\nThree", 0, 25);
    expect(checked.text).toBe("- [x] One\n- [ ] Two\n- [ ] Three");
  });

  it("wraps/unwraps selection markdown and inserts callouts cleanly", () => {
    const wrapped = wrapSelectionMarkdown("Hello world", 6, 11, "==");
    expect(wrapped.text).toBe("Hello ==world==");
    expect(wrapped.selStart).toBe(8);
    expect(wrapped.selEnd).toBe(13);

    const unwrapped = wrapSelectionMarkdown(wrapped.text, wrapped.selStart, wrapped.selEnd, "==");
    expect(unwrapped.text).toBe("Hello world");

    const callout = insertCalloutAtCursor("Intro", 5, "tip");
    expect(callout.text).toBe("Intro\n> [!tip]\n> ");
    expect(callout.cursor).toBe(callout.text.length);
  });

  it("detects #tag autocomplete and /slash filter contexts accurately", () => {
    expect(getTagAutocompleteContext("Work on #proj/mob", 17)).toEqual({
      query: "proj/mob",
      start: 8,
      end: 17,
    });
    expect(getTagAutocompleteContext("## Heading", 2)).toBeNull();
    expect(getTagAutocompleteContext("https://a.com#frag", 18)).toBeNull();

    expect(getSlashFilterContext("/cal", 4)).toEqual({ query: "cal", start: 0, end: 4 });
    expect(getSlashFilterContext("Hello /call", 11)).toEqual({ query: "call", start: 6, end: 11 });
    expect(getSlashFilterContext("https://site.com/cal", 20)).toBeNull();
  });

  it("extracts nested #parent/child tag tree across bodies and props skipping code", () => {
    const tree = extractNestedTagTree([
      {
        body: "Working on #work/mobile and #work/mobile again plus `#code/ignored`",
        props: { tags: ["#work/sync", "personal"] },
      },
      {
        body: "```\n#fenced/tag\n```\nShipping #work/mobile and #work",
      },
    ]);

    expect(tree).toEqual([
      {
        name: "personal",
        fullTag: "personal",
        count: 1,
        totalCount: 1,
        children: [],
      },
      {
        name: "work",
        fullTag: "work",
        count: 1,
        totalCount: 4,
        children: [
          { name: "mobile", fullTag: "work/mobile", count: 2, totalCount: 2, children: [] },
          { name: "sync", fullTag: "work/sync", count: 1, totalCount: 1, children: [] },
        ],
      },
    ]);
  });
});
