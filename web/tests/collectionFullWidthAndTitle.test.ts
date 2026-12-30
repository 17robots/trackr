import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isInternalPropKey } from "../src/api/fields";

const WEB_SRC = join(import.meta.dir, "..", "src");

function readSrc(rel: string): string {
  return readFileSync(join(WEB_SRC, rel), "utf8");
}

describe("full-width collections and optional hidden page title", () => {
  test("_hide_title is treated as an internal display prop", () => {
    expect(isInternalPropKey("_hide_title")).toBe(true);
    expect(isInternalPropKey("full_width")).toBe(true);
  });

  test("NodePageView derives full-bleed collection layout and hide-title state", () => {
    const src = readSrc("NodePageView.tsx");
    expect(src).toContain("isCollectionFullBleed");
    expect(src).toContain('primaryDbItemWidth() === "full"');
    expect(src).toContain('isCollectionFullBleed() ? "full-bleed" : ""');
    expect(src).toContain('props.node.props._hide_title === "true"');
    expect(src).toContain('isTitleHidden() ? "hide-title" : ""');
    expect(src).toContain('detail.command === "page:toggle-title"');
    expect(src).toContain("onSetFullWidth={isCanvasPageNode(props.node) ? undefined : setItemFullWidth}");
    expect(src).toContain("onSetHideTitle={setTitleHidden}");
  });

  test("PageHeader, PageMenu, PageSettingsView, PagePeek, and CommandPalette expose hide-title controls", () => {
    const headerSrc = readSrc("PageHeader.tsx");
    expect(headerSrc).toContain('props.hideTitle ? "title-hidden" : ""');
    expect(headerSrc).toContain("<Show when={!props.hideTitle}>");

    const menuSrc = readSrc("PageMenu.tsx");
    expect(menuSrc).toContain("onSetHideTitle");
    expect(menuSrc).toContain("Hide page title");

    const settingsSrc = readSrc("PageSettingsView.tsx");
    expect(settingsSrc).toContain("Hide page title");
    expect(settingsSrc).toContain('props.page.props._hide_title === "true"');

    const peekSrc = readSrc("PagePeek.tsx");
    expect(peekSrc).toContain('detail.command === "page:toggle-title"');
    expect(peekSrc).toContain("hideTitle={isTitleHidden()}");

    const paletteSrc = readSrc("CommandPalette.tsx");
    expect(paletteSrc).toContain('id: "cmd:toggle-title"');
    expect(paletteSrc).toContain('runPage("page:toggle-title")');
  });

  test("collection toolbar ↔ Full syncs full_width on collection pages and TableView footer uses table-add-col-td", () => {
    const baseSrc = readSrc("canvas/collectionBase.tsx");
    expect(baseSrc).toContain('if (isFullPageDb() && props.page)');
    expect(baseSrc).toContain('props.onQuickPropChange?.(props.page, "full_width"');

    const tableSrc = readSrc("collection/TableView.tsx");
    expect(tableSrc).toContain('class="table-summary-cell table-add-col-td"');
  });

  test("CSS defines edge-to-edge full-bleed collection layout and collapses idle empty props when title is hidden", () => {
    const pageCss = readSrc("styles/04-page.css");
    expect(pageCss).toContain(".node-page-scroll.node-page-scroll-fullpage-db.full-bleed");
    expect(pageCss).toContain(".page-header.title-hidden");
    expect(pageCss).toContain(":is(.node-page-inner.fullpage-db, .node-page-inner.hide-title)");

    const controlsCss = readSrc("styles/03-collections-controls.css");
    expect(controlsCss).toContain(".node-page-inner.fullpage-db.full-bleed .collection-block.fullpage .table-wrap");
    expect(controlsCss).toContain("border-left: none;");
    expect(controlsCss).toContain("border-right: none;");
    expect(controlsCss).toContain("width: 36px;");
    for (const cls of [
      ".tracker-view",
      ".split-view",
      ".atlas-view",
      ".cgraph-view",
      ".chr-root",
      ".chart-view",
      ".heatmap-view",
      ".board-view",
      ".list-view",
      ".cards-view",
      ".calendar-view",
      ".timeline-view",
      ".feed-view",
      ".matrix-view",
      ".tree-view",
      ".lightbox-view",
    ]) {
      expect(controlsCss).toContain(cls);
    }
  });
});
