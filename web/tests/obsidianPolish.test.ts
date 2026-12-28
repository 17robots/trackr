import { describe, expect, it } from "bun:test";
import { EditorSelection, EditorState, type Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  computeBacklinks,
  computeOutgoingUnlinkedMentions,
  linkOutgoingUnlinkedMentions,
  parseNodeAliases,
  type PageTemplate,
  type TrackrNode,
} from "../src/api";
import {
  indentListLine,
  outdentListLine,
  toggleCommentLine,
  toggleTaskLine,
  toggleWrapSelection,
} from "../src/editor/commands";
import {
  closeFoldAtCursor,
  computeHeadingFoldRange,
  computeListFoldRange,
  foldAll,
  foldLess,
  foldMore,
  getFoldedLineNumbers,
  headingFolding,
  loadFoldState,
  openFoldAtCursor,
  saveFoldState,
  toggleFoldAtCursor,
  unfoldAll,
} from "../src/editor/headingFold";
import {
  applyTemplatePromptValues,
  expandTemplateTokens,
  extractTemplatePrompts,
  formatObsidianDate,
  isObsidianDateFormat,
  resolveTemplateForSlashInsert,
} from "../src/editor/templateInsert";
import {
  isWikiImageTarget,
  parseWikiImageEmbed,
  parseWikiImageEmbedInner,
} from "../src/editor/transclusion";
import { ensureVimExCommands, VIM_EX_EVENT, type VimRuntime } from "../src/editor/vim";
import { hotkeyHint, hotkeyKeyCaps, saveCustomHotkeys } from "../src/hotkeys";
import { extractOutlineHeadings } from "../src/pageOutlineParser";
import {
  buildNestedTagTree,
  buildWorkspaceGraph,
  extractLocalSubgraph,
  extractUnresolvedLinks,
} from "../src/vaultGraph";
import {
  bookmarkMatchesKey,
  loadBookmarkFolders,
  loadReadableLineLength,
  loadRootBookmarks,
  saveBookmarkFolders,
  saveReadableLineLength,
  setStorageVault,
  toggleRootBookmark,
} from "../src/workspacePrefs";

function makeNode(
  id: number,
  title: string,
  body_md = "",
  props: Record<string, unknown> = {},
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md,
    props: props as TrackrNode["props"],
    models: [],
    view_mode: "live",
    updated_at: "2026-01-01T00:00:00Z",
  };
}

/** Headless EditorView harness backed by a real CodeMirror 6 EditorState. */
function makeMockView(
  doc: string,
  selection?: { anchor: number; head?: number },
  extensions: Extension = [],
) {
  let state = EditorState.create({
    doc,
    selection: selection
      ? EditorSelection.single(selection.anchor, selection.head ?? selection.anchor)
      : undefined,
    extensions,
  });
  const view = {
    get state() {
      return state;
    },
    dispatch(spec: Parameters<EditorState["update"]>[0]) {
      state = state.update(spec).state;
    },
    focus() {},
  } as unknown as EditorView;
  return view;
}

