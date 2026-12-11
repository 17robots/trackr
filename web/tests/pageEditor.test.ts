import { describe, expect, test } from "bun:test";
import { computeBacklinks, extractWikilinks, type TrackrNode } from "../src/api";
import { createBodySaveQueue } from "../src/app/bodySaveQueue";
import {
  extractDocumentHeadings,
  findAllMatchesInText,
  parseMarkdownBlocks,
  replaceEmbedMarkerWithText,
  serializeMarkdownTable,
  slugifyHeading,
  splitMarkdownTableRow,
  swapUploadPlaceholder,
  wikilinkUnsafeTitleChars,
} from "../src/markdownHelpers";

function makeNode(partial: Partial<TrackrNode> & { id: number; title: string }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    body_md: "",
    view_mode: "",
    updated_at: "2026-12-08T00:00:00Z",
    models: [],
    props: {},
    ...partial,
  };
}

describe("[E] table cells with escaped pipes", () => {
  test("cells containing \\| survive an edit round trip", () => {
    const row = "| `a \\|\\| b` | x\\|y |";
    const cells = splitMarkdownTableRow(row);
    expect(cells).toEqual(["`a || b`", "x|y"]);
    const md = serializeMarkdownTable(["code", "text"], ["left", "left"], [cells]);
    const bodyRow = md.split("\n")[2];
    expect(bodyRow).toContain("`a \\|\\| b`");
    expect(splitMarkdownTableRow(bodyRow)).toEqual(cells);
  });

  test("a cell made only of pipes stays one cell", () => {
    const md = serializeMarkdownTable(["h"], ["left"], [["|||"]]);
    expect(splitMarkdownTableRow(md.split("\n")[2])).toEqual(["|||"]);
  });
});

describe("[E] wikilink backlinks", () => {
  test("heading, block and alias links count as links to the page", () => {
    expect(
      extractWikilinks("[[Project#Goals]] [[Project#^abc]] [[Project|the project]] [[#Local]] [[Other]]"),
    ).toEqual(["Project", "Project", "Project", "Other"]);
  });

  test("a heading link shows up as a backlink", () => {
    const target = makeNode({ id: 1, title: "Project" });
    const src = makeNode({ id: 2, title: "Notes", body_md: "See [[Project#Goals|goals]]." });
    const links = computeBacklinks(target, [target, src], {});
    expect(links.map((b) => b.node.id)).toEqual([2]);
  });
});

describe("[E] find and replace", () => {
  test("case-insensitive matches don't drift after characters whose lowercase is longer", () => {
    const text = "İİ foo İ Foo";
    const matches = findAllMatchesInText(text, "foo");
    expect(matches.map((m) => text.slice(m.from, m.to))).toEqual(["foo", "Foo"]);
  });

  test("regex characters in the query are literal", () => {
    expect(findAllMatchesInText("a.b axb a.B", "a.b")).toEqual([
      { from: 0, to: 3 },
      { from: 8, to: 11 },
    ]);
    expect(findAllMatchesInText("x (y) x", "(y)", true)).toEqual([{ from: 2, to: 5 }]);
  });
});

describe("[E] flatten embed", () => {
  test("$$ math and $& in the inlined note are kept literally", () => {
    const body = "Intro\n:::trackr-embed 7:::\nOutro";
    const text = "### Note\n\n$$x^2$$ costs $& and $1";
    expect(replaceEmbedMarkerWithText(body, 7, text)).toBe(`Intro\n${text}\nOutro`);
  });

  test("appends when the marker is missing", () => {
    expect(replaceEmbedMarkerWithText("Body  ", 3, "$$a$$")).toBe("Body\n\n$$a$$");
  });
});

describe("[E] heading slugs", () => {
  test("non-Latin headings keep their letters", () => {
    expect(slugifyHeading("Привет мир")).toBe("привет-мир");
    expect(slugifyHeading("日本語 の見出し")).toBe("日本語-の見出し");
    expect(slugifyHeading("हिन्दी शीर्षक")).toBe("हिन्दी-शीर्षक");
    expect(slugifyHeading("Café & Crème!")).toBe("café-crème");
  });

  test("repeated headings get -1, -2 suffixes", () => {
    const md = "# Привет\n## Intro\n## Привет\n## Intro\n## Привет";
    expect(extractDocumentHeadings(md).map((h) => h.slug)).toEqual([
      "привет",
      "intro",
      "привет-1",
      "intro-1",
      "привет-2",
    ]);
    const blockSlugs = parseMarkdownBlocks(md).flatMap((b) => (b.kind === "heading" ? [b.slug] : []));
    expect(blockSlugs).toEqual(["привет", "intro", "привет-1", "intro-1", "привет-2"]);
  });
});

describe("[E] page titles", () => {
  test("titles that would break [[links]] are flagged", () => {
    expect(wikilinkUnsafeTitleChars("Plan | v2 #1 [draft]")).toEqual(["|", "#", "[", "]"]);
    expect(wikilinkUnsafeTitleChars("Plan v2: ok?")).toEqual([]);
  });
});

