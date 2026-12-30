import { describe, expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import type { DecorationSet } from "@codemirror/view";
import type { TrackrNode } from "../src/api";
import { computeWikiMatches } from "../src/editor/wikiMatch";
import { computeAutoPairAction } from "../src/editor/autoPairs";
import {
  convertClipboardHtmlToMarkdown,
  hasSemanticHtmlMarkup,
  htmlToMarkdown,
  parseTsvGrid,
  tsvToMarkdownTable,
} from "../src/editor/htmlPaste";
import {
  buildRichBlockDecorations,
  makeRichBlockExtension,
  updateRichBlocksInDirtyRange,
} from "../src/editor/richBlocks";
import {
  applyTableCellFormatShortcut,
  applyTsvPasteToTable,
  MarkdownTableWidget,
} from "../src/editor/tableWidget";

function makeNode(id: number, title: string, overrides: Partial<TrackrNode> = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title,
    body_md: "",
    view_mode: "",
    updated_at: "2026-12-30T00:00:00Z",
    models: [],
    props: {},
    ...overrides,
  };
}

function collectDecoRanges(decos: DecorationSet): Array<{ from: number; to: number; widget: string }> {
  const out: Array<{ from: number; to: number; widget: string }> = [];
  const iter = decos.iter();
  while (iter.value) {
    const w = iter.value.spec.widget;
    out.push({
      from: iter.from,
      to: iter.to,
      widget: w ? w.constructor.name : "replace",
    });
    iter.next();
  }
  return out;
}

describe("Pass 3 Editor — htmlToMarkdown & clipboard HTML detection", () => {
  test("converts headings, bold, italic, strikethrough, inline code, links, images, and hr", () => {
    const html = [
      "<h1>Project Plan</h1>",
      "<h3>Phase 2</h3>",
      "<p>Ship <strong>fast</strong>, <em>clean</em>, <del>old</del> with <code>bun test</code>.</p>",
      '<p>Read <a href="https://example.com/docs">the <strong>docs</strong></a> and <img src="https://example.com/a.png" alt="Logo"></p>',
      "<hr>",
      '<blockquote><p>Quoted <em>wisdom</em></p></blockquote>',
    ].join("");

    const md = htmlToMarkdown(html);
    expect(md).toContain("# Project Plan");
    expect(md).toContain("### Phase 2");
    expect(md).toContain("Ship **fast**, *clean*, ~~old~~ with `bun test`.");
    expect(md).toContain("Read [the **docs**](https://example.com/docs) and ![Logo](https://example.com/a.png)");
    expect(md).toContain("---");
    expect(md).toContain("> Quoted *wisdom*");
  });

  test("converts nested unordered, ordered, and task lists cleanly", () => {
    const html = `
      <ul>
        <li><input type="checkbox" checked> Done item</li>
        <li><input type="checkbox"> Open item
          <ul>
            <li>Nested bullet</li>
          </ul>
        </li>
      </ul>
      <ol start="3">
        <li>Third</li>
        <li>Fourth</li>
      </ol>
    `;
    const md = htmlToMarkdown(html);
    expect(md).toContain("- [x] Done item");
    expect(md).toContain("- [ ] Open item");
    expect(md).toContain("  - Nested bullet");
    expect(md).toContain("3. Third");
    expect(md).toContain("4. Fourth");
  });

  test("converts fenced <pre><code> blocks preserving language class and indentation", () => {
    const html = `<pre><code class="hljs language-typescript">function add(a: number, b: number) {\n  return a + b;\n}\n</code></pre>`;
    const md = htmlToMarkdown(html);
    expect(md).toBe("```typescript\nfunction add(a: number, b: number) {\n  return a + b;\n}\n```");
  });

  test("converts HTML <table> into GFM Markdown table with alignment and inline formatting", () => {
    const html = `
      <table>
        <thead>
          <tr><th>Name</th><th style="text-align: right">Score</th><th align="center">Link</th></tr>
        </thead>
        <tbody>
          <tr><td><strong>Alice</strong></td><td>98</td><td><a href="https://example.com">Profile</a></td></tr>
          <tr><td>Bob | Ops</td><td>85</td><td>Line 1<br>Line 2</td></tr>
        </tbody>
      </table>
    `;
    const md = htmlToMarkdown(html);
    expect(md).toBe(
      [
        "| Name | Score | Link |",
        "| :--- | ---: | :---: |",
        "| **Alice** | 98 | [Profile](https://example.com) |",
        "| Bob \\| Ops | 85 | Line 1<br>Line 2 |",
      ].join("\n"),
    );
  });

  test("strips dangerous javascript: URLs and passes through trivial plain/VS Code wrappers untouched", () => {
    expect(htmlToMarkdown('<a href="javascript:alert(1)">Click</a>')).toBe("Click");

    const plainSpan = '<span style="color: #222; font-size: 14px">just plain text</span>';
    expect(hasSemanticHtmlMarkup(plainSpan)).toBe(false);
    expect(htmlToMarkdown(plainSpan)).toBe("just plain text");
    expect(convertClipboardHtmlToMarkdown(plainSpan, "just plain text")).toBeNull();

    const vsCodeHtml = `<meta charset='utf-8'><div style="color: #d4d4d4; background-color: #1e1e1e; font-family: Consolas, monospace; white-space: pre;"><div><span style="color: #569cd6; font-style: italic">const</span> x = 42;</div><div><span>return x;</span></div></div>`;
    expect(hasSemanticHtmlMarkup(vsCodeHtml)).toBe(false);
    expect(convertClipboardHtmlToMarkdown(vsCodeHtml, "const x = 42;\nreturn x;")).toBeNull();
    expect(htmlToMarkdown(vsCodeHtml)).toBe("const x = 42;\nreturn x;");
  });
});

