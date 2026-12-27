import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { getTagAutocompleteContext } from "../src/obsidianUtils";
import { collectOpenTasks } from "../src/OpenTasksModal";
import { MOBILE_THEMES, resolveEffectiveTheme, scaledFont } from "../src/theme";
import type { TrackrNode } from "../src/types";

const MOBILE_ROOT = path.resolve(import.meta.dir, "..");

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexToRgb(hexA));
  const l2 = relativeLuminance(hexToRgb(hexB));
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

describe("Mobile Delight Upgrade — Theme, Contrast & System Auto-Follow", () => {
  test("system theme follows OS light/dark color scheme cleanly", () => {
    expect(resolveEffectiveTheme("system", "light").id).toBe("notion-light");
    expect(resolveEffectiveTheme("system", "dark").id).toBe("notion");
    expect(resolveEffectiveTheme("system", null).id).toBe("notion");
    expect(resolveEffectiveTheme("tokyo-night", "light").id).toBe("tokyo-night");
  });

  test("primary accent button contrast meets WCAG AA (>= 4.5:1) across all themes", () => {
    for (const [id, pal] of Object.entries(MOBILE_THEMES)) {
      const ratio = contrastRatio(pal.accent, pal.accentText);
      expect(ratio, `Theme ${id} accent contrast ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("scaledFont scales typography consistently across compact/comfortable/spacious", () => {
    expect(scaledFont(15, 0.92)).toBeCloseTo(13.8, 1);
    expect(scaledFont(15, 1.0)).toBe(15);
    expect(scaledFont(15, 1.1)).toBeCloseTo(16.5, 1);
  });
});

describe("Mobile Delight Upgrade — Open Tasks Inbox Collector", () => {
  const mkNode = (overrides: Partial<TrackrNode>): TrackrNode => ({
    id: 1,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title: "Note",
    body_md: "",
    view_mode: "document",
    models: [],
    props: {},
    updated_at: "2026-12-27T10:00:00Z",
    ...overrides,
  });

  test("collects unchecked markdown checkboxes (skipping fences & done) and open task nodes", () => {
    const nodes: TrackrNode[] = [
      mkNode({
        id: 10,
        title: "Sprint Notes",
        body_md: [
          "- [ ] Ship mobile delight pass !urgent 2026-12-26 #mobile",
          "- [x] Completed item should be ignored",
          "```md",
          "- [ ] Inside code fence should be ignored",
          "```",
          "- [ ] Write regression tests !high #qa",
        ].join("\n"),
      }),
      mkNode({
        id: 11,
        title: "Fix iOS keyboard appearance",
        models: ["Task"],
        props: { Done: false, Due: "2026-12-27", Priority: "high", Tags: "ios" },
      }),
      mkNode({
        id: 12,
        title: "Already finished task",
        models: ["Task"],
        props: { Done: true, Due: "2026-12-25" },
      }),
      mkNode({
        id: 13,
        title: "Trashed task",
        models: ["Task"],
        props: { Done: false, _trashed: true },
      }),
    ];

    const tasks = collectOpenTasks(nodes);
    expect(tasks.length).toBe(3);
    // Earliest due date first
    expect(tasks[0].kind).toBe("checkbox");
    expect(tasks[0].dueIso).toBe("2026-12-26");
    expect(tasks[0].priority).toBe("urgent");
    expect(tasks[0].tags).toContain("mobile");

    expect(tasks[1].kind).toBe("node");
    expect(tasks[1].node.id).toBe(11);
    expect(tasks[1].dueIso).toBe("2026-12-27");
    expect(tasks[1].priority).toBe("high");
    expect(tasks[1].tags).toContain("ios");

    expect(tasks[2].kind).toBe("checkbox");
    expect(tasks[2].dueIso).toBe("");
    expect(tasks[2].priority).toBe("high");
  });
});

describe("Mobile Delight Upgrade — Editor Autocomplete & Source Guards", () => {
  test("getTagAutocompleteContext does not trigger on bare H1 # at line start", () => {
    expect(getTagAutocompleteContext("#", 1)).toBeNull();
    expect(getTagAutocompleteContext("  #", 3)).toBeNull();
    expect(getTagAutocompleteContext("# Heading", 2)).toBeNull();
    // Still triggers once a tag letter is typed or mid-line after text
    expect(getTagAutocompleteContext("#proj", 5)?.query).toBe("proj");
    expect(getTagAutocompleteContext("Notes #", 7)?.query).toBe("");
    expect(getTagAutocompleteContext("Notes #mob", 10)?.query).toBe("mob");
  });

  test("critical mobile UX regression guards remain wired across codebase", () => {
    const appJson = fs.readFileSync(path.join(MOBILE_ROOT, "app.json"), "utf8");
    expect(appJson).toContain('"scheme": "trackr"');
    expect(appJson).toContain('"action": "SEND"');

    const pageScreen = fs.readFileSync(path.join(MOBILE_ROOT, "src/PageScreen.tsx"), "utf8");
    expect(pageScreen).toContain("selection={programmaticSelection}");
    expect(pageScreen).toContain("editingBlockRange={");
    expect(pageScreen).toContain('keyboardDismissMode="interactive"');
    expect(pageScreen).toContain("titleScrolledPast");

    const blockStudio = fs.readFileSync(path.join(MOBILE_ROOT, "src/BlockStudioModals.tsx"), "utf8");
    expect(blockStudio).toContain('if (k === "tasks") return "tasks"');
    expect(blockStudio).toContain('if (k === "form") return "form"');

    const canvas = fs.readFileSync(path.join(MOBILE_ROOT, "src/CanvasEditor.tsx"), "utf8");
    expect(canvas).toContain("touches?.length ?? 1) === 1");
    expect(canvas).toContain("scheduleResizePreview");

    const collection = fs.readFileSync(path.join(MOBILE_ROOT, "src/CollectionView.tsx"), "utf8");
    expect(collection).toContain('"chronicle"');
    expect(collection).toContain("tableScrollXAnim");

    const appTsx = fs.readFileSync(path.join(MOBILE_ROOT, "src/App.tsx"), "utf8");
    expect(appTsx).toContain("useSheetMounted");
    expect(appTsx).toContain("OpenTasksModal");
    expect(appTsx).toContain("Linking.getInitialURL");
    expect(appTsx).toContain("onActiveUrlChanged");
    expect(appTsx).toContain("handleStartLocalVault");
    expect(appTsx).toContain("onAutoEditConsumed={handleAutoEditConsumed}");
  });
});
