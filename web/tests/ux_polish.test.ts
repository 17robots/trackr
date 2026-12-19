import { describe, expect, test } from "bun:test";
import {
  addTextCell,
  addTextCellBelow,
  bodyRows,
  dropBlockAtColumnEnd,
  dropBlockOnBlock,
  dropBlockOnTextLine,
  dropTextLineAtColumnEnd,
  dropTextLineOnBlock,
  dropTextLineOnTextLine,
  equalizeRow,
  insertTextRow,
  landingAfterDelete,
  moveBlockHorizontally,
  moveTextIntoRow,
  normalizeBlockMarkers,
  pairRowColumns,
  placeBlockAtTextCell,
  removeBlockFromBody,
  resizeRowColumns,
  setTextCell,
} from "../src/docEmbeds";
import { backdropCloser } from "../src/modals/backdropCloser";

describe("UX polish: row pairing & modal backdrop closing", () => {
  test("pairRow prefers the row with room on a distance tie when the other row is full", () => {
    const doc = [
      ":::trackr-row 3:1 3:2 3:3 3:4:::",
      ":::trackr-embed 5:::",
      ":::trackr-row 6:6 6:7:::",
    ].join("\n");
    expect(pairRowColumns(doc, 5)).toBe(2);
    expect(moveBlockHorizontally(doc, 5, 1)).toBe([
      ":::trackr-row 3:1 3:2 3:3 3:4:::",
      ":::trackr-row 4:6 4:7 4:5:::",
    ].join("\n"));
  });

  test("moveTextIntoRow pairs a paragraph with the row below when the equidistant row above has 4 columns", () => {
    const doc = [
      ":::trackr-row 3:1 3:2 3:3 3:4:::",
      "hello note",
      ":::trackr-row 6:6 6:7:::",
    ].join("\n");
    const res = moveTextIntoRow(doc, 1, 1);
    expect(res.item).toBe(-1);
    expect(res.body).toContain(":::trackr-row 4:6 4:7 4:text");
    expect(res.body).toContain("hello note");
  });

  test("backdropCloser ignores drag-out clicks that started inside the dialog", () => {
    let closed = 0;
    const handlers = backdropCloser(() => {
      closed += 1;
    });
    const backdrop = { id: "backdrop" };
    const inner = { id: "inner" };

    // Drag selection starting inside the dialog and ending on the backdrop: must NOT close
    handlers.onPointerDown({ target: inner, currentTarget: backdrop } as unknown as PointerEvent);
    handlers.onMouseDown({ target: inner, currentTarget: backdrop } as unknown as MouseEvent);
    handlers.onClick({ target: backdrop, currentTarget: backdrop } as unknown as MouseEvent);
    expect(closed).toBe(0);

    // Deliberate click starting and ending on the backdrop: closes
    handlers.onPointerDown({ target: backdrop, currentTarget: backdrop } as unknown as PointerEvent);
    handlers.onMouseDown({ target: backdrop, currentTarget: backdrop } as unknown as MouseEvent);
    handlers.onClick({ target: backdrop, currentTarget: backdrop } as unknown as MouseEvent);
    expect(closed).toBe(1);

    // Programmatic click without pointerdown (e.g. swipe dismiss): closes
    handlers.onClick({ target: backdrop, currentTarget: backdrop } as unknown as MouseEvent);
    expect(closed).toBe(2);
  });
});