describe("Pass 3 Editor — tsvToMarkdownTable & tableWidget TSV paste", () => {
  test("converts Excel/Sheets TSV clipboard data into GFM Markdown table", () => {
    const tsv = "Task\tOwner\tStatus\nShip Pass 3\tAlice\tIn Progress\n\"Multi\nLine\"\tBob | Dev\tDone\n";
    const md = tsvToMarkdownTable(tsv);
    expect(md).toBe(
      [
        "| Task | Owner | Status |",
        "| :--- | :--- | :--- |",
        "| Ship Pass 3 | Alice | In Progress |",
        "| Multi<br>Line | Bob \\| Dev | Done |",
      ].join("\n"),
    );
  });

  test("rejects plain text, single-row TSV, and tab-indented source code", () => {
    expect(parseTsvGrid("plain text without tabs")).toBeNull();
    expect(tsvToMarkdownTable("only\tone\trow")).toBeNull();
    expect(tsvToMarkdownTable("function foo() {\n\treturn 1;\n\treturn 2;\n}")).toBeNull();
  });

  test("applyTsvPasteToTable fills adjacent cells and auto-expands rows and columns", () => {
    const initial = {
      headers: ["A", "B"],
      alignments: ["left", "left"] as const,
      rows: [["1", "2"]],
    };
    const res = applyTsvPasteToTable(
      { headers: [...initial.headers], alignments: [...initial.alignments], rows: initial.rows.map((r) => [...r]) },
      0,
      1,
      "X\tY\nZ\tW",
    );
    expect(res).not.toBeNull();
    expect(res!.next.headers).toEqual(["A", "B", ""]);
    expect(res!.next.rows).toEqual([
      ["1", "X", "Y"],
      ["", "Z", "W"],
    ]);
    expect(res!.endRow).toBe(1);
    expect(res!.endCol).toBe(2);
  });
});

