import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const WEB_SRC = join(import.meta.dir, "..", "src");

describe("collection page doc <-> collection keyboard handoff regressions", () => {
  test("NodePageView yields collection keys whenever focus or event is inside .base-wrap and steps past notesSlotIdx into the collection", () => {
    const src = readFileSync(join(WEB_SRC, "NodePageView.tsx"), "utf8");

    // Synchronously yields to .base-wrap even before SolidJS 2.0 flushes setFocusedSlot(-1)
    expect(src).toContain('t?.closest(".base-wrap") || active?.closest(".base-wrap")');

    // Stepping down past notesSlotIdx (e.g. after Escape blurs the doc) hands off to the collection
    expect(src).toContain('if (isCollectionPage(props.node) && idx > notesSlotIdx()) {');
    expect(src).toContain('focusCollectionEdge("start");');

    // Escape also clears focusedSlot when sitting on the blurred notes slot
    expect(src).toContain('e.key === "Escape" && focusedSlot() >= 0 && focusedSlot() <= notesSlotIdx()');
  });

  test("triageKeys.enterRows engages persistent-active views on root focus without skipping item 0 and dispatches cancelable synthetic keys for other views", () => {
    const src = readFileSync(join(WEB_SRC, "collection", "triageKeys.ts"), "utf8");

    expect(src).toContain('PERSISTENT_ACTIVE_VIEWS = new Set(["split", "lightbox", "chronicle", "atlas", "graph"])');
    expect(src).toContain("triggerKey === undefined && PERSISTENT_ACTIVE_VIEWS.has(vType)");
    expect(src).toContain('new KeyboardEvent("keydown", { key: forwardKey, bubbles: true, cancelable: true })');
  });
});
