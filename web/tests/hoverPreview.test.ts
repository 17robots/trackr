import { describe, expect, test } from "bun:test";
import type { TrackrNode } from "../src/api";
import { parseMarkdownBlocks } from "../src/markdownHelpers";
import {
  computeHoverCardPosition,
  resolveHoverPreviewTarget,
  sliceBlocksFromHeading,
  stripEmbedMarkersForPreview,
} from "../src/hoverPreviewLogic";
import { loadHoverPreviewMode, saveHoverPreviewMode } from "../src/workspacePrefs";
import { isDragLeavingElement } from "../src/dragTransfer";

function makeNode(id: number, title: string, body_md = ""): TrackrNode {
  return {
    id,
    workspace_id: 1,
    kind: "page",
    parent_id: null,
    title,
    body_md,
    view_mode: "page",
    props: {},
    models: [],
    updated_at: "2026-01-01T00:00:00Z",
  };
}

interface FakeEl {
  tagName: string;
  isContentEditable?: boolean;
  dataset: Record<string, string | undefined>;
  classes: string[];
  parent?: FakeEl | null;
  closest: (selector: string) => FakeEl | null;
  contains: (other: unknown) => boolean;
}

function makeEl(
  opts: {
    tagName?: string;
    isContentEditable?: boolean;
    dataset?: Record<string, string | undefined>;
    classes?: string[];
    parent?: FakeEl | null;
  } = {},
): FakeEl {
  const el: FakeEl = {
    tagName: (opts.tagName ?? "DIV").toUpperCase(),
    isContentEditable: opts.isContentEditable ?? false,
    dataset: opts.dataset ?? {},
    classes: opts.classes ?? [],
    parent: opts.parent ?? null,
    contains(other: unknown) {
      let cur = other as FakeEl | null | undefined;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parent;
      }
      return false;
    },
    closest(selector: string) {
      const parts = selector.split(",").map((s) => s.trim());
      let cur: FakeEl | null | undefined = el;
      while (cur) {
        for (const p of parts) {
          if (matchesSimple(cur, p)) return cur;
        }
        cur = cur.parent;
      }
      return null;
    },
  };
  return el;
}

function matchesSimple(el: FakeEl, sel: string): boolean {
  // Handle tag names, .class, [attr], .class[attr], [contenteditable='true']
  if (sel === "[contenteditable='true']") return Boolean(el.isContentEditable);
  const attrMatch = sel.match(/\[([a-z0-9-]+)(?:=['"]?([^'"\]]+)['"]?)?\]/i);
  let rest = sel;
  if (attrMatch) {
    rest = sel.slice(0, attrMatch.index) + sel.slice((attrMatch.index ?? 0) + attrMatch[0].length);
    const attrName = attrMatch[1];
    const camel = attrName.replace(/^data-/, "").replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    if (el.dataset[camel] === undefined) return false;
  }
  const classMatches = rest.match(/\.[a-z0-9_-]+/gi) ?? [];
  for (const cm of classMatches) {
    if (!el.classes.includes(cm.slice(1))) return false;
  }
  const tagOnly = rest.replace(/\.[a-z0-9_-]+/gi, "").trim();
  if (tagOnly && el.tagName !== tagOnly.toUpperCase()) return false;
  return classMatches.length > 0 || Boolean(attrMatch) || Boolean(tagOnly);
}

