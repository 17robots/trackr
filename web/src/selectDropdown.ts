// Unified desktop custom dropdown popover for all native <select> elements.
// Keeps the underlying <select> and <option> DOM intact (preserving SolidJS
// bindings, form semantics, accessibility, and E2E selectors) while replacing
// OS/WebKitGTK native popup menus with Trackr's .base-popover menu on desktop.

interface ParsedOption {
  value: string;
  label: string;
  disabled: boolean;
  selected: boolean;
  optionIndex: number;
  groupLabel?: string;
}

interface ParsedEntry {
  kind: "group" | "option";
  label: string;
  option?: ParsedOption;
}

interface OpenDropdownState {
  select: HTMLSelectElement;
  popover: HTMLDivElement;
  listEl: HTMLDivElement;
  options: ParsedOption[];
  buttons: HTMLButtonElement[];
  highlightedIdx: number;
  hadAriaExpanded: boolean;
  prevAriaExpanded: string | null;
  typeahead: string;
  typeaheadTimer: number | null;
  cleanup: () => void;
}

let installed = false;
let current: OpenDropdownState | null = null;

function isCoarseOnlyPointer(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches &&
    !window.matchMedia("(any-pointer: fine)").matches
  );
}

export function isEnhanceableSelect(el: unknown): el is HTMLSelectElement {
  return (
    el instanceof HTMLSelectElement &&
    !el.disabled &&
    !el.multiple &&
    el.size <= 1 &&
    !el.hasAttribute("data-native-select")
  );
}

export function parseSelectEntries(select: HTMLSelectElement): {
  entries: ParsedEntry[];
  options: ParsedOption[];
} {
  const entries: ParsedEntry[] = [];
  const options: ParsedOption[] = [];
  let flatIdx = 0;

  for (let i = 0; i < select.children.length; i += 1) {
    const child = select.children[i];
    if (child instanceof HTMLOptGroupElement) {
      if (child.hidden) continue;
      const groupLabel = (child.label || "").trim();
      const groupOpts: ParsedOption[] = [];
      for (let j = 0; j < child.children.length; j += 1) {
        const sub = child.children[j];
        if (!(sub instanceof HTMLOptionElement)) continue;
        const optIdx = flatIdx++;
        if (sub.hidden) continue;
        const item: ParsedOption = {
          value: sub.value,
          label: (sub.label || sub.textContent || "").trim(),
          disabled: child.disabled || sub.disabled,
          selected: sub.selected,
          optionIndex: optIdx,
          groupLabel,
        };
        groupOpts.push(item);
        options.push(item);
      }
      if (groupOpts.length > 0) {
        if (groupLabel) {
          entries.push({ kind: "group", label: groupLabel });
        }
        for (const item of groupOpts) {
          entries.push({ kind: "option", label: item.label, option: item });
        }
      }
    } else if (child instanceof HTMLOptionElement) {
      const optIdx = flatIdx++;
      if (child.hidden) continue;
      const item: ParsedOption = {
        value: child.value,
        label: (child.label || child.textContent || "").trim(),
        disabled: child.disabled,
        selected: child.selected,
        optionIndex: optIdx,
      };
      options.push(item);
      entries.push({ kind: "option", label: item.label, option: item });
    }
  }

  return { entries, options };
}

function createCheckSvg(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M2.25 6.25 4.75 8.75 9.75 3.5");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.65");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.appendChild(path);
  return svg;
}