describe("Pass 3 Editor — richBlocks incremental dirty-range parsing", () => {
  test("editing inside a table, callout, or math block re-parses only the dirty range and matches full-doc parse", () => {
    let getAllNodesCalls = 0;
    const opts = {
      getAllNodes: () => {
        getAllNodesCalls += 1;
        return [makeNode(1, "RemoteNote", { body_md: "Transcluded body" })];
      },
    } as never;

    const initialDoc = [
      "Intro paragraph",
      "",
      "![[RemoteNote]]",
      "",
      "| Col A | Col B |",
      "| :--- | :--- |",
      "| alpha | beta |",
      "",
      "> [!note]- Folded title",
      "> hidden line 1",
      "> hidden line 2",
      "",
      "$$",
      "a^2 + b^2",
      "$$",
      "",
      "Outro paragraph",
    ].join("\n");

    const field = makeRichBlockExtension(opts);
    let state = EditorState.create({
      doc: initialDoc,
      selection: { anchor: 0 },
      extensions: [field],
    });
    expect(getAllNodesCalls).toBe(1);

    // 1) Edit inside the pipe table cell (`alpha` -> `alpha2`): must stay dirty-range (NOT rescan RemoteNote)
    const alphaPos = state.doc.toString().indexOf("alpha");
    const trTable = state.update({
      changes: { from: alphaPos + 5, to: alphaPos + 5, insert: "2" },
      selection: { anchor: 0 },
    });
    const tableBlocks = state.field(field);
    const partialTable = updateRichBlocksInDirtyRange(tableBlocks, trTable, opts);
    expect(partialTable).not.toBeNull();
    state = trTable.state;
    expect(getAllNodesCalls).toBe(1);

    const fullAfterTable = buildRichBlockDecorations(state, opts);
    expect(collectDecoRanges(state.field(field).decos)).toEqual(collectDecoRanges(fullAfterTable.decos));
    expect(state.field(field).regions).toEqual(fullAfterTable.regions);
    // Reset spy baseline after explicit full build comparison
    const callsAfterTableFull = getAllNodesCalls;

    // 2) Add a new row to the pipe table: stays dirty-range & matches full-doc parse
    const betaEnd = state.doc.toString().indexOf("| alpha2 | beta |") + "| alpha2 | beta |".length;
    const trAddRow = state.update({
      changes: { from: betaEnd, to: betaEnd, insert: "\n| gamma | delta |" },
      selection: { anchor: 0 },
    });
    state = trAddRow.state;
    expect(getAllNodesCalls).toBe(callsAfterTableFull);
    const fullAfterAddRow = buildRichBlockDecorations(state, opts);
    expect(collectDecoRanges(state.field(field).decos)).toEqual(collectDecoRanges(fullAfterAddRow.decos));
    expect(state.field(field).regions).toEqual(fullAfterAddRow.regions);
    const callsAfterRowFull = getAllNodesCalls;

    // 3) Edit inside the folded callout body: stays dirty-range & matches full-doc parse
    const hiddenPos = state.doc.toString().indexOf("hidden line 1");
    const trCallout = state.update({
      changes: { from: hiddenPos + 13, to: hiddenPos + 13, insert: " updated" },
      selection: { anchor: 0 },
    });
    state = trCallout.state;
    expect(getAllNodesCalls).toBe(callsAfterRowFull);
    const fullAfterCallout = buildRichBlockDecorations(state, opts);
    expect(collectDecoRanges(state.field(field).decos)).toEqual(collectDecoRanges(fullAfterCallout.decos));
    expect(state.field(field).regions).toEqual(fullAfterCallout.regions);
    const callsAfterCalloutFull = getAllNodesCalls;

    // 4) Edit inside the existing multi-line $$ math block: stays dirty-range & matches full-doc parse
    const mathPos = state.doc.toString().indexOf("a^2 + b^2");
    const trMath = state.update({
      changes: { from: mathPos + 9, to: mathPos + 9, insert: " = c^2" },
      selection: { anchor: 0 },
    });
    state = trMath.state;
    expect(getAllNodesCalls).toBe(callsAfterCalloutFull);
    const fullAfterMath = buildRichBlockDecorations(state, opts);
    expect(collectDecoRanges(state.field(field).decos)).toEqual(collectDecoRanges(fullAfterMath.decos));
    expect(state.field(field).regions).toEqual(fullAfterMath.regions);
    const callsAfterMathFull = getAllNodesCalls;

    // 5) Inserting an unclosed ``` fence changes parity across the boundary -> falls back to full scan cleanly
    const trFence = state.update({
      changes: { from: 0, to: 0, insert: "```\n" },
      selection: { anchor: 0 },
    });
    expect(updateRichBlocksInDirtyRange(state.field(field), trFence, opts)).toBeNull();
    state = trFence.state;
    expect(getAllNodesCalls).toBe(callsAfterMathFull); // RemoteNote is now inside the unclosed code fence!
    const fullAfterFence = buildRichBlockDecorations(state, opts);
    expect(collectDecoRanges(state.field(field).decos)).toEqual(collectDecoRanges(fullAfterFence.decos));
  });
});