describe("PageHoverPreview helpers", () => {
  const n1 = makeNode(1, "Erganhelm", "# Overview\nMain hub\n## Factions\nSilver Hand");
  const n2 = makeNode(2, "Kaelen", "Ranger captain");
  const nodes = [n1, n2];
  const byId = new Map(nodes.map((n) => [n.id, n]));

  test("resolves explicit data-preview-node-id, wikilinks with #Heading, sidebar items, and collection cards", () => {
    const rightSidebar = makeEl({ classes: ["right-sidebar"] });
    const relBtn = makeEl({
      tagName: "button",
      classes: ["right-rel-item-btn"],
      dataset: { previewNodeId: "2" },
      parent: rightSidebar,
    });
    const r1 = resolveHoverPreviewTarget(relBtn as unknown as EventTarget, nodes, byId, 1);
    expect(r1?.node.id).toBe(2);
    expect(r1?.placement).toBe("left");
    expect(r1?.kind).toBe("explicit");

    // Wikilink inside contenteditable CodeMirror still resolves with heading anchor
    const cmEditor = makeEl({ isContentEditable: true });
    const wiki = makeEl({
      tagName: "span",
      classes: ["cm-md-wikilink"],
      dataset: { target: "Erganhelm#Factions" },
      parent: cmEditor,
    });
    const r2 = resolveHoverPreviewTarget(wiki as unknown as EventTarget, nodes, byId, 2);
    expect(r2?.node.id).toBe(1);
    expect(r2?.heading).toBe("Factions");
    expect(r2?.kind).toBe("link");

    // Left sidebar skips currently active page, previews other pages to the right
    const sidebar = makeEl({ classes: ["sidebar"] });
    const activeRow = makeEl({ dataset: { sidebarNodeId: "1" }, parent: sidebar });
    const otherRow = makeEl({ dataset: { sidebarNodeId: "2" }, parent: sidebar });
    expect(resolveHoverPreviewTarget(activeRow as unknown as EventTarget, nodes, byId, 1)).toBeNull();
    const r3 = resolveHoverPreviewTarget(otherRow as unknown as EventTarget, nodes, byId, 1);
    expect(r3?.node.id).toBe(2);
    expect(r3?.placement).toBe("right");
    expect(r3?.kind).toBe("sidebar");

    // Suppresses inside popovers, hover card itself, and unlink buttons
    const popover = makeEl({ classes: ["base-popover"] });
    const insidePopover = makeEl({ dataset: { previewNodeId: "2" }, parent: popover });
    expect(resolveHoverPreviewTarget(insidePopover as unknown as EventTarget, nodes, byId, 1)).toBeNull();

    const unlinkInside = makeEl({ classes: ["relation-unlink-btn"], parent: relBtn });
    expect(resolveHoverPreviewTarget(unlinkInside as unknown as EventTarget, nodes, byId, 1)).toBeNull();
  });

  test("resolves nested hover targets inside pinned cards while excluding self and nested cards", () => {
    const pinnedCard = makeEl({ classes: ["wikilink-hover-card", "pinned"] });
    const linkInsidePinned = makeEl({
      classes: ["md-wikilink"],
      dataset: { target: "Kaelen#Bio" },
      parent: pinnedCard,
    });
    // Without allowInsidePinnedCard, suppressed inside any hover card
    expect(resolveHoverPreviewTarget(linkInsidePinned as unknown as EventTarget, nodes, byId, 1)).toBeNull();

    // With allowInsidePinnedCard, resolves Kaelen#Bio with right placement
    const nestedHit = resolveHoverPreviewTarget(linkInsidePinned as unknown as EventTarget, nodes, byId, 1, {
      allowInsidePinnedCard: true,
      excludeNodeId: 1,
    });
    expect(nestedHit?.node.id).toBe(2);
    expect(nestedHit?.heading).toBe("Bio");
    expect(nestedHit?.placement).toBe("right");

    // Self-reference to the pinned card's own node is excluded
    const selfHit = resolveHoverPreviewTarget(linkInsidePinned as unknown as EventTarget, nodes, byId, 1, {
      allowInsidePinnedCard: true,
      excludeNodeId: 2,
    });
    expect(selfHit).toBeNull();

    // Targets inside a nested hover card do not recurse further
    const nestedCard = makeEl({ classes: ["wikilink-hover-card", "nested"] });
    const deepLink = makeEl({
      classes: ["md-wikilink"],
      dataset: { target: "Kaelen" },
      parent: nestedCard,
    });
    expect(
      resolveHoverPreviewTarget(deepLink as unknown as EventTarget, nodes, byId, 1, {
        allowInsidePinnedCard: true,
        excludeNodeId: 1,
      }),
    ).toBeNull();
  });

  test("computeHoverCardPosition docks cleanly beside sidebars and flips vertically near bottom edge", () => {
    const rightPos = computeHoverCardPosition({ left: 10, right: 240, top: 100, bottom: 128 }, "right", 1400, 900);
    expect(rightPos.left).toBe(250);
    expect(rightPos.top).toBe(92);

    const leftPos = computeHoverCardPosition({ left: 1120, right: 1380, top: 120, bottom: 148 }, "left", 1400, 900);
    expect(leftPos.left).toBe(1120 - 392 - 10);

    // Near bottom edge -> flips above trigger and anchors bottom snugly above trigger
    const flipPos = computeHoverCardPosition({ left: 300, right: 420, top: 820, bottom: 844 }, "vertical", 1400, 900);
    expect(flipPos.top).toBeLessThan(820);
    expect(flipPos.bottom).toBe(900 - 820 + 8);
  });

  test("isDragLeavingElement ignores internal child transitions and WebKitGTK null relatedTarget inside rect", () => {
    const child = { tagName: "SPAN" };
    const host = {
      contains: (node: unknown) => node === child,
      getBoundingClientRect: () => ({ left: 100, right: 300, top: 50, bottom: 150, width: 200, height: 100 }),
    };
    // Moving into a child element should NOT count as leaving
    expect(
      isDragLeavingElement({ currentTarget: host, relatedTarget: child, clientX: 150, clientY: 80 } as unknown as DragEvent),
    ).toBe(false);
    // WebKitGTK null relatedTarget while pointer is still inside rect should NOT count as leaving
    expect(
      isDragLeavingElement({ currentTarget: host, relatedTarget: null, clientX: 150, clientY: 80 } as unknown as DragEvent),
    ).toBe(false);
    // Pointer outside rect DOES count as leaving
    expect(
      isDragLeavingElement({ currentTarget: host, relatedTarget: null, clientX: 50, clientY: 80 } as unknown as DragEvent),
    ).toBe(true);
    // Moving to an unrelated element DOES count as leaving
    expect(
      isDragLeavingElement({ currentTarget: host, relatedTarget: { tagName: "DIV" }, clientX: 150, clientY: 80 } as unknown as DragEvent),
    ).toBe(true);
  });

  test("strips :::trackr-embed markers and slices markdown blocks at #Heading", () => {
    const raw = "# Overview\n:::trackr-embed 185:::\nIntro text\n## Factions\nSilver Hand\n:::";
    const cleaned = stripEmbedMarkersForPreview(raw);
    expect(cleaned).not.toContain("trackr-embed");
    const blocks = parseMarkdownBlocks(cleaned);
    const sliced = sliceBlocksFromHeading(blocks, "Factions");
    expect(sliced[0]).toMatchObject({ kind: "heading", text: "Factions" });
    expect(sliced[1]).toMatchObject({ kind: "para", text: "Silver Hand" });
  });

  test("persists HoverPreviewMode preference defaulting to always", () => {
    const store = new Map<string, string>();
    const origLS = globalThis.localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    try {
      expect(loadHoverPreviewMode()).toBe("always");
      saveHoverPreviewMode("mod");
      expect(loadHoverPreviewMode()).toBe("mod");
      saveHoverPreviewMode("off");
      expect(loadHoverPreviewMode()).toBe("off");
    } finally {
      (globalThis as Record<string, unknown>).localStorage = origLS;
    }
  });
});
