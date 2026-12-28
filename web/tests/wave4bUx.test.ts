import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { VIEW_TYPES } from "../src/collectionEngine";
import {
  classifyTrackrLayoutDirectiveLine,
  TRACKR_LAYOUT_DIRECTIVE_TOOLTIP,
} from "../src/editor/embedBlocks";
import { effectiveCombos } from "../src/hotkeys";

const WEB_SRC = resolve(import.meta.dir, "../src");

describe("Wave 4B UX declutter, layout guards & shortcut alignment", () => {
  test("ViewsPopover partitions all 17 views into 5 Core Views and 12 collapsible More Views", () => {
    const src = readFileSync(join(WEB_SRC, "collection/ViewsPopover.tsx"), "utf8");
    expect(src).toContain("CORE_VIEW_TYPE_IDS");
    expect(src).toContain("Core views");
    expect(src).toContain("More views (");
    expect(src).toContain("vs-more-views-toggle");
    const core = ["table", "board", "list", "cards", "calendar"];
    for (const id of core) {
      expect(VIEW_TYPES.some((v) => v.type === id)).toBe(true);
    }
    expect(VIEW_TYPES.length).toBe(17);
  });

  test("RightSidebar groups all 8 inspector tabs into 4 clean top-level groups with sub-toggles", () => {
    const src = readFileSync(join(WEB_SRC, "RightSidebar.tsx"), "utf8");
    expect(src).toContain("RIGHT_SIDEBAR_GROUPS");
    expect(src).toContain('label: "Outline"');
    expect(src).toContain('label: "Links & Graph"');
    expect(src).toContain('label: "Ask Vault"');
    expect(src).toContain('label: "Details"');
    expect(src).toContain("right-sidebar-subtabs");
    for (const sub of ['"backlinks"', '"outgoing"', '"graph"', '"properties"', '"tags"', '"comments"']) {
      expect(src).toContain(sub);
    }
  });

  test("Source-mode layout directive classifier guards :::trackr-row and :::trackr-embed lines", () => {
    expect(TRACKR_LAYOUT_DIRECTIVE_TOOLTIP).toContain("keep intact to preserve columns");
    expect(classifyTrackrLayoutDirectiveLine(":::trackr-embed 42:::", false)).toEqual({
      kind: "embed",
      nextOpenRow: false,
    });
    expect(classifyTrackrLayoutDirectiveLine(":::trackr-row 6:1,2 6:3:::", false)).toEqual({
      kind: "row",
      nextOpenRow: false,
    });
    expect(classifyTrackrLayoutDirectiveLine(":::trackr-row 8:4 4:text", false)).toEqual({
      kind: "row",
      nextOpenRow: true,
    });
    expect(classifyTrackrLayoutDirectiveLine(":::trackr-text:::", true)).toEqual({
      kind: "text",
      nextOpenRow: true,
    });
    expect(classifyTrackrLayoutDirectiveLine(":::", true)).toEqual({
      kind: "close",
      nextOpenRow: false,
    });
    expect(classifyTrackrLayoutDirectiveLine("Normal markdown text", false)).toBeNull();
  });

  test("Shared 17robots shortcuts expose Mod+K alongside Mod+P and Mod+, alongside Mod+Shift+,", () => {
    expect(effectiveCombos("commandPalette", {})).toEqual(["Mod+P", "Mod+K"]);
    expect(effectiveCombos("appSettings", {})).toEqual(["Mod+,", "Mod+Shift+,"]);
  });
});