describe("Backlinks with aliases & outgoing unlinked mentions", () => {
  it("matches backlinks via node aliases and captures rich context snippets", () => {
    const target = makeNode(1, "Kubernetes", "", { aliases: "K8s, Kube" });
    const src1 = makeNode(
      2,
      "Infra Notes",
      "Intro line\nWe deploy all services to [[K8s]] in production.\nAlso check [[Kubernetes#Networking]] later.",
    );
    const src2 = makeNode(3, "Glossary", "Short alias [[Kube|the cluster]] rocks.");
    const src3 = makeNode(4, "Unrelated", "Nothing linked here.");
    const allNodes = [target, src1, src2, src3];

    const backlinks = computeBacklinks(target, allNodes, {});
    expect(backlinks.map((b) => b.node.id).sort()).toEqual([2, 3]);

    const fromInfra = backlinks.find((b) => b.node.id === 2)!;
    expect(fromInfra.snippet).toContain("[[K8s]]");
    expect(fromInfra.snippets?.length).toBe(2);
    expect(fromInfra.snippets?.[0].line).toBe(2);
    expect(fromInfra.snippets?.[1].line).toBe(3);

    const fromGlossary = backlinks.find((b) => b.node.id === 3)!;
    expect(fromGlossary.matchedTarget).toBe("Kube");
    expect(fromGlossary.snippet).toContain("[[Kube|the cluster]]");
  });

  it("parses aliases from strings, JSON arrays, JS arrays, and singular alias key", () => {
    expect(parseNodeAliases(makeNode(1, "A", "", { aliases: "One, Two; Three" }))).toEqual([
      "One",
      "Two",
      "Three",
    ]);
    expect(parseNodeAliases(makeNode(2, "B", "", { aliases: '["Alpha", "Beta"]' }))).toEqual([
      "Alpha",
      "Beta",
    ]);
    expect(parseNodeAliases(makeNode(3, "C", "", { alias: ["Gamma", "Delta"] }))).toEqual([
      "Gamma",
      "Delta",
    ]);
  });

  it("finds outgoing unlinked mentions while skipping frontmatter, code, links, and comments", () => {
    const k8s = makeNode(1, "Kubernetes", "", { aliases: "K8s" });
    const rust = makeNode(2, "Rust Lang");
    const current = makeNode(
      3,
      "Architecture",
      [
        "---",
        "summary: Kubernetes and Rust Lang in frontmatter",
        "---",
        "We use Kubernetes for orchestration and Rust Lang for core.",
        "Already linked [[Kubernetes]] and [Rust Lang](https://example.com).",
        "Inline `Kubernetes` and %% Rust Lang %% are ignored.",
        "```ts",
        "const x = 'Kubernetes';",
        "```",
        "And K8s scales nicely.",
      ].join("\n"),
    );

    const mentions = computeOutgoingUnlinkedMentions(current, [k8s, rust, current]);
    expect(mentions.map((m) => ({ target: m.targetNode.title, text: m.matchedText, line: m.line }))).toEqual([
      { target: "Kubernetes", text: "Kubernetes", line: 4 },
      { target: "Rust Lang", text: "Rust Lang", line: 4 },
      { target: "Kubernetes", text: "K8s", line: 10 },
    ]);

    const linkedAll = linkOutgoingUnlinkedMentions(current.body_md, mentions);
    expect(linkedAll).toContain("We use [[Kubernetes]] for orchestration and [[Rust Lang]] for core.");
    expect(linkedAll).toContain("And [[Kubernetes|K8s]] scales nicely.");
    // Frontmatter and code block untouched
    expect(linkedAll).toContain("summary: Kubernetes and Rust Lang in frontmatter");
    expect(linkedAll).toContain("const x = 'Kubernetes';");
  });
});

describe("vaultGraph alias resolution & unresolved links", () => {
  it("resolves aliases via parseNodeAliases and extracts unresolved phantom links", () => {
    const n1 = makeNode(1, "Design System", "See [[UI Kit]] and [[Future RFC]] and ![[shot.avif|300]].");
    const n2 = makeNode(2, "Component Library", "", { alias: "UI Kit" });
    const all = [n1, n2];

    const graph = buildWorkspaceGraph(all);
    expect(graph.edges.length).toBe(1);
    expect(graph.edges[0]).toEqual({ source: 1, target: 2, kind: "wikilink" });

    const unresolved = extractUnresolvedLinks(all);
    expect(unresolved.map((u) => u.target)).toEqual(["Future RFC"]);

    const withPhantoms = buildWorkspaceGraph(all, undefined, { includeUnresolved: true });
    const phantom = withPhantoms.vertices.find((v) => v.unresolved);
    expect(phantom?.title).toBe("Future RFC");
    expect(withPhantoms.edges.length).toBe(2);
  });
});