describe("Pass 3 Editor — bounded top-10 wikiMatches & WeakMap alias cache", () => {
  test("ranks title prefix > alias/unresolved prefix > title substring > alias substring > unresolved substring and caps at 10", () => {
    const nodes: TrackrNode[] = [
      makeNode(1, "Alpha Roadmap", { body_md: "Links to [[Alpha Draft]] and [[Beta Alpha]]" }),
      makeNode(2, "My Alpha Notes"),
      makeNode(3, "Design System", { props: { aliases: "Alpha UI, Core Alpha" } }),
      makeNode(4, "Trashed Alpha", { props: { _trashed: true } }),
      makeNode(5, "Template Alpha", { props: { _template: true } }),
    ];
    for (let i = 10; i < 40; i++) {
      nodes.push(makeNode(i, `Alpha ${String(i).padStart(2, "0")}`));
    }

    const res = computeWikiMatches(nodes, "alpha", 10);
    expect(res).toHaveLength(10);
    // All 10 must be rank-0 title prefix matches in sorted order (excluding trashed/template)
    expect(res.every((r) => r.title.toLowerCase().startsWith("alpha"))).toBe(true);
    expect(res[0].title).toBe("Alpha 10");

    // Narrower query exercises all tiers (title prefix, alias prefix, unresolved prefix, substring)
    const tieredNodes: TrackrNode[] = [
      makeNode(1, "Sub Zeta Page", { body_md: "See [[Zeta Uncreated]] and [[Later Zeta]]" }),
      makeNode(2, "Zeta Primary"),
      makeNode(3, "Canonical Page", { props: { aliases: "Zeta Alias, Mid Zeta" } }),
    ];
    const tiered = computeWikiMatches(tieredNodes, "zeta", 10);
    expect(tiered.map((x) => x.title)).toEqual([
      "Zeta Primary", // rank 0 (title prefix)
      "Zeta Alias → Canonical Page", // rank 1 (alias prefix)
      "Zeta Uncreated", // rank 1 (unresolved prefix)
      "Sub Zeta Page", // rank 2 (title substring)
      "Mid Zeta → Canonical Page", // rank 2.5 (alias substring)
      "Later Zeta", // rank 3 (unresolved substring)
    ]);
    expect(tiered[1].insertValue).toBe("Canonical Page|Zeta Alias");
  });

  test("WeakMap cache avoids re-parsing node aliases on repeated queries for the same nodes snapshot", () => {
    let propsReads = 0;
    const base = makeNode(1, "Engineering", { props: { aliases: "Eng, Dev" } });
    const trackedNode = new Proxy(base, {
      get(target, prop, receiver) {
        if (prop === "props") propsReads++;
        return Reflect.get(target, prop, receiver);
      },
    });
    const snapshot = [trackedNode, makeNode(2, "Product")];

    const first = computeWikiMatches(snapshot, "en", 10);
    expect(first.map((m) => m.title)).toContain("Engineering");
    const readsAfterBuild = propsReads;
    expect(readsAfterBuild).toBeGreaterThan(0);

    // Subsequent queries against the same snapshot hit the WeakMap cache without touching node.props again
    const second = computeWikiMatches(snapshot, "eng", 10);
    const third = computeWikiMatches(snapshot, "dev", 10);
    expect(second.map((m) => m.title)).toContain("Eng → Engineering");
    expect(third.map((m) => m.title)).toContain("Dev → Engineering");
    expect(propsReads).toBe(readsAfterBuild);
  });
});