function positionSelectPopover(select: HTMLSelectElement, popover: HTMLDivElement, listEl: HTMLDivElement) {
  const rect = select.getBoundingClientRect();
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const gap = 5;
  const pad = 8;
  const minW = Math.min(Math.max(Math.round(rect.width), 160), vw - pad * 2);
  const maxW = Math.min(360, vw - pad * 2);

  popover.style.minWidth = `${minW}px`;
  popover.style.maxWidth = `${maxW}px`;

  // Measure natural width/height after inserting into DOM.
  const measuredW = Math.min(Math.max(popover.offsetWidth, minW), maxW);
  let left = rect.left;
  if (left + measuredW > vw - pad) {
    left = rect.right - measuredW;
  }
  left = Math.max(pad, Math.min(left, vw - measuredW - pad));
  popover.style.left = `${Math.round(left)}px`;
  popover.style.right = "auto";

  const spaceBelow = vh - (rect.bottom + gap) - 10;
  const spaceAbove = rect.top - gap - pad;
  const desiredH = Math.min(popover.scrollHeight, 310);
  const placeAbove = spaceBelow < Math.min(desiredH, 180) && spaceAbove > spaceBelow;

  if (placeAbove) {
    popover.classList.add("trackr-select-popover-above");
    popover.style.top = "auto";
    popover.style.bottom = `${Math.max(10, Math.round(vh - (rect.top - gap)))}px`;
    listEl.style.maxHeight = `${Math.max(110, Math.min(290, spaceAbove - 14))}px`;
  } else {
    popover.classList.remove("trackr-select-popover-above");
    popover.style.bottom = "auto";
    popover.style.top = `${Math.max(pad, Math.round(rect.bottom + gap))}px`;
    listEl.style.maxHeight = `${Math.max(110, Math.min(290, spaceBelow - 14))}px`;
  }
}

export function closeSelectDropdown(restoreFocus = false) {
  const st = current;
  if (!st) return;
  current = null;
  if (st.typeaheadTimer !== null) {
    window.clearTimeout(st.typeaheadTimer);
  }
  st.cleanup();
  st.select.removeAttribute("data-dropdown-open");
  if (st.hadAriaExpanded) {
    if (st.prevAriaExpanded !== null) {
      st.select.setAttribute("aria-expanded", st.prevAriaExpanded);
    }
  } else {
    st.select.removeAttribute("aria-expanded");
  }
  st.popover.remove();
  if (restoreFocus && st.select.isConnected && !st.select.disabled) {
    st.select.focus({ preventScroll: true });
  }
}

function setHighlighted(st: OpenDropdownState, nextIdx: number, scroll = true) {
  if (st.buttons.length === 0) return;
  if (st.highlightedIdx >= 0 && st.highlightedIdx < st.buttons.length) {
    st.buttons[st.highlightedIdx].classList.remove("kbd-highlighted");
  }
  st.highlightedIdx = nextIdx;
  if (nextIdx >= 0 && nextIdx < st.buttons.length) {
    const btn = st.buttons[nextIdx];
    btn.classList.add("kbd-highlighted");
    if (scroll && typeof btn.scrollIntoView === "function") {
      btn.scrollIntoView({ block: "nearest" });
    }
  }
}

function findNextEnabled(options: ParsedOption[], start: number, dir: 1 | -1): number {
  const len = options.length;
  if (len === 0) return -1;
  for (let step = 1; step <= len; step += 1) {
    const idx = (start + dir * step + len) % len;
    if (!options[idx].disabled) return idx;
  }
  return -1;
}

function findBoundaryEnabled(options: ParsedOption[], fromEnd: boolean): number {
  if (!fromEnd) {
    for (let i = 0; i < options.length; i += 1) {
      if (!options[i].disabled) return i;
    }
    return -1;
  }
  for (let i = options.length - 1; i >= 0; i -= 1) {
    if (!options[i].disabled) return i;
  }
  return -1;
}