describe("Wiki-image embeds (![[img.png|300]])", () => {
  it("detects image extensions and parses width, height, alt, and URLs", () => {
    expect(isWikiImageTarget("img.png")).toBe(true);
    expect(isWikiImageTarget("photo.AVIF")).toBe(true);
    expect(isWikiImageTarget("icon.ico")).toBe(true);
    expect(isWikiImageTarget("Project Notes")).toBe(false);
    expect(isWikiImageTarget("#Heading.png")).toBe(false);

    expect(parseWikiImageEmbedInner("img.png")).toEqual({
      rawSrc: "img.png",
      src: "img.png",
      alt: "img.png",
      width: null,
      height: null,
    });
    expect(parseWikiImageEmbedInner("img.png|300")).toEqual({
      rawSrc: "img.png",
      src: "img.png",
      alt: "img.png",
      width: 300,
      height: null,
    });
    expect(parseWikiImageEmbedInner("img.png|300x200")).toEqual({
      rawSrc: "img.png",
      src: "img.png",
      alt: "img.png",
      width: 300,
      height: 200,
    });
    expect(parseWikiImageEmbedInner("path/to/photo.webp|Alt text|400")).toEqual({
      rawSrc: "path/to/photo.webp",
      src: "path/to/photo.webp",
      alt: "Alt text",
      width: 400,
      height: null,
    });
    expect(parseWikiImageEmbedInner("https://cdn.example.com/a.jpg?v=2|320")).toEqual({
      rawSrc: "https://cdn.example.com/a.jpg?v=2",
      src: "https://cdn.example.com/a.jpg?v=2",
      alt: "a.jpg",
      width: 320,
      height: null,
    });
    expect(parseWikiImageEmbed("/api/v1/blobs/abc.png", "300", "https://vault.local")).toEqual({
      rawSrc: "/api/v1/blobs/abc.png",
      src: "https://vault.local/api/v1/blobs/abc.png",
      alt: "abc.png",
      width: 300,
      height: null,
    });
    expect(parseWikiImageEmbed("/api/files/pic.svg", "300")).toEqual({
      rawSrc: "/api/files/pic.svg",
      src: "/api/files/pic.svg",
      alt: "pic.svg",
      width: 300,
      height: null,
    });
    expect(parseWikiImageEmbedInner("Daily Note|300")).toBeNull();
  });
});

describe("Obsidian template tokens without interactive prompt collision", () => {
  // Tuesday, March 5, 2026 at 14:07:09
  const fixedNow = new Date(2026, 2, 5, 14, 7, 9);

  it("formats all Obsidian date/time tokens accurately in a single pass", () => {
    expect(formatObsidianDate(fixedNow, "YYYY-MM-DD")).toBe("2026-03-05");
    expect(formatObsidianDate(fixedNow, "YY/M/D")).toBe("26/3/5");
    expect(formatObsidianDate(fixedNow, "dddd, MMMM D, YYYY")).toBe("Thursday, March 5, 2026");
    expect(formatObsidianDate(fixedNow, "ddd, MMM DD")).toBe("Thu, Mar 05");
    expect(formatObsidianDate(fixedNow, "HH:mm:ss")).toBe("14:07:09");
    expect(formatObsidianDate(fixedNow, "hh:mm A / h:mm a")).toBe("02:07 PM / 2:07 pm");
    expect(formatObsidianDate(fixedNow, "YYYY-MM-DD [at] HH:mm")).toBe("2026-03-05 at 14:07");
  });

  it("distinguishes date formats from interactive date prompts", () => {
    expect(isObsidianDateFormat("YYYY-MM-DD")).toBe(true);
    expect(isObsidianDateFormat("MMMM D, YYYY")).toBe(true);
    expect(isObsidianDateFormat("ddd, MMM D")).toBe(true);
    expect(isObsidianDateFormat("HH:mm")).toBe(true);
    expect(isObsidianDateFormat("Due Date")).toBe(false);
    expect(isObsidianDateFormat("Due Date|today")).toBe(false);
    expect(isObsidianDateFormat("Start Date")).toBe(false);
  });

  it("does not extract Obsidian date/time/yesterday/tomorrow format tokens as prompts", () => {
    const body = [
      "# {{title}}",
      "Date: {{date}} / {{date:MMMM D, YYYY}}",
      "Time: {{time}} / {{time:h:mm A}}",
      "Prev: {{yesterday}} / {{yesterday:MMM D}}",
      "Next: {{tomorrow}} / {{tomorrow:YYYY/MM/DD}}",
      "Owner: {{prompt:Owner|Alice}}",
      "Due: {{date:Due Date|today}}",
    ].join("\n");

    const prompts = extractTemplatePrompts({ body_md: body }, fixedNow);
    expect(prompts.map((p) => `${p.kind}:${p.label}`)).toEqual(["text:Owner", "date:Due Date"]);

    const expanded = applyTemplatePromptValues(
      body,
      { owner: "Bob", "due date": "2026-03-10" },
      { title: "Standup", now: fixedNow },
    );
    expect(expanded).toBe(
      [
        "# Standup",
        "Date: 2026-03-05 / March 5, 2026",
        "Time: 14:07 / 2:07 PM",
        "Prev: 2026-03-04 / Mar 4",
        "Next: 2026-03-06 / 2026/03/06",
        "Owner: Bob",
        "Due: 2026-03-10",
      ].join("\n"),
    );
  });

  it("expands tokens cleanly for /template slash insertion", () => {
    const tpl: PageTemplate = {
      id: "vault_1",
      nodeId: 99,
      name: "Daily Log",
      icon: "☀",
      body_md: "## {{title}} ({{date:YYYY-MM-DD}} {{time}})\nPrev: [[{{yesterday}}]] · Next: [[{{tomorrow}}]]",
    };
    const res = resolveTemplateForSlashInsert(tpl, { title: "Journal", now: fixedNow });
    expect(res.changed).toBe(true);
    expect(res.prompts).toEqual([]);
    expect(res.template.nodeId).toBeUndefined();
    expect(res.template.body_md).toBe(
      "## Journal (2026-03-05 14:07)\nPrev: [[2026-03-04]] · Next: [[2026-03-06]]",
    );
    expect(expandTemplateTokens("Hi {{time:HH:mm}}", { now: fixedNow })).toBe("Hi 14:07");
  });
});

