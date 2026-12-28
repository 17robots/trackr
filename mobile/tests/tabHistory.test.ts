import { describe, expect, test } from "bun:test";
import {
  hasValidHistoryEntry,
  pruneTabHistory,
  pushTabHistory,
  remapTabHistoryId,
  stepTabBack,
  stepTabForward,
  type MobileTab,
} from "../src/tabHistory";

describe("Mobile tab back/forward history", () => {
  const validAll = () => true;

  test("pushing a new page appends to backStack and clears forwardStack", () => {
    const start: MobileTab = {
      id: "tab-1",
      nodeId: 1,
      backStack: [],
      forwardStack: [9],
      expandedBlockId: 42,
    };
    const next = pushTabHistory(start, 2);
    expect(next.nodeId).toBe(2);
    expect(next.backStack).toEqual([1]);
    expect(next.forwardStack).toEqual([]);
    expect(next.expandedBlockId).toBeNull();
  });

  test("stepping back and forward round-trips across multiple pages", () => {
    let tab: MobileTab = { id: "tab-1", nodeId: 1, backStack: [], forwardStack: [] };
    tab = pushTabHistory(tab, 2);
    tab = pushTabHistory(tab, 3);
    expect(tab.backStack).toEqual([1, 2]);
    expect(tab.forwardStack).toEqual([]);

    tab = stepTabBack(tab, { isValidNode: validAll });
    expect(tab.nodeId).toBe(2);
    expect(tab.backStack).toEqual([1]);
    expect(tab.forwardStack).toEqual([3]);

    tab = stepTabBack(tab, { isValidNode: validAll });
    expect(tab.nodeId).toBe(1);
    expect(tab.backStack).toEqual([]);
    expect(tab.forwardStack).toEqual([3, 2]);

    tab = stepTabForward(tab, { isValidNode: validAll });
    expect(tab.nodeId).toBe(2);
    expect(tab.backStack).toEqual([1]);
    expect(tab.forwardStack).toEqual([3]);

    tab = stepTabForward(tab, { isValidNode: validAll });
    expect(tab.nodeId).toBe(3);
    expect(tab.backStack).toEqual([1, 2]);
    expect(tab.forwardStack).toEqual([]);
  });

  test("back falls back to parent breadcrumb when backStack is empty and enables forward", () => {
    const tab: MobileTab = { id: "tab-1", nodeId: 10, backStack: [], forwardStack: [] };
    const up = stepTabBack(tab, { isValidNode: validAll, fallbackParentId: 4 });
    expect(up.nodeId).toBe(4);
    expect(up.forwardStack).toEqual([10]);

    const backDown = stepTabForward(up, { isValidNode: validAll });
    expect(backDown.nodeId).toBe(10);
    expect(backDown.backStack).toEqual([4]);
    expect(backDown.forwardStack).toEqual([]);
  });

  test("back collapses expanded collection block before popping page history", () => {
    const tab: MobileTab = {
      id: "tab-1",
      nodeId: 5,
      backStack: [1],
      forwardStack: [8],
      expandedBlockId: 77,
    };
    const next = stepTabBack(tab, { isValidNode: validAll, collapseExpandedBlock: true });
    expect(next.nodeId).toBe(5);
    expect(next.expandedBlockId).toBeNull();
    expect(next.backStack).toEqual([1]);
    expect(next.forwardStack).toEqual([8]);
  });

  test("skips trashed/invalid entries in backStack and forwardStack", () => {
    const valid = new Set([1, 5, 9]);
    const isValidNode = (id: number) => valid.has(id);
    const tab: MobileTab = {
      id: "tab-1",
      nodeId: 5,
      backStack: [1, 2, 3],
      forwardStack: [9, 7, 8],
    };

    expect(hasValidHistoryEntry(tab.backStack, isValidNode)).toBe(true);
    expect(hasValidHistoryEntry(tab.forwardStack, isValidNode)).toBe(true);
    expect(hasValidHistoryEntry([2, 3], isValidNode)).toBe(false);

    const backed = stepTabBack(tab, { isValidNode });
    expect(backed.nodeId).toBe(1);
    expect(backed.backStack).toEqual([]);
    expect(backed.forwardStack).toEqual([9, 7, 8, 5]);

    const fwd = stepTabForward(
      { id: "tab-1", nodeId: 5, backStack: [], forwardStack: [9, 7, 8] },
      { isValidNode },
    );
    expect(fwd.nodeId).toBe(9);
    expect(fwd.forwardStack).toEqual([]);
    expect(fwd.backStack).toEqual([5]);
  });

  test("pruneTabHistory and remapTabHistoryId update both backStack and forwardStack", () => {
    const tab: MobileTab = {
      id: "tab-1",
      nodeId: -101,
      backStack: [1, -101, 2],
      forwardStack: [-101, 3, 4],
    };

    const remapped = remapTabHistoryId(tab, -101, 500);
    expect(remapped.nodeId).toBe(500);
    expect(remapped.backStack).toEqual([1, 500, 2]);
    expect(remapped.forwardStack).toEqual([500, 3, 4]);

    const pruned = pruneTabHistory(remapped, (id) => id !== 500 && id !== 3, 1);
    expect(pruned.nodeId).toBe(1);
    expect(pruned.backStack).toEqual([1, 2]);
    expect(pruned.forwardStack).toEqual([4]);
  });
});