function commitOption(select: HTMLSelectElement, opt: ParsedOption) {
  const prevValue = select.value;
  const prevIndex = select.selectedIndex;
  closeSelectDropdown(false);
  if (!select.isConnected || select.disabled) return;

  if (prevIndex !== opt.optionIndex || prevValue !== opt.value) {
    select.selectedIndex = opt.optionIndex;
    if (select.value !== opt.value) {
      select.value = opt.value;
    }
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // Keep focus on the trigger unless an inline editor unmounted on change.
  if (select.isConnected && !select.disabled) {
    select.focus({ preventScroll: true });
  }
}

export function openSelectDropdown(select: HTMLSelectElement): boolean {
  if (!isEnhanceableSelect(select) || !select.isConnected) return false;
  if (current && current.select === select) {
    closeSelectDropdown(true);
    return false;
  }
  closeSelectDropdown(false);

  const { entries, options } = parseSelectEntries(select);
  if (options.length === 0) return false;

  const popover = document.createElement("div");
  popover.className = "base-popover trackr-select-popover";
  popover.setAttribute("role", "listbox");
  popover.setAttribute("data-trackr-select-popover", "true");
  const ariaLabel = select.getAttribute("aria-label") || select.title || "";
  if (ariaLabel) popover.setAttribute("aria-label", ariaLabel);

  // Stop pointer/mouse/click from reaching ancestor popover outside-click handlers.
  // preventDefault on mousedown keeps focus on <select> so inline onBlur editors
  // (like InlineSelectEditor) don't cancel before option click commits.
  popover.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
  });
  popover.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  popover.addEventListener("click", (e) => {
    e.stopPropagation();
  });

  const listEl = document.createElement("div");
  listEl.className = "popover-list";
  popover.appendChild(listEl);

  const buttons: HTMLButtonElement[] = [];
  let selectedButtonIdx = -1;
  let optionCursor = 0;

  for (const entry of entries) {
    if (entry.kind === "group") {
      const lbl = document.createElement("div");
      lbl.className = "popover-label";
      lbl.textContent = entry.label;
      listEl.appendChild(lbl);
      continue;
    }
    const opt = entry.option!;
    const idx = optionCursor++;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = opt.selected ? "popover-item active" : "popover-item";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", opt.selected ? "true" : "false");
    btn.dataset.value = opt.value;
    if (opt.disabled) {
      btn.disabled = true;
      btn.setAttribute("aria-disabled", "true");
    }

    const labelSpan = document.createElement("span");
    labelSpan.className = "popover-item-label";
    labelSpan.textContent = opt.label;
    btn.appendChild(labelSpan);

    if (opt.selected) {
      const checkSpan = document.createElement("span");
      checkSpan.className = "popover-check";
      checkSpan.appendChild(createCheckSvg());
      btn.appendChild(checkSpan);
      selectedButtonIdx = idx;
    }

    btn.addEventListener("pointerenter", () => {
      if (current && !opt.disabled) {
        setHighlighted(current, idx, false);
      }
    });
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (opt.disabled) return;
      commitOption(select, opt);
    });

    buttons.push(btn);
    listEl.appendChild(btn);
  }

  const hadAriaExpanded = select.hasAttribute("aria-expanded");
  const prevAriaExpanded = select.getAttribute("aria-expanded");
  select.setAttribute("data-dropdown-open", "true");
  select.setAttribute("aria-expanded", "true");

  document.body.appendChild(popover);
  positionSelectPopover(select, popover, listEl);

  const onOutsidePointerDown = (e: PointerEvent) => {
    const target = e.target as Node | null;
    if (!target) return;
    if (popover.contains(target)) return;
    // Clicking the trigger itself is handled by capture mousedown (toggle close).
    if (target === select || select.contains(target)) return;
    closeSelectDropdown(false);
  };

  const onWindowResize = () => {
    if (!current) return;
    if (!current.select.isConnected) {
      closeSelectDropdown(false);
      return;
    }
    positionSelectPopover(current.select, current.popover, current.listEl);
  };

  const onAnyScroll = (e: Event) => {
    if (!current) return;
    const t = e.target as Node | null;
    if (t && current.popover.contains(t)) return;
    if (!current.select.isConnected) {
      closeSelectDropdown(false);
      return;
    }
    // Reposition smoothly on scroll unless the trigger scrolled off-screen.
    const r = current.select.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) {
      closeSelectDropdown(false);
      return;
    }
    positionSelectPopover(current.select, current.popover, current.listEl);
  };

  const onWindowBlur = () => {
    closeSelectDropdown(false);
  };

  document.addEventListener("pointerdown", onOutsidePointerDown, true);
  window.addEventListener("resize", onWindowResize);
  window.addEventListener("scroll", onAnyScroll, true);
  window.addEventListener("blur", onWindowBlur);

  const state: OpenDropdownState = {
    select,
    popover,
    listEl,
    options,
    buttons,
    highlightedIdx: -1,
    hadAriaExpanded,
    prevAriaExpanded,
    typeahead: "",
    typeaheadTimer: null,
    cleanup: () => {
      document.removeEventListener("pointerdown", onOutsidePointerDown, true);
      window.removeEventListener("resize", onWindowResize);
      window.removeEventListener("scroll", onAnyScroll, true);
      window.removeEventListener("blur", onWindowBlur);
    },
  };
  current = state;

  const initialIdx =
    selectedButtonIdx >= 0 && !options[selectedButtonIdx]?.disabled
      ? selectedButtonIdx
      : findBoundaryEnabled(options, false);
  if (initialIdx >= 0) {
    setHighlighted(state, initialIdx, true);
  }
  return true;
}