describe("Editor commands: multi-line indent, task toggle, comment toggle, highlight wrap", () => {
  it("indents and outdents multi-line selections while preserving selection range", () => {
    const doc = "- one\n- two\n- three";
    const view = makeMockView(doc, { anchor: 0, head: doc.length });

    indentListLine(view, false);
    expect(view.state.doc.toString()).toBe("  - one\n  - two\n  - three");
    expect(view.state.selection.main.from).toBe(0);
    expect(view.state.selection.main.to).toBe(view.state.doc.length);

    outdentListLine(view);
    expect(view.state.doc.toString()).toBe(doc);
    expect(view.state.selection.main.from).toBe(0);
    expect(view.state.selection.main.to).toBe(doc.length);
  });

  it("toggles checkboxes across multi-line selections", () => {
    const doc = "alpha\n- beta\n  gamma";
    const view = makeMockView(doc, { anchor: 0, head: doc.length });

    // Plain/bullet lines -> unchecked tasks
    toggleTaskLine(view);
    expect(view.state.doc.toString()).toBe("- [ ] alpha\n- [ ] beta\n  - [ ] gamma");

    // Re-select all -> check all
    view.dispatch({ selection: EditorSelection.single(0, view.state.doc.length) });
    toggleTaskLine(view);
    expect(view.state.doc.toString()).toBe("- [x] alpha\n- [x] beta\n  - [x] gamma");

    // All checked -> uncheck all
    view.dispatch({ selection: EditorSelection.single(0, view.state.doc.length) });
    toggleTaskLine(view);
    expect(view.state.doc.toString()).toBe("- [ ] alpha\n- [ ] beta\n  - [ ] gamma");
  });

  it("toggles Obsidian %% comments for inline selection, cursor line, and multi-line selection", () => {
    // Inline selection
    const v1 = makeMockView("Hello world today", { anchor: 6, head: 11 });
    toggleCommentLine(v1);
    expect(v1.state.doc.toString()).toBe("Hello %% world %% today");
    toggleCommentLine(v1);
    expect(v1.state.doc.toString()).toBe("Hello world today");

    // Cursor-only single line
    const v2 = makeMockView("  secret note", { anchor: 5 });
    toggleCommentLine(v2);
    expect(v2.state.doc.toString()).toBe("  %% secret note %%");
    toggleCommentLine(v2);
    expect(v2.state.doc.toString()).toBe("  secret note");

    // Multi-line selection
    const v3 = makeMockView("line a\nline b", { anchor: 0, head: 13 });
    toggleCommentLine(v3);
    expect(v3.state.doc.toString()).toBe("%% line a %%\n%% line b %%");
    v3.dispatch({ selection: EditorSelection.single(0, v3.state.doc.length) });
    toggleCommentLine(v3);
    expect(v3.state.doc.toString()).toBe("line a\nline b");
  });

  it("toggles ==highlight== wrapping cleanly including when markers are inside selection", () => {
    const view = makeMockView("important text", { anchor: 0, head: 9 });
    toggleWrapSelection(view, "==");
    expect(view.state.doc.toString()).toBe("==important== text");
    toggleWrapSelection(view, "==");
    expect(view.state.doc.toString()).toBe("important text");

    // Unwrap when markers themselves are selected
    const v2 = makeMockView("==important== text", { anchor: 0, head: 13 });
    toggleWrapSelection(v2, "==");
    expect(v2.state.doc.toString()).toBe("important text");
  });
});

