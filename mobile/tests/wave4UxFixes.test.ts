import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { setupMobileTestMocks } from "./setupMocks";
import type { BaseViewStyle, TrackrNode } from "../src/types";

setupMobileTestMocks();

const { formatFriendlyFilterValue, TOP_MOBILE_VIEW_TYPE_DEFS, MORE_VIEW_TYPE_DEFS } = await import(
  "../src/CollectionViewConfigSheet"
);
const { TOP_MOBILE_VIEW_STYLE_CHOICES, MORE_VIEW_STYLE_CHOICES } = await import(
  "../src/BlockStudioModals"
);
const { BASIC_PROPERTY_TYPES, ADVANCED_PROPERTY_TYPES, ALL_PROPERTY_TYPES } = await import(
  "../src/CollectionPropertiesSheet"
);
const { parseSearchQuery, formatFriendlyRegexError } = await import("../src/SearchModal");
const { resolveTrashedNodePath, extractTrashPreviewSnippet } = await import("../src/TrashModal");
const { TIMELINE_ZOOM_CONFIG } = await import("../src/collection/views/TimelineView");

const MOBILE_ROOT = path.resolve(import.meta.dir, "..");
const readSrc = (rel: string) => fs.readFileSync(path.join(MOBILE_ROOT, "src", rel), "utf8");

function mkNode(overrides: Partial<TrackrNode> & { id: number }): TrackrNode {
  return {
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title: "Page",
    body_md: "",
    view_mode: "document",
    models: [],
    props: {},
    updated_at: "2026-12-30T10:00:00Z",
    ...overrides,
  };
}

