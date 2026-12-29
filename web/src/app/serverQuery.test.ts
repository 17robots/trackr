import { afterEach, describe, expect, it } from "bun:test";
import {
  canEvaluateOnServer,
  mergeServerRowsWithLocal,
  SERVER_QUERY_ROW_THRESHOLD,
  setActiveCollectionQueryRunner,
} from "./serverQuery";
import type { TrackrNode } from "../api";

function makeNode(id: number, overrides: Partial<TrackrNode> = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    kind: "page",
    title: `Node ${id}`,
    body_md: "",
    view_mode: "text",
    parent_id: null,
    models: [],
    props: {},
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("serverQuery helpers", () => {
  afterEach(() => {
    setActiveCollectionQueryRunner(null);
  });

  it("enables server query only for large supported collections with an active runner", () => {
    expect(
      canEvaluateOnServer({
        sourceBlockId: 10,
        viewType: "table",
        localRowCount: SERVER_QUERY_ROW_THRESHOLD,
      }),
    ).toBe(false);

    setActiveCollectionQueryRunner(async () => ({
      total: 0,
      offset: 0,
      limit: 100,
      has_more: false,
      summary: { count: 0, num_count: 0 },
      groups: [],
      nodes: [],
    }));

    expect(
      canEvaluateOnServer({
        sourceBlockId: 10,
        viewType: "table",
        localRowCount: SERVER_QUERY_ROW_THRESHOLD,
      }),
    ).toBe(true);

    expect(
      canEvaluateOnServer({
        sourceBlockId: 10,
        viewType: "table",
        localRowCount: 50,
      }),
    ).toBe(false);

    expect(
      canEvaluateOnServer({
        sourceBlockId: 10,
        viewType: "table",
        localRowCount: 500,
        filterScript: "row.priority > 2",
      }),
    ).toBe(false);

    expect(
      canEvaluateOnServer({
        sourceBlockId: 10,
        viewType: "table",
        localRowCount: 500,
        filters: [{ id: "f1", field: "owner", op: "is", value: "{{self}}" }],
      }),
    ).toBe(false);
  });

  it("preserves newer local edits and hydrated bodies when merging server rows", () => {
    const serverNodes = [
      makeNode(1, { title: "Old server", updated_at: "2026-01-01T00:00:00Z" }),
      makeNode(2, { title: "Same ts", body_omitted: true, updated_at: "2026-01-02T00:00:00Z" }),
    ];
    const localMap = new Map<number, TrackrNode>([
      [1, makeNode(1, { title: "Fresh local", updated_at: "2026-01-03T00:00:00Z" })],
      [2, makeNode(2, { title: "Same ts", body_md: "Hydrated body", updated_at: "2026-01-02T00:00:00Z" })],
    ]);
    const merged = mergeServerRowsWithLocal(serverNodes, localMap);
    expect(merged[0].title).toBe("Fresh local");
    expect(merged[1].body_md).toBe("Hydrated body");
    expect(merged[1].body_omitted).toBe(false);
  });
});