describe("Outline H1-H6 parity", () => {
  it("extracts headings from H1 through H6 while skipping fences and comments", () => {
    const md = [
      "# One",
      "## Two",
      "### Three",
      "#### Four",
      "##### Five",
      "###### Six",
      "```md",
      "##### In code",
      "```",
      "%%",
      "###### In comment",
      "%%",
    ].join("\n");
    const headings = extractOutlineHeadings(md);
    expect(headings.map((h) => [h.level, h.text])).toEqual([
      [1, "One"],
      [2, "Two"],
      [3, "Three"],
      [4, "Four"],
      [5, "Five"],
      [6, "Six"],
    ]);
  });
});

describe("List folding, incremental fold commands, persisted folds, and Vim Ex/fold wiring", () => {
  const sampleDoc = [
    "# Section 1",
    "Intro paragraph",
    "## Subsection 1.1",
    "- Parent bullet",
    "  - Child bullet A",
    "    - Grandchild",
    "  - Child bullet B",
    "- [ ] Parent task",
    "  1. Ordered step",
    "# Section 2",
    "Tail text",
  ].join("\n");

  it("computes list and heading fold ranges accurately", () => {
    const state = EditorState.create({ doc: sampleDoc });
    const listRange = computeListFoldRange(state.doc, 4);
    expect(listRange).not.toBeNull();
    expect(state.doc.lineAt(listRange!.to).number).toBe(7);

    const taskListRange = computeListFoldRange(state.doc, 8);
    expect(taskListRange).not.toBeNull();
    expect(state.doc.lineAt(taskListRange!.to).number).toBe(9);

    const h1Range = computeHeadingFoldRange(state.doc, 1);
    expect(h1Range).not.toBeNull();
    expect(state.doc.lineAt(h1Range!.to).number).toBe(9);
  });

  it("supports toggleFoldAtCursor, open/closeFoldAtCursor, foldMore/foldLess, and foldAll/unfoldAll", () => {
    const view = makeMockView(sampleDoc, { anchor: 0 }, [headingFolding()]);

    // Cursor on foldable child bullet (line 5, which has a grandchild) -> folds line 5 itself
    view.dispatch({ selection: EditorSelection.single(view.state.doc.line(5).from) });
    expect(toggleFoldAtCursor(view)).toBe("folded");
    expect(getFoldedLineNumbers(view.state)).toContain(5);
    expect(openFoldAtCursor(view)).toBe(true);
    expect(getFoldedLineNumbers(view.state)).toEqual([]);

    // Cursor inside leaf child bullet (line 7) -> folds enclosing parent bullet (line 4)
    view.dispatch({ selection: EditorSelection.single(view.state.doc.line(7).from) });
    expect(toggleFoldAtCursor(view)).toBe("folded");
    expect(getFoldedLineNumbers(view.state)).toContain(4);

    // openFoldAtCursor (zo) unfolds it
    expect(openFoldAtCursor(view)).toBe(true);
    expect(getFoldedLineNumbers(view.state)).toEqual([]);

    // closeFoldAtCursor (zc) folds it again
    view.dispatch({ selection: EditorSelection.single(view.state.doc.line(4).from) });
    expect(closeFoldAtCursor(view)).toBe(true);
    expect(getFoldedLineNumbers(view.state)).toEqual([4]);

    // foldAll / unfoldAll
    expect(foldAll(view)).toBeGreaterThan(0);
    expect(getFoldedLineNumbers(view.state).length).toBeGreaterThanOrEqual(4);
    expect(unfoldAll(view)).toBeGreaterThan(0);
    expect(getFoldedLineNumbers(view.state)).toEqual([]);

    // Incremental foldMore (deepest first) and foldLess (shallowest first)
    const foldedStep1 = foldMore(view);
    expect(foldedStep1).toBeGreaterThan(0);
    expect(getFoldedLineNumbers(view.state)).toEqual([5]); // indented child bullet (depth 8)
    expect(foldMore(view)).toBeGreaterThan(0);
    expect(getFoldedLineNumbers(view.state)).toContain(4); // top-level lists (depth 7)
    expect(foldMore(view)).toBeGreaterThan(0);
    expect(getFoldedLineNumbers(view.state)).toContain(3); // H2 (depth 2)
    expect(foldMore(view)).toBeGreaterThan(0);
    expect(getFoldedLineNumbers(view.state)).toContain(1); // H1 (depth 1)

    // foldLess unfolds H1 (shallowest) first
    expect(foldLess(view)).toBeGreaterThan(0);
    expect(getFoldedLineNumbers(view.state)).not.toContain(1);
    expect(getFoldedLineNumbers(view.state)).toContain(3);
  });

  it("persists and loads fold line state cleanly", () => {
    const store = new Map<string, string>();
    const prevStorage = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    try {
      saveFoldState(42, [9, 2, 5, 2]);
      expect(loadFoldState(42)).toEqual([2, 5, 9]);
      saveFoldState(42, []);
      expect(loadFoldState(42)).toEqual([]);
    } finally {
      (globalThis as Record<string, unknown>).localStorage = prevStorage;
    }
  });

  it("registers Vim Ex commands (:q/:wq/:sp/:vsp) and fold motions (za/zo/zc/zM/zR)", () => {
    const exHandlers = new Map<string, (cm: unknown, params?: { args?: string[] }) => void>();
    const actions = new Map<string, (cm: unknown) => void>();
    const mappings: Array<{ keys: string; name: string; context?: string }> = [];

    const mockRuntime = {
      Vim: {
        defineEx(name: string, prefix: string | undefined, fn: (cm: unknown, params?: { args?: string[] }) => void) {
          exHandlers.set(prefix ?? name, fn);
        },
        defineAction(name: string, fn: (cm: unknown) => void) {
          actions.set(name, fn);
        },
        mapCommand(keys: string, _type: string, name: string, _args: unknown, extra?: { context?: string }) {
          mappings.push({ keys, name, context: extra?.context });
        },
      },
    } as unknown as VimRuntime;

    ensureVimExCommands(mockRuntime);

    expect(Array.from(exHandlers.keys())).toEqual(expect.arrayContaining(["w", "q", "wq", "sp", "vsp"]));
    expect(mappings.map((m) => m.keys)).toEqual(["za", "zo", "zc", "zM", "zR"]);

    const events: string[] = [];
    const prevWin = (globalThis as Record<string, unknown>).window;
    const listeners: Array<(e: CustomEvent<{ command: string }>) => void> = [];
    (globalThis as Record<string, unknown>).window = {
      addEventListener: (_type: string, fn: (e: CustomEvent<{ command: string }>) => void) =>
        listeners.push(fn),
      dispatchEvent: (ev: CustomEvent<{ command: string }>) => {
        if (ev.type === VIM_EX_EVENT) {
          events.push(ev.detail.command);
          for (const l of listeners) l(ev);
        }
        return true;
      },
    };
    try {
      exHandlers.get("q")?.(null, {});
      exHandlers.get("wq")?.(null, {});
      exHandlers.get("sp")?.(null, {});
      exHandlers.get("vsp")?.(null, {});
      expect(events).toEqual(["q", "wq", "sp", "vsp"]);
    } finally {
      (globalThis as Record<string, unknown>).window = prevWin;
    }
  });
});

