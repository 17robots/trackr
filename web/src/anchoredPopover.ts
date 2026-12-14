import type { JSX } from "@solidjs/web";

export interface AnchoredPopoverOptions {
  minWidth?: number;
  maxHeight?: number;
  align?: "left" | "right";
  /** Span near full width (left/right 8px) on narrow phones (ideal for searchable menus like + Embed). */
  mobileFullWidth?: boolean;
}

/**
 * Computes viewport-clamped `position: fixed` styling for a portaled dropdown popover.
 * Anchors right below the trigger button (never jumping to the bottom of the screen),
 * flips above if space below is tight, stays strictly inside `[8px .. innerWidth - 8px]`,
 * and respects both the mobile bottom nav bar and an open software keyboard via visualViewport.
 */
export function computeAnchoredPopoverStyle(
  anchor: HTMLElement | undefined,
  opts: AnchoredPopoverOptions = {},
): JSX.CSSProperties {
  const minW = opts.minWidth ?? 200;
  const maxHCap = opts.maxHeight ?? 480;
  const align = opts.align ?? "right";
  const narrow = typeof window !== "undefined" && window.innerWidth <= 780;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const vh = typeof window !== "undefined" ? window.innerHeight : 768;
  const vv = typeof window !== "undefined" ? window.visualViewport : null;
  const vvTop = vv ? Math.round(vv.offsetTop) : 0;
  const vvHeight = vv ? Math.round(vv.height) : vh;
  const kbOpen = vh - vvHeight > 120;
  // On mobile without keyboard, keep clear of the 58px bottom nav bar; with keyboard, stay above it.
  const bottomReserve = narrow ? (kbOpen ? 10 : 68) : 12;
  const safeTop = vvTop + (narrow ? 8 : 8);
  const safeBottom = vvTop + vvHeight - bottomReserve;

  const rect = anchor?.getBoundingClientRect();
  if (!rect) {
    return {
      position: "fixed",
      left: "8px",
      ...(narrow && opts.mobileFullWidth ? { right: "8px" } : { "min-width": `${minW}px` }),
      top: `${safeTop + 44}px`,
      "max-height": `${Math.max(140, Math.min(maxHCap, safeBottom - safeTop - 44))}px`,
      "overflow-y": "auto",
      "z-index": "130",
    };
  }

  const gap = 6;
  const spaceBelow = safeBottom - (rect.bottom + gap);
  const spaceAbove = rect.top - gap - safeTop;
  const placeAbove = spaceBelow < 150 && spaceAbove > spaceBelow;

  const vertical: JSX.CSSProperties = placeAbove
    ? {
        top: "auto",
        bottom: `${Math.max(bottomReserve, Math.round(vh - (rect.top - gap)))}px`,
        "max-height": `${Math.max(120, Math.min(maxHCap, spaceAbove))}px`,
      }
    : {
        top: `${Math.max(safeTop, Math.round(rect.bottom + gap))}px`,
        bottom: "auto",
        "max-height": `${Math.max(120, Math.min(maxHCap, spaceBelow))}px`,
      };

  if (narrow && opts.mobileFullWidth) {
    return {
      position: "fixed",
      left: "8px",
      right: "8px",
      width: "auto",
      "min-width": "0",
      "max-width": "none",
      ...vertical,
      "overflow-y": "auto",
      "z-index": "130",
    };
  }

  const width = Math.min(minW, vw - 16);
  let left = align === "right" ? rect.right - width : rect.left;
  left = Math.max(8, Math.min(left, vw - width - 8));

  return {
    position: "fixed",
    left: `${Math.round(left)}px`,
    right: "auto",
    "min-width": `${Math.round(width)}px`,
    "max-width": `${vw - 16}px`,
    ...vertical,
    "overflow-y": "auto",
    "z-index": "130",
  };
}