describe("Wave 4 Mobile UX Fixes", () => {
  test("[TM2] Inline Sort/Quick Filter chips, friendly filter values, and collapsible Advanced section", () => {
    expect(formatFriendlyFilterValue("{{user}}")).toBe("Me");
    expect(formatFriendlyFilterValue("me()")).toBe("Me");
    expect(formatFriendlyFilterValue("{{self}}")).toBe("This page");
    expect(formatFriendlyFilterValue("2026-12-30")).toBe("Dec 30, 2026");
    expect(formatFriendlyFilterValue("High")).toBe("High");

    const cv = readSrc("CollectionView.tsx");
    expect(cv).toContain("quickFilterSheetOpen");
    expect(cv).toContain("Quick Filter");
    expect(cv).toContain("formatFriendlyFilterValue");
    expect(cv).toContain("Reset to manual order");

    const cfg = readSrc("CollectionViewConfigSheet.tsx");
    expect(cfg).toContain("Toggle Advanced view settings");
    expect(cfg).toContain("Filter Script &amp; Highlight Rules");
    expect(cfg).toContain("This Week");
    expect(cfg).toContain("Overdue");
    expect(cfg).not.toContain('label: "{{user}}"');
    expect(cfg).not.toContain('label: "{{self}}"');
    expect(cfg).not.toContain("YYYY-MM-DD or YYYY-MM-DDTHH:MM");
  });

  test("[TM7] Canvas 4-tool bar + More tray, Chronicle >=12px text & >=40px targets, Timeline Agenda default & >=44px columns", () => {
    expect(TIMELINE_ZOOM_CONFIG.week.dayW).toBeGreaterThanOrEqual(44);
    expect(TIMELINE_ZOOM_CONFIG.month.dayW).toBeGreaterThanOrEqual(44);
    expect(TIMELINE_ZOOM_CONFIG.quarter.dayW).toBeGreaterThanOrEqual(44);

    const timeline = readSrc("collection/views/TimelineView.tsx");
    expect(timeline).toContain('useState<"agenda" | "bars">("agenda")');
    expect(timeline).toContain('label: "Agenda"');
    expect(timeline).toContain('label: "Timeline"');

    const chronicle = readSrc("ChronicleView.tsx");
    expect(chronicle).not.toMatch(/fontSize:\s*(9(\.5)?|10(\.5)?|11(\.5)?)\b/);
    expect(chronicle).toContain("minWidth: 40");
    expect(chronicle).toContain("minHeight: 40");

    const canvas = readSrc("CanvasEditor.tsx");
    expect(canvas).toContain("moreToolsOpen");
    expect(canvas).toContain("More ▾");
    expect(canvas).toContain("primaryToolBtn");
    expect(canvas).toContain("moreToolsTray");
    expect(canvas).toContain("minHeight: 40");
  });

  test("[TM6] Top 5 mobile views first + More views (12), Basic vs Advanced property types, crisp SVG icons", () => {
    const expectedTop5: BaseViewStyle[] = ["table", "list", "board", "cards", "calendar"];
    expect(TOP_MOBILE_VIEW_STYLE_CHOICES.map((v) => v.type)).toEqual(expectedTop5);
    expect(MORE_VIEW_STYLE_CHOICES.length).toBe(12);
    expect(TOP_MOBILE_VIEW_TYPE_DEFS.map((v) => v.type)).toEqual(expectedTop5);
    expect(MORE_VIEW_TYPE_DEFS.length).toBe(12);

    expect(BASIC_PROPERTY_TYPES.length).toBe(7);
    expect(ADVANCED_PROPERTY_TYPES.length).toBe(8);
    expect(ALL_PROPERTY_TYPES.length).toBe(15);
    const crypticGlyphs = new Set(["v", "[]", "5*", "<>", "://", "[x]"]);
    for (const pt of ALL_PROPERTY_TYPES) {
      expect(crypticGlyphs.has(pt.glyph)).toBe(false);
    }

    const bsm = readSrc("BlockStudioModals.tsx");
    expect(bsm).toContain("More views (");
    expect(bsm).not.toContain("Initial View Type (A–Z)");
  });

  test("[TM2-12] CollectionPropertiesSheet >=40px row action menu, dirty discard guard, and plain-English ACL/Forms copy", () => {
    const cps = readSrc("CollectionPropertiesSheet.tsx");
    expect(cps).toContain("rowActionMenuBtn");
    expect(cps).toContain("minWidth: 40");
    expect(cps).toContain("minHeight: 40");
    expect(cps).toContain("openPropertyActions");
    expect(cps).toContain("confirmDiscardChanges");
    expect(cps).toContain("onDirtyChange");
    expect(cps).toContain("handleAttemptClose");
    expect(cps).toContain("handleAttemptBackToList");

    const acl = readSrc("PageAclFormsCards.tsx");
    expect(acl).toContain("Page & Sub-page Access");
    expect(acl).not.toContain("Subtree Read Access (ACL)");
    expect(acl).not.toContain("Restricted (* = none)");
    expect(acl).not.toContain("Public Intake Forms (/f/:token)");
  });

  test("[TM13] SearchModal defaults to literal matching (slashes safe), explicit Regex toggle, friendly regex errors", () => {
    // Literal mode (SearchModal default): slashes never trigger regex parsing or errors
    const dateQ = parseSearchQuery("12/30", { regexEnabled: false });
    expect(dateQ.regexError).toBeUndefined();
    expect(dateQ.regexFilters).toEqual([]);
    expect(dateQ.positiveTerms).toEqual(["12/30"]);

    const pathQ = parseSearchQuery("src/app /etc/hosts /[unclosed/", { regexEnabled: false });
    expect(pathQ.regexError).toBeUndefined();
    expect(pathQ.regexFilters).toEqual([]);
    expect(pathQ.positiveTerms).toEqual(["src/app", "/etc/hosts", "/[unclosed/"]);

    // Regex mode ON: raw pattern & /.../ work, invalid regex returns friendly plain English
    const regexOk = parseSearchQuery("FIX-\\d+", { regexEnabled: true, rawPatternAsRegex: true });
    expect(regexOk.regexError).toBeUndefined();
    expect(regexOk.regexFilters).toHaveLength(1);

    const regexBad = parseSearchQuery("[unclosed", { regexEnabled: true, rawPatternAsRegex: true });
    expect(regexBad.regexError).toBe("Unclosed bracket '[' in regex pattern.");
    expect(formatFriendlyRegexError(new SyntaxError("Invalid regular expression: /a(/ : Unterminated group"))).toBe(
      "Unmatched parentheses in regex pattern.",
    );

    const sm = readSrc("SearchModal.tsx");
    expect(sm).toContain("Search pages and tasks...");
    expect(sm).toContain("const [regexMode, setRegexMode] = useState(false)");
    expect(sm).toContain("Toggle regular expression search");
  });

  test("[TM12] ConnectScreen 2-card cold start, Advanced / Manual Server disclosure, and fixed Quick Interactive Tour copy", () => {
    const cs = readSrc("ConnectScreen.tsx");
    expect(cs).toContain("Start Locally (Offline)");
    expect(cs).toContain("Connect Server / Scan QR");
    expect(cs).toContain("Advanced / Manual Server");
    expect(cs).toContain("Quick Interactive Tour");
    expect(cs).not.toContain("Try Demo Mode");
  });

  test("[TM2-13] TrashModal surfaces block-fetch errors with Retry, resolves original path, and provides tap-to-preview", () => {
    const root = mkNode({ id: 1, title: "Projects", parent_id: null });
    const sub = mkNode({ id: 2, title: "Mobile", parent_id: 1 });
    const trashed = mkNode({ id: 3, title: "Spec", parent_id: 2, body_md: "# Plan\n\nShip Wave 4" });
    const orphan = mkNode({ id: 4, title: "Loose Note", parent_id: null });
    const byId = new Map<number, TrackrNode>([
      [1, root],
      [2, sub],
      [3, trashed],
      [4, orphan],
    ]);

    expect(resolveTrashedNodePath(trashed, byId)).toBe("Projects / Mobile");
    expect(resolveTrashedNodePath(orphan, byId)).toBe("Workspace root");
    expect(extractTrashPreviewSnippet(trashed.body_md)).toBe("Plan\n\nShip Wave 4");

    const tm = readSrc("TrashModal.tsx");
    expect(tm).toContain("blocksError");
    expect(tm).toContain("Unable to load trashed blocks");
    expect(tm).toContain("Retry loading trashed blocks");
    expect(tm).toContain("Trash Preview");
    expect(tm).toContain("Delete Permanently");
  });
});
