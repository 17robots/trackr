import { describe, expect, test } from "bun:test";
import { factsMatch, fixedClock, resolveDateValue, type FilterFacts, type FilterRowLike } from "../src/filterEval";
import { matchesFilters } from "../src/collectionEngine";
import type { BaseFilter, TrackrNode } from "../src/api";

interface Vectors {
  clocks: Record<string, { now: number; offset: number }>;
  cases: { name: string; clock: string; item: FilterFacts; filters: FilterRowLike[]; match: boolean }[];
  dates: { clock: string; expr: string; value: string }[];
}

const load = async () =>
  (await Bun.file(new URL("../../core/testdata/filter_vectors.json", import.meta.url)).json()) as Vectors;

describe("[F] one filter evaluator (filterEval, as core/filters.dyn)", () => {
  test("the shared vectors match here as on the server", async () => {
    const v = await load();
    expect(v.cases.length).toBeGreaterThanOrEqual(50);
    for (const c of v.cases) {
      const k = v.clocks[c.clock];
      const got = factsMatch(c.item, c.filters, fixedClock(k.now, k.offset));
      expect(`${c.name}: ${got}`).toBe(`${c.name}: ${c.match}`);
    }
  });

  test("the shared date expressions resolve here as on the server", async () => {
    const v = await load();
    for (const d of v.dates) {
      const k = v.clocks[d.clock];
      expect(`${d.clock} ${d.expr} = ${resolveDateValue(d.expr, fixedClock(k.now, k.offset))}`).toBe(`${d.clock} ${d.expr} = ${d.value}`);
    }
  });

  test("views read rows with the same evaluator", async () => {
    const v = await load();
    // Every vector whose fields a page shows (no created_at, no change times) gives the same answer in a view.
    let checked = 0;
    for (const c of v.cases) {
      if (c.item.times || c.filters.some((f) => f.field === "created_at" || f.field === "id")) continue;
      const k = v.clocks[c.clock];
      const node: TrackrNode = {
        id: 7, workspace_id: 1, parent_id: null, kind: "page", title: c.item.title, body_md: "", view_mode: "",
        updated_at: c.item.updated_at, models: [], props: c.item.props as TrackrNode["props"],
      };
      const rows = c.filters.map((f, i) => ({ id: String(i), ...f }) as BaseFilter);
      expect(`${c.name}: ${matchesFilters(node, rows, [], undefined, undefined, fixedClock(k.now, k.offset))}`).toBe(`${c.name}: ${c.match}`);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(30);
  });
});