describe("[E] body save queue", () => {
  type Reply = { body: string };
  function setup() {
    const saved: Reply[] = [];
    const errors: number[] = [];
    const timers: (() => void)[] = [];
    const sends: { body: string; resolve: (r: Reply) => void; reject: (e: Error) => void }[] = [];
    const q = createBodySaveQueue<Reply>({
      onSaved: (_k, r) => saved.push(r),
      onError: (_k, _e, attempt) => errors.push(attempt),
      setTimer: (fn) => {
        timers.push(fn);
        return timers.length;
      },
      clearTimer: (h) => {
        timers[(h as number) - 1] = () => {};
      },
    });
    const send = (body: string) =>
      new Promise<Reply>((resolve, reject) => sends.push({ body, resolve, reject }));
    return { q, saved, errors, timers, sends, send };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  test("a failed save keeps the text and retries it", async () => {
    const { q, saved, errors, timers, sends, send } = setup();
    void q.save("1:5", "hello", send);
    sends[0].reject(new Error("offline"));
    await tick();
    expect(errors).toEqual([1]);
    expect(q.isDirty("1:5")).toBe(true);
    expect(q.latestBody("1:5")).toBe("hello");
    timers[0]();
    await tick();
    expect(sends.map((s) => s.body)).toEqual(["hello", "hello"]);
    sends[1].resolve({ body: "hello" });
    await tick();
    expect(saved).toEqual([{ body: "hello" }]);
    expect(q.isDirty("1:5")).toBe(false);
  });

  test("a new edit retries right away with the newer text", async () => {
    const { q, sends, send } = setup();
    void q.save("1:5", "a", send);
    sends[0].reject(new Error("offline"));
    await tick();
    void q.save("1:5", "ab", send);
    await tick();
    expect(sends.map((s) => s.body)).toEqual(["a", "ab"]);
  });

  test("one request at a time per page, and an older reply never overwrites newer text", async () => {
    const { q, saved, sends, send } = setup();
    const first = q.save("1:5", "one", send);
    const second = q.save("1:5", "two", send);
    const third = q.save("1:5", "three", send);
    expect(sends.map((s) => s.body)).toEqual(["one"]);
    sends[0].resolve({ body: "one" });
    await tick();
    expect(saved).toEqual([]);
    expect(await second).toBeNull();
    expect(await first).toEqual({ body: "one" });
    expect(sends.map((s) => s.body)).toEqual(["one", "three"]);
    sends[1].resolve({ body: "three" });
    expect(await third).toEqual({ body: "three" });
    expect(saved).toEqual([{ body: "three" }]);
  });

  test("pages save independently", async () => {
    const { q, sends, send } = setup();
    void q.save("1:5", "a", send);
    void q.save("1:6", "b", send);
    expect(sends.map((s) => s.body)).toEqual(["a", "b"]);
  });
});

describe("Upload placeholders", () => {
  test("the link replaces its placeholder literally, or is appended when the placeholder is gone", () => {
    const ph = "*(uploading a.png…)*";
    expect(swapUploadPlaceholder(`One ${ph} two`, ph, "![a](/b/$&.png)")).toBe("One ![a](/b/$&.png) two");
    expect(swapUploadPlaceholder("Edited away  \n", ph, "![a](/b/1)")).toBe("Edited away\n\n![a](/b/1)\n");
    expect(swapUploadPlaceholder(`Failed ${ph}`, ph, "")).toBe("Failed ");
    expect(swapUploadPlaceholder("Nothing here", ph, "")).toBe("Nothing here");
  });
});

describe("Deleted blocks leave their pages' text", () => {
  test("a block deleted for good leaves its page's text, and a page's text can be waited on until it is saved", async () => {
    const { createPageBodyActions } = await import("../src/app/pageBodies");
    const page = { id: 5, title: "P", body_md: "A\n\n:::trackr-row 6:1 6:2:::\n\nB" } as TrackrNode;
    let nodes = [page];
    const saved: string[] = [];
    let finish: () => void = () => {};
    const actions = createPageBodyActions({
      setNodes: (next) => {
        nodes = typeof next === "function" ? next(nodes) : next;
      },
      nodesById: () => new Map(nodes.map((n) => [n.id, n])),
      setGlobalError: (() => "") as never,
      globalError: () => "",
      workspace: () => ({ id: 1 }) as never,
      client: () =>
        ({
          updateNode: (_ws: number, id: number, patch: { body_md: string }) =>
            new Promise((resolve) => {
              finish = () => {
                saved.push(patch.body_md);
                resolve({ ...page, id, body_md: patch.body_md });
              };
            }),
        }) as never,
      pushHistory: () => {},
    });
    actions.unplaceBlocks([{ id: 2, container_id: 5 }]);
    expect(nodes[0].body_md).toBe("A\n\n:::trackr-embed 1:::\n\nB");
    expect(actions.isBodyDirty(5)).toBe(true);
    // Waiting on the page's text ends once its save lands, not before.
    let settled = false;
    const wait = actions.bodiesSettled([5]).then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 5));
    expect(settled).toBe(false);
    finish();
    await wait;
    expect(settled).toBe(true);
    expect(saved).toEqual(["A\n\n:::trackr-embed 1:::\n\nB"]);
    expect(actions.isBodyDirty(5)).toBe(false);
    // A page that doesn't name the block is left alone; a clean page is settled at once.
    actions.unplaceBlocks([{ id: 9, container_id: 5 }]);
    expect(actions.isBodyDirty(5)).toBe(false);
    await actions.bodiesSettled([5, 6]);
  });
});