describe("Pass 3 Editor — tableWidget Escape revert, Mod+B/I/K/S shortcuts & auto-closing pairs", () => {
  test("pressing Escape inside a table cell reverts edits without dispatching changes", () => {
    const makeMockEl = (tag: string): Record<string, unknown> => {
      const listeners = new Map<string, Array<(e: unknown) => void>>();
      const classes = new Set<string>();
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        className: "",
        style: {},
        textContent: "",
        value: "",
        title: "",
        type: "",
        rows: 1,
        scrollHeight: 24,
        selectionStart: 0,
        selectionEnd: 0,
        disabled: false,
        isConnected: true,
        children: [] as unknown[],
        classList: {
          add(c: string) {
            classes.add(c);
          },
          remove(c: string) {
            classes.delete(c);
          },
          contains(c: string) {
            return classes.has(c);
          },
        },
        appendChild(child: unknown) {
          (el.children as unknown[]).push(child);
          if (child && typeof child === "object" && "textContent" in child && (child as { textContent?: string }).textContent) {
            el.textContent = `${String(el.textContent ?? "")}${String((child as { textContent?: string }).textContent)}`;
          }
          return child;
        },
        remove() {},
        focus() {},
        select() {},
        setSelectionRange(s: number, e: number) {
          el.selectionStart = s;
          el.selectionEnd = e;
        },
        closest() {
          return null;
        },
        contains() {
          return false;
        },
        getBoundingClientRect() {
          return { left: 0, top: 0, bottom: 20, right: 20 };
        },
        addEventListener(type: string, fn: (e: unknown) => void) {
          listeners.set(type, [...(listeners.get(type) ?? []), fn]);
        },
        trigger(type: string, ev: unknown) {
          for (const fn of listeners.get(type) ?? []) fn(ev);
        },
      };
      return el;
    };

    const createdEls: Array<Record<string, unknown>> = [];
    const mockDoc = {
      createElement(tag: string) {
        const el = makeMockEl(tag);
        createdEls.push(el);
        return el;
      },
      createTextNode(t: string) {
        return { textContent: t };
      },
      addEventListener() {},
      removeEventListener() {},
    };

    const origDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", { value: mockDoc, configurable: true, writable: true });

    try {
      const dispatches: unknown[] = [];
      let docMutateSaves = 0;
      const widget = new MarkdownTableWidget(
        ["Col A"],
        ["left"],
        [["Original"]],
        0,
        36,
        {
          getAllNodes: () => [],
          onDocMutateSave: () => {
            docMutateSaves++;
          },
        } as never,
      );
      const fakeView = {
        posAtDOM: () => 0,
        contentDOM: { focus() {} },
        state: {
          doc: { length: 36, toString: () => "| Col A |\n| :--- |\n| Original |" },
          sliceDoc: () => "| Col A |\n| :--- |\n| Original |",
        },
        dispatch(tr: unknown) {
          dispatches.push(tr);
        },
        focus() {},
      };

      const dom = widget.toDOM(fakeView as never);
      try {
        const cells = createdEls.filter((e) => e.className === "md-tbl-cell");
        // cells[0] is header ("Col A"), cells[1] is body cell ("Original")
        const bodyCell = cells[1];
        expect(bodyCell).toBeDefined();
        (bodyCell.trigger as (t: string, e: unknown) => void)("mousedown", {
          target: bodyCell,
          preventDefault() {},
          stopPropagation() {},
        });

        const ta = createdEls.find((e) => e.tagName === "TEXTAREA");
        expect(ta).toBeDefined();
        expect(ta!.value).toBe("Original");

        // Edit the value, then press Escape -> must revert to "Original" and NOT commit changes
        ta!.value = "Accidental edit";
        let prevented = false;
        (ta!.trigger as (t: string, e: unknown) => void)("keydown", {
          key: "Escape",
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          preventDefault() {
            prevented = true;
          },
          stopPropagation() {},
        });
        // Subsequent blur must NOT re-save the reverted edit
        (ta!.trigger as (t: string, e: unknown) => void)("blur", {});

        expect(prevented).toBe(true);
        expect(bodyCell.textContent).toBe("Original");
        // Only selection exitToEditor dispatch happened; zero document `changes` dispatches!
        expect(dispatches.some((d) => Boolean((d as { changes?: unknown }).changes))).toBe(false);

        // Re-activate cell and test Mod+S does NOT stop propagation and triggers save
        (bodyCell.trigger as (t: string, e: unknown) => void)("mousedown", {
          target: bodyCell,
          preventDefault() {},
          stopPropagation() {},
        });
        const ta2 = createdEls.filter((e) => e.tagName === "TEXTAREA").at(-1)!;
        ta2.value = "Saved value";
        let stopped = false;
        let modSPrevented = false;
        (ta2.trigger as (t: string, e: unknown) => void)("keydown", {
          key: "s",
          metaKey: true,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          preventDefault() {
            modSPrevented = true;
          },
          stopPropagation() {
            stopped = true;
          },
        });
        expect(modSPrevented).toBe(true);
        expect(stopped).toBe(false);
        expect(docMutateSaves).toBe(1);
      } finally {
        widget.destroy(dom);
      }
    } finally {
      if (origDesc) Object.defineProperty(globalThis, "document", origDesc);
      else delete (globalThis as Record<string, unknown>).document;
    }
  });

  test("applyTableCellFormatShortcut wraps and toggles bold, italic, and link formatting", () => {
    const bold = applyTableCellFormatShortcut("hello world", 6, 11, "b");
    expect(bold).toEqual({ value: "hello **world**", nextStart: 8, nextEnd: 13 });
    const unbold = applyTableCellFormatShortcut(bold.value, bold.nextStart, bold.nextEnd, "b");
    expect(unbold).toEqual({ value: "hello world", nextStart: 6, nextEnd: 11 });

    const italic = applyTableCellFormatShortcut("note", 0, 4, "i");
    expect(italic).toEqual({ value: "*note*", nextStart: 1, nextEnd: 5 });

    const link = applyTableCellFormatShortcut("docs", 0, 4, "k");
    expect(link).toEqual({ value: "[docs](https://)", nextStart: 7, nextEnd: 15 });
  });

  test("computeAutoPairAction handles (), [], [[]], {}, quotes, skip-over, and triple-backtick fences", () => {
    // Auto-close before EOL / whitespace / closing punctuation
    expect(computeAutoPairAction("", "", "(")).toEqual({ kind: "insert", insert: "()", caretOffset: 1 });
    expect(computeAutoPairAction("", " ", "[")).toEqual({ kind: "insert", insert: "[]", caretOffset: 1 });
    // Second `[` inside `[|]` produces `[[|]]` cleanly for wikilinks
    expect(computeAutoPairAction("[", "]", "[")).toEqual({ kind: "insert", insert: "[]", caretOffset: 1 });
    // Skip-over closing chars
    expect(computeAutoPairAction("foo", ")", ")")).toEqual({ kind: "skip" });
    expect(computeAutoPairAction("[[Page", "]", "]")).toEqual({ kind: "skip" });
    // Triple backtick fence flow: ` -> `` -> skip -> ``| -> 3rd ` returns null (default inserts single `)
    expect(computeAutoPairAction("", "", "`")).toEqual({ kind: "insert", insert: "``", caretOffset: 1 });
    expect(computeAutoPairAction("`", "`", "`")).toEqual({ kind: "skip" });
    expect(computeAutoPairAction("``", "", "`")).toBeNull();
    // Do not auto-close immediately before a word character or after backslash
    expect(computeAutoPairAction("", "a", "(")).toBeNull();
    expect(computeAutoPairAction("\\", "", "[")).toBeNull();
  });
});
