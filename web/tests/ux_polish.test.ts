import { describe, expect, test } from "bun:test";
import { moveBlockHorizontally, moveTextIntoRow, pairRowColumns } from "../src/docEmbeds";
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