export function installUniformSelectDropdowns(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => undefined;
  }
  if (installed || isCoarseOnlyPointer()) {
    return () => undefined;
  }
  installed = true;

  let suppressedClickSelect: HTMLSelectElement | null = null;

  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const target = e.target;
    if (!isEnhanceableSelect(target)) return;
    // Prevent native OS/GTK/WebKit popup menu from opening.
    e.preventDefault();
    suppressedClickSelect = target;
    if (current && current.select === target) {
      closeSelectDropdown(true);
      return;
    }
    target.focus({ preventScroll: true });
    openSelectDropdown(target);
  };

  const onClick = (e: MouseEvent) => {
    const target = e.target;
    if (suppressedClickSelect && target === suppressedClickSelect) {
      suppressedClickSelect = null;
      e.preventDefault();
      return;
    }
    suppressedClickSelect = null;
  };

  const onGlobalKeyDown = (e: KeyboardEvent) => {
    const st = current;
    if (st) {
      if (!st.select.isConnected) {
        closeSelectDropdown(false);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closeSelectDropdown(true);
        return;
      }
      if (e.key === "Tab") {
        closeSelectDropdown(false);
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const next = findNextEnabled(st.options, st.highlightedIdx, 1);
        if (next >= 0) setHighlighted(st, next);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const prev = findNextEnabled(
          st.options,
          st.highlightedIdx < 0 ? 0 : st.highlightedIdx,
          -1,
        );
        if (prev >= 0) setHighlighted(st, prev);
        return;
      }
      if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const first = findBoundaryEnabled(st.options, false);
        if (first >= 0) setHighlighted(st, first);
        return;
      }
      if (e.key === "End") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const last = findBoundaryEnabled(st.options, true);
        if (last >= 0) setHighlighted(st, last);
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        if (e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        const chosen = st.options[st.highlightedIdx];
        if (chosen && !chosen.disabled) {
          commitOption(st.select, chosen);
        } else {
          closeSelectDropdown(true);
        }
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (st.typeaheadTimer !== null) window.clearTimeout(st.typeaheadTimer);
        st.typeahead = (st.typeahead + e.key.toLowerCase()).slice(0, 24);
        st.typeaheadTimer = window.setTimeout(() => {
          if (current === st) st.typeahead = "";
        }, 500);
        const q = st.typeahead;
        const start = st.highlightedIdx >= 0 ? st.highlightedIdx : 0;
        const singleRepeat = q.length > 1 && q.split("").every((ch) => ch === q[0]);
        const needle = singleRepeat ? q[0] : q;
        const offset = singleRepeat ? 1 : 0;
        let hit = -1;
        for (let step = 0; step < st.options.length; step += 1) {
          const idx = (start + offset + step) % st.options.length;
          const opt = st.options[idx];
          if (!opt.disabled && opt.label.toLowerCase().startsWith(needle)) {
            hit = idx;
            break;
          }
        }
        if (hit >= 0) setHighlighted(st, hit);
      }
      return;
    }

    const target = e.target;
    if (!isEnhanceableSelect(target)) return;
    if (e.ctrlKey || e.metaKey) return;
    const isOpenKey =
      e.key === " " ||
      e.key === "Enter" ||
      e.key === "ArrowDown" ||
      e.key === "ArrowUp" ||
      e.key === "F4";
    if (!isOpenKey) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    openSelectDropdown(target);
  };

  document.addEventListener("mousedown", onMouseDown, true);
  document.addEventListener("click", onClick, true);
  window.addEventListener("keydown", onGlobalKeyDown, true);

  return () => {
    closeSelectDropdown(false);
    document.removeEventListener("mousedown", onMouseDown, true);
    document.removeEventListener("click", onClick, true);
    window.removeEventListener("keydown", onGlobalKeyDown, true);
    installed = false;
  };
}