describe("Wave 2 Web Obsidian Polish", () => {
  it("updates hotkeyHint and hotkeyKeyCaps live when shortcuts are rebound", () => {
    const store = new Map<string, string>();
    const prevStorage = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    try {
      saveCustomHotkeys({});
      expect(hotkeyHint("quickOpen", true)).toBe("⌘O");
      expect(hotkeyHint("quickOpen", false)).toBe("Ctrl+O");
      expect(hotkeyKeyCaps("globalSearch", true)).toEqual(["⌘", "⇧", "F"]);
      expect(hotkeyKeyCaps("globalSearch", false)).toEqual(["Ctrl", "Shift", "F"]);

      saveCustomHotkeys({ quickOpen: "Mod+K", globalSearch: "Alt+F" });
      expect(hotkeyHint("quickOpen", true)).toBe("⌘K");
      expect(hotkeyHint("quickOpen", false)).toBe("Ctrl+K");
      expect(hotkeyHint("globalSearch", true)).toBe("Alt+F");
      expect(hotkeyKeyCaps("globalSearch", false)).toEqual(["Alt", "F"]);

      saveCustomHotkeys({});
      expect(hotkeyHint("quickOpen", true)).toBe("⌘O");
      expect(hotkeyHint("quickOpen", false)).toBe("Ctrl+O");
    } finally {
      (globalThis as Record<string, unknown>).localStorage = prevStorage;
    }
  });

  it("builds a collapsible nested #parent/child tag tree with aggregate parent counts", () => {
    const tree = buildNestedTagTree([
      { tag: "work", count: 1 },
      { tag: "work/meetings", count: 3 },
      { tag: "work/projects/alpha", count: 2 },
      { tag: "personal", count: 4 },
    ]);

    expect(tree.map((n) => n.segment)).toEqual(["work", "personal"]);
    const work = tree[0];
    expect(work.directCount).toBe(1);
    expect(work.totalCount).toBe(6);
    expect(work.children.map((c) => c.segment)).toEqual(["meetings", "projects"]);
    expect(work.children[0].fullTag).toBe("work/meetings");
    expect(work.children[0].totalCount).toBe(3);
    expect(work.children[1].fullTag).toBe("work/projects");
    expect(work.children[1].directCount).toBe(0);
    expect(work.children[1].totalCount).toBe(2);
    expect(work.children[1].children[0].fullTag).toBe("work/projects/alpha");
    expect(work.children[1].children[0].totalCount).toBe(2);
  });

  it("persists global readable line length preference (default true)", () => {
    const store = new Map<string, string>();
    const prevStorage = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    try {
      expect(loadReadableLineLength()).toBe(true);
      saveReadableLineLength(false);
      expect(loadReadableLineLength()).toBe(false);
      saveReadableLineLength(true);
      expect(loadReadableLineLength()).toBe(true);
    } finally {
      (globalThis as Record<string, unknown>).localStorage = prevStorage;
    }
  });

  it("supports typed bookmarks (node/page, heading, block, search) and bookmark folders", () => {
    const store = new Map<string, string>();
    const prevStorage = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    try {
      setStorageVault("http://127.0.0.1:7331", 1);
      saveBookmarkFolders([
        {
          id: "f1",
          name: "Research",
          items: [
            { id: "i1", kind: "page", nodeId: 10 },
            { id: "i2", kind: "heading", nodeId: 10, subpath: "#Summary", label: "Summary" },
            { id: "i3", kind: "block", nodeId: 11, subpath: "#^abc123", label: "^abc123" },
            { id: "i4", kind: "search", query: "task-todo: #work", label: "Open work tasks" },
          ],
        },
      ]);
      const folders = loadBookmarkFolders();
      expect(folders.length).toBe(1);
      expect(folders[0].items.map((i) => i.kind)).toEqual(["page", "heading", "block", "search"]);
      expect(bookmarkMatchesKey(folders[0].items[0], { kind: "node", nodeId: 10 })).toBe(true);

      const added = toggleRootBookmark({ kind: "heading", nodeId: 10, subpath: "#Intro", label: "Intro" });
      expect(added.added).toBe(true);
      expect(loadRootBookmarks().length).toBe(1);
      const removed = toggleRootBookmark({ kind: "heading", nodeId: 10, subpath: "#Intro" });
      expect(removed.added).toBe(false);
      expect(loadRootBookmarks().length).toBe(0);
    } finally {
      (globalThis as Record<string, unknown>).localStorage = prevStorage;
    }
  });

  it("supports 1 to 4 hop depth in extractLocalSubgraph", () => {
    const n1 = makeNode(1, "Hop0", "[[Hop1]]");
    const n2 = makeNode(2, "Hop1", "[[Hop2]]");
    const n3 = makeNode(3, "Hop2", "[[Hop3]]");
    const n4 = makeNode(4, "Hop3", "[[Hop4]]");
    const n5 = makeNode(5, "Hop4", "");
    const g = buildWorkspaceGraph([n1, n2, n3, n4, n5]);

    expect(extractLocalSubgraph(g, 1, 1).vertices.map((v) => v.id).sort()).toEqual([1, 2]);
    expect(extractLocalSubgraph(g, 1, 2).vertices.map((v) => v.id).sort()).toEqual([1, 2, 3]);
    expect(extractLocalSubgraph(g, 1, 3).vertices.map((v) => v.id).sort()).toEqual([1, 2, 3, 4]);
    expect(extractLocalSubgraph(g, 1, 4).vertices.map((v) => v.id).sort()).toEqual([1, 2, 3, 4, 5]);
  });
});
