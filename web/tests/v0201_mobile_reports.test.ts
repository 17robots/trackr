import { describe, expect, test } from "bun:test";
import { encodeFlatDcf, type PageBlock, type TrackrNode } from "../src/api";
import { buildQuickReportSpec, QUICK_REPORT_TEMPLATES } from "../src/reportBuilder/quickReportSpec";
import { backdropCloser } from "../src/reportBuilder/studioHelpers";

describe("v0.20.1 mobile modal dismiss & Quick Report wizard", () => {
  test("backdropCloser supports touch pointerdown and programmatic swipe-dismiss clicks", () => {
    let closed = 0;
    const handlers = backdropCloser(() => {
      closed += 1;
    });
    const el = {} as EventTarget;

    // 1. Touch pointerdown on backdrop followed by click closes
    handlers.onPointerDown({ target: el, currentTarget: el } as unknown as PointerEvent);
    handlers.onClick({ target: el, currentTarget: el, detail: 1 } as unknown as MouseEvent);
    expect(closed).toBe(1);

    // 2. Drag starting inside modal and ending on backdrop does NOT close
    const child = {} as EventTarget;
    handlers.onPointerDown({ target: child, currentTarget: el } as unknown as PointerEvent);
    handlers.onClick({ target: el, currentTarget: el, detail: 1 } as unknown as MouseEvent);
    expect(closed).toBe(1);

    // 3. Programmatic backdrop.click() from swipe-down gesture (detail === 0) closes cleanly
    handlers.onClick({ target: el, currentTarget: el, detail: 0 } as unknown as MouseEvent);
    expect(closed).toBe(2);
  });

  test("buildQuickReportSpec creates configured Summary Table and Notes Digest specs", () => {
    expect(QUICK_REPORT_TEMPLATES.length).toBe(4);
    const hub: TrackrNode = {
      id: 1,
      workspace_id: 1,
      parent_id: null,
      kind: "page",
      title: "Q4 Projects",
      body_md: "",
      view_mode: "collection",
      updated_at: "2026-12-15T12:00:00Z",
      models: [],
      props: {},
    };
    const blk: PageBlock = {
      id: 10,
      workspace_id: 1,
      container_id: 1,
      kind: "collection",
      config_dcf: encodeFlatDcf({ title: "Projects", scope: "local", collection_tag: "q4" }),
    };
    const row: TrackrNode = {
      id: 2,
      workspace_id: 1,
      parent_id: 1,
      kind: "page",
      title: "Launch Mobile",
      body_md: "Ready for release.",
      view_mode: "text",
      updated_at: "2026-12-15T12:00:00Z",
      models: [],
      props: { _collection: "q4", status: "Done", budget: 500, due: "2026-12-20" },
    };

    const summary = buildQuickReportSpec(
      {
        templateId: "summary",
        name: "Q4 Summary",
        collectionBlockId: 10,
        selectedColumns: ["title", "status", "budget"],
        filterField: "status",
        filterValue: "Done",
        askDateRange: true,
        dateField: "due",
      },
      hub,
      [blk],
      [hub, row],
    );
    const rules = summary.sources[0]?.filterRules ?? [];
    expect(rules.some((r) => r.field === "status" && r.op === "is" && r.value === "Done")).toBe(true);
    expect(rules.some((r) => r.field === "due" && r.op === "gte" && r.param === "start_date")).toBe(true);
    expect(rules.some((r) => r.field === "due" && r.op === "lte" && r.param === "end_date")).toBe(true);
    expect(summary.sources[0]?.dateField).toBeUndefined();
    expect(summary.sources[0]?.filterField).toBeUndefined();
    expect(summary.params.some((p) => p.key === "start_date")).toBe(true);
    const tbl = summary.blocks.find((b) => b.kind === "table");
    expect(tbl?.kind).toBe("table");
    if (tbl?.kind === "table") {
      expect(tbl.columns.map((c) => c.field)).toEqual(["title", "status", "budget"]);
      expect(tbl.columns[2]?.format).toBe("currency");
      expect(tbl.columns[2]?.summary).toBe("sum");
    }

    const digest = buildQuickReportSpec(
      {
        templateId: "digest",
        name: "Weekly Notes",
        collectionBlockId: 10,
        selectedColumns: ["title", "status"],
        includeBodies: true,
      },
      hub,
      [blk],
      [hub, row],
    );
    const items = digest.blocks.find((b) => b.kind === "items");
    expect(items?.kind).toBe("items");
    if (items?.kind === "items") {
      expect(items.showBody).toBe(true);
      expect(items.fields).toBe("status");
    }
  });
});