describe("Multi-row & multi-column text layouts mixed with blocks", () => {
  test("insertTextRow creates 2/3/4 columns and 2x2 text grids that persist with zero blocks", () => {
    const two = insertTextRow("Intro", 2, 1);
    expect(two.item).toBe(-1);
    expect(two.body).toBe("Intro\n\n:::trackr-row 6:text 6:text:::");
    expect(normalizeBlockMarkers(two.body, [])).toBe("Intro\n\n:::trackr-row 6:text 6:text:::\n");

    const grid = insertTextRow("", 2, 2);
    expect(grid.item).toBe(-1);
    expect(grid.body).toBe(":::trackr-row 6:text,text 6:text,text:::");
    const rows = bodyRows(grid.body, () => false);
    expect(rows).toHaveLength(1);
    expect(rows[0].lead).toBe(-1);
    expect(rows[0].row).toEqual([
      { w: 6, ids: [-1, -2] },
      { w: 6, ids: [-3, -4] },
    ]);
  });

  test("pure-text rows support resizing, equalizing, stacking text below, and adding columns beside", () => {
    let body = insertTextRow("", 2, 1).body;
    body = setTextCell(body, -1, "Left");
    body = setTextCell(body, -2, "Right");
    expect(body).toBe(":::trackr-row 6:text 6:text\n\nLeft\n\n:::trackr-text:::\n\nRight\n\n:::");

    // Resize and equalize by negative lead id
    body = resizeRowColumns(body, -1, 0, 8, 4);
    expect(body).toContain(":::trackr-row 8:text 4:text");
    body = equalizeRow(body, -1);
    expect(body).toContain(":::trackr-row 6:text 6:text");

    // Stack a second text cell directly below Left (multi-row inside column 1)
    const stacked = addTextCellBelow(body, -1);
    expect(stacked.item).toBe(-2);
    body = setTextCell(stacked.body, -2, "Under Left");
    expect(body).toBe(
      ":::trackr-row 6:text,text 6:text\n\nLeft\n\n:::trackr-text:::\n\nUnder Left\n\n:::trackr-text:::\n\nRight\n\n:::",
    );

    // Add a 3rd text column beside Right
    const three = addTextCell(body, -3);
    expect(three.item).toBe(-4);
    expect(three.body).toContain(":::trackr-row 4:text,text 4:text 4:text");
  });

  test("mixing blocks with pure-text rows via placeBlockAtTextCell and drag-drop", () => {
    // 1. Typing /board inside an empty text cell replaces that cell with the new block
    let body = ":::trackr-row 6:text 6:text\n\nNotes\n\n:::trackr-text:::\n\n:::\n\n:::trackr-embed 42:::";
    body = placeBlockAtTextCell(body, 42, -2, true);
    expect(body).toBe(":::trackr-row 6:text 6:42\n\nNotes\n\n:::");

    // 2. Typing /table inside a non-empty text cell stacks the block right beneath that text
    body = `${body}\n\n:::trackr-embed 55:::`;
    body = placeBlockAtTextCell(body, 55, -1, true);
    expect(body).toBe(":::trackr-row 6:text,55 6:42\n\nNotes\n\n:::");

    // 3. Dropping a standalone block onto a pure-text row column end mixes them cleanly
    const pureAndBlock = ":::trackr-row 6:text 6:text\n\nA\n\n:::trackr-text:::\n\nB\n\n:::\n\n:::trackr-embed 99:::";
    expect(dropBlockAtColumnEnd(pureAndBlock, 99, -1, 1)).toBe(
      ":::trackr-row 6:text 6:text,99\n\nA\n\n:::trackr-text:::\n\nB\n\n:::",
    );
    expect(dropBlockOnBlock(pureAndBlock, 99, -1, "right")).toBe(
      ":::trackr-row 4:text 4:99 4:text\n\nA\n\n:::trackr-text:::\n\nB\n\n:::",
    );
  });

  test("deleting cells from pure-text rows keeps multi-column rows alive and dissolves lone cells", () => {
    const three = ":::trackr-row 4:text 4:text 4:text\n\nA\n\n:::trackr-text:::\n\nB\n\n:::trackr-text:::\n\nC\n\n:::";
    const afterTwo = removeBlockFromBody(three, -2);
    expect(afterTwo).toBe(":::trackr-row 6:text 6:text\n\nA\n\n:::trackr-text:::\n\nC\n\n:::");
    expect(landingAfterDelete(three, afterTwo, -2)).toEqual({ item: -2 });

    // Deleting one of the last two cells leaves a single cell, which dissolves cleanly back to plain text
    const afterOne = removeBlockFromBody(afterTwo, -2);
    expect(afterOne).toBe("A");
    expect(landingAfterDelete(afterTwo, afterOne, -2)).toEqual({ line: 0 });
  });

  test("dragging headings and paragraphs onto collections or other text creates columns cleanly", () => {
    const doc = "# My Heading\n\n:::trackr-embed 7:::";

    // 1. Drag heading (line 0) onto the left or right of collection 7
    const headingLeft = dropTextLineOnBlock(doc, 0, 7, "left");
    expect(headingLeft.body).toBe(":::trackr-row 6:text 6:7\n\n# My Heading\n\n:::");
    expect(headingLeft.item).toBe(-1);

    const headingRight = dropTextLineOnBlock(doc, 0, 7, "right");
    expect(headingRight.body).toBe(":::trackr-row 6:7 6:text\n\n# My Heading\n\n:::");

    // 2. Drag collection 7 onto the left or right edge of the heading (line 0)
    const blockRightOfHeading = dropBlockOnTextLine(doc, 7, 0, "right");
    expect(blockRightOfHeading.body).toBe(":::trackr-row 6:text 6:7\n\n# My Heading\n\n:::");
    expect(blockRightOfHeading.item).toBe(7);

    const blockLeftOfHeading = dropBlockOnTextLine(doc, 7, 0, "left");
    expect(blockLeftOfHeading.body).toBe(":::trackr-row 6:7 6:text\n\n# My Heading\n\n:::");

    // 3. Drag one heading beside another heading/paragraph to create 2 text columns
    const twoHeadings = "# Left Heading\n\n## Right Heading";
    const paired = dropTextLineOnTextLine(twoHeadings, 0, 2, "left");
    expect(paired.body).toBe(
      ":::trackr-row 6:text 6:text\n\n# Left Heading\n\n:::trackr-text:::\n\n## Right Heading\n\n:::",
    );

    // 4. Drag a heading to the bottom of an existing column in a multi-column row
    const aboveRow = "# Summary\n\n:::trackr-row 6:7 6:8:::";
    const tailed = dropTextLineAtColumnEnd(aboveRow, 0, 7, 1);
    expect(tailed.body).toBe(":::trackr-row 6:7 6:8,text\n\n# Summary\n\n:::");
  });

  test("Alt+Left / Alt+Right on plain headings and paragraphs creates a 2-column row even with no existing row", () => {
    const doc = "# This Is Me Typing\n\nHello World";

    // Alt+Left on heading puts heading on the left, Hello World on the right
    const leftPair = moveTextIntoRow(doc, 0, -1);
    expect(leftPair).toEqual({
      body: ":::trackr-row 6:text 6:text\n\n# This Is Me Typing\n\n:::trackr-text:::\n\nHello World\n\n:::",
      item: -1,
      line: null,
      cellLine: 0,
    });
    expect(bodyRows(leftPair.body)).toHaveLength(1);

    // Alt+Right on heading puts Hello World on the left, heading on the right
    const rightPair = moveTextIntoRow(doc, 0, 1);
    expect(rightPair).toEqual({
      body: ":::trackr-row 6:text 6:text\n\nHello World\n\n:::trackr-text:::\n\n# This Is Me Typing\n\n:::",
      item: -2,
      line: null,
      cellLine: 0,
    });

    // Solo heading with no neighbor splits into 2 columns with a fresh blank column beside it
    const solo = moveTextIntoRow("# Solo Heading", 0, -1);
    expect(solo.item).toBe(-1);
    const soloRows = bodyRows(solo.body);
    expect(soloRows).toHaveLength(1);
    expect(soloRows[0].texts.get(-1)).toBe("# Solo Heading");
    expect(soloRows[0].texts.get(-2)).toBe("");
  });

  test("logical Markdown block separation: stacked headings/lines split cleanly, while lists/callouts/tables/folded sections stay grouped", () => {
    // 1. Stacked headings with no blank line between them split cleanly into 2 columns
    const stackedHeadings = "# Hello World\n## Text Part 2";
    const splitHeadings = moveTextIntoRow(stackedHeadings, 0, -1);
    expect(splitHeadings.body).toBe(
      ":::trackr-row 6:text 6:text\n\n# Hello World\n\n:::trackr-text:::\n\n## Text Part 2\n\n:::",
    );
    const draggedHeadings = dropTextLineOnTextLine(stackedHeadings, 0, 1, "right");
    expect(draggedHeadings.body).toBe(
      ":::trackr-row 6:text 6:text\n\n## Text Part 2\n\n:::trackr-text:::\n\n# Hello World\n\n:::",
    );

    // 2. Single-Enter plain text lines separate cleanly too
    const plainLines = "Hello World\nText Part 2";
    expect(moveTextIntoRow(plainLines, 0, -1).body).toBe(
      ":::trackr-row 6:text 6:text\n\nHello World\n\n:::trackr-text:::\n\nText Part 2\n\n:::",
    );

    // 3. Unfolded heading + body separates; folded heading (explicit endLine) moves the whole section together
    const sections = "# Section A\nNotes A\n- bullet 1\n\n# Section B\nNotes B";
    expect(moveTextIntoRow(sections, 0, -1).body).toContain(
      ":::trackr-row 6:text 6:text\n\n# Section A\n\n:::trackr-text:::\n\nNotes A\n\n:::",
    );
    const foldedMove = dropTextLineOnTextLine(sections, 0, 4, "left", 2, 5);
    expect(foldedMove.body).toBe(
      ":::trackr-row 6:text 6:text\n\n# Section A\nNotes A\n- bullet 1\n\n:::trackr-text:::\n\n# Section B\nNotes B\n\n:::",
    );

    // 4. Folded section stops safely before an embedded row (never swallows blocks)
    const withBlock = "# Section\nIntro\n:::trackr-embed 9:::\nOutro";
    const safeFold = moveTextIntoRow(withBlock, 0, -1, 3);
    expect(safeFold.body).toBe(":::trackr-row 6:text 6:9\n\n# Section\nIntro\n\n:::\nOutro");

    // 5. Naturally multi-line constructs stay grouped: tight lists, callouts/quotes, and Markdown tables
    const listDoc = "- one\n  - nested\n- two\nAfter";
    expect(moveTextIntoRow(listDoc, 1, -1).body).toBe(
      ":::trackr-row 6:text 6:text\n\n- one\n  - nested\n- two\n\n:::trackr-text:::\n\nAfter\n\n:::",
    );

    const calloutDoc = "> [!note] Tip\n> Keep it simple\nAfter";
    expect(moveTextIntoRow(calloutDoc, 0, -1).body).toBe(
      ":::trackr-row 6:text 6:text\n\n> [!note] Tip\n> Keep it simple\n\n:::trackr-text:::\n\nAfter\n\n:::",
    );

    const tableDoc = "| A | B |\n| --- | --- |\n| 1 | 2 |\nAfter";
    expect(moveTextIntoRow(tableDoc, 0, -1).body).toBe(
      ":::trackr-row 6:text 6:text\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n:::trackr-text:::\n\nAfter\n\n:::",
    );

    // 6. Divider stays its own single-line block
    const hrDoc = "---\nAfter";
    expect(moveTextIntoRow(hrDoc, 0, -1).body).toBe(
      ":::trackr-row 6:text 6:text\n\n---\n\n:::trackr-text:::\n\nAfter\n\n:::",
    );
  });
});
