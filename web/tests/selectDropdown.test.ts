import { describe, expect, test } from "bun:test";
import {
  isEnhanceableSelect,
  parseSelectEntries,
} from "../src/selectDropdown";

class MockElement {
  children: MockElement[] = [];
  attrs = new Map<string, string>();
  hidden = false;
  disabled = false;
  label = "";
  textContent = "";
  hasAttribute(name: string) {
    return this.attrs.has(name);
  }
  setAttribute(name: string, val: string) {
    this.attrs.set(name, val);
  }
}

class MockOptionElement extends MockElement {
  value = "";
  selected = false;
}

class MockOptGroupElement extends MockElement {}

class MockSelectElement extends MockElement {
  multiple = false;
  size = 0;
}

describe("selectDropdown helpers", () => {
  const prevSelect = globalThis.HTMLSelectElement;
  const prevOpt = globalThis.HTMLOptionElement;
  const prevGroup = globalThis.HTMLOptGroupElement;

  function withMockDom<T>(fn: () => T): T {
    (globalThis as unknown as Record<string, unknown>).HTMLSelectElement = MockSelectElement;
    (globalThis as unknown as Record<string, unknown>).HTMLOptionElement = MockOptionElement;
    (globalThis as unknown as Record<string, unknown>).HTMLOptGroupElement = MockOptGroupElement;
    try {
      return fn();
    } finally {
      (globalThis as unknown as Record<string, unknown>).HTMLSelectElement = prevSelect;
      (globalThis as unknown as Record<string, unknown>).HTMLOptionElement = prevOpt;
      (globalThis as unknown as Record<string, unknown>).HTMLOptGroupElement = prevGroup;
    }
  }

  test("isEnhanceableSelect accepts single enabled selects and skips multiple, listbox, disabled, and opt-out", () => {
    withMockDom(() => {
      const normal = new MockSelectElement();
      expect(isEnhanceableSelect(normal)).toBe(true);

      const sizeOne = new MockSelectElement();
      sizeOne.size = 1;
      expect(isEnhanceableSelect(sizeOne)).toBe(true);

      const disabled = new MockSelectElement();
      disabled.disabled = true;
      expect(isEnhanceableSelect(disabled)).toBe(false);

      const multi = new MockSelectElement();
      multi.multiple = true;
      expect(isEnhanceableSelect(multi)).toBe(false);

      const listbox = new MockSelectElement();
      listbox.size = 4;
      expect(isEnhanceableSelect(listbox)).toBe(false);

      const optOut = new MockSelectElement();
      optOut.setAttribute("data-native-select", "true");
      expect(isEnhanceableSelect(optOut)).toBe(false);

      expect(isEnhanceableSelect(new MockElement())).toBe(false);
    });
  });

  test("parseSelectEntries preserves flat options, optgroups, hidden skips, disabled inheritance, and flat option indices", () => {
    withMockDom(() => {
      const select = new MockSelectElement();

      const o0 = new MockOptionElement();
      o0.value = "";
      o0.textContent = "Flat";
      o0.selected = true;

      const o1Hidden = new MockOptionElement();
      o1Hidden.value = "hidden";
      o1Hidden.textContent = "Hidden";
      o1Hidden.hidden = true;

      const grp = new MockOptGroupElement();
      grp.label = "Relations";
      const g0 = new MockOptionElement();
      g0.value = "Project";
      g0.textContent = "By Project";
      const g1 = new MockOptionElement();
      g1.value = "Epic";
      g1.textContent = "By Epic";
      g1.disabled = true;
      grp.children.push(g0, g1);

      const disabledGrp = new MockOptGroupElement();
      disabledGrp.label = "Locked";
      disabledGrp.disabled = true;
      const dg0 = new MockOptionElement();
      dg0.value = "locked";
      dg0.textContent = "Locked choice";
      disabledGrp.children.push(dg0);

      select.children.push(o0, o1Hidden, grp, disabledGrp);

      const { entries, options } = parseSelectEntries(select as unknown as HTMLSelectElement);
      expect(options.map((o) => [o.value, o.label, o.optionIndex, o.disabled, o.selected])).toEqual([
        ["", "Flat", 0, false, true],
        ["Project", "By Project", 2, false, false],
        ["Epic", "By Epic", 3, true, false],
        ["locked", "Locked choice", 4, true, false],
      ]);
      expect(entries.map((e) => [e.kind, e.label])).toEqual([
        ["option", "Flat"],
        ["group", "Relations"],
        ["option", "By Project"],
        ["option", "By Epic"],
        ["group", "Locked"],
        ["option", "Locked choice"],
      ]);
    });
  });
});
