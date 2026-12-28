import { getNodeTitleMap, type TrackrNode } from "./api";
import {
  parseMarkdownBlocks,
  parseWikilinkRef,
  slugifyHeading,
  stripInlineColorMarkup,
} from "./markdownHelpers";

export type HoverPlacement = "right" | "left" | "vertical";
export type HoverTargetKind = "explicit" | "link" | "sidebar" | "item";
export type PreviewMarkdownBlock = ReturnType<typeof parseMarkdownBlocks>[number];

export interface ResolvedHoverTarget {
  el: HTMLElement;
  node: TrackrNode;
  heading: string | null;
  placement: HoverPlacement;
  kind: HoverTargetKind;
}

const CARD_WIDTH = 392;
const CARD_MAX_HEIGHT = 340;
const VIEWPORT_PAD = 12;

const WIKILINK_SELECTOR = ".cm-md-wikilink[data-target], .md-wikilink[data-target], .backlink-chip[data-target]";
const EXPLICIT_SELECTOR = "[data-preview-node-id]";
const SIDEBAR_SELECTOR = "[data-sidebar-node-id]";
const ITEM_SELECTOR =
  ".base-card[data-item-id], .board-card[data-item-id], .list-row[data-item-id], .tree-row[data-item-id], .feed-card[data-item-id], .split-list-item[data-item-id], .matrix-card[data-item-id], [data-cal-event-id], [data-node-id]";

/** Elements that shouldn't trigger a hover preview even when nested inside a previewable card/row. */
const INTERACTIVE_INNER_SELECTOR =
  "input, textarea, select, .cell-input, .board-card-move-btn, .table-subitem-trigger, .table-subitem-toggle, .tree-toggle, .tree-chevron, .tree-more-btn, .chip-edit-dot, .relation-unlink-btn, .reverse-rel-unlink, .right-rel-unlink, .ws-tab-close, .ws-tab-pin-indicator, .breadcrumb-caret, .doc-row-actions";

/** Surfaces where floating hover previews should never appear. */
const SUPPRESS_HOST_SELECTOR =
  ".wikilink-hover-card, .base-popover, .page-context-menu, .modal-backdrop, .cm-tooltip, .cmd-palette, .tab-picker-popover";
const SUPPRESS_NESTED_SELECTOR =
  ".wikilink-hover-card.nested, .base-popover, .page-context-menu, .modal-backdrop, .cm-tooltip, .cmd-palette, .tab-picker-popover";

function parseNumericId(raw: string | undefined): number {
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function isEditableNonWikilink(el: HTMLElement): boolean {
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.closest?.(WIKILINK_SELECTOR)) return false;
  if (el.isContentEditable) return true;
  return Boolean(el.closest?.("[contenteditable='true']"));
}

function placementForElement(el: HTMLElement): HoverPlacement {
  if (el.closest?.(".sidebar")) return "right";
  if (el.closest?.(".right-sidebar")) return "left";
  if (el.closest?.(".wikilink-hover-card.pinned")) return "right";
  return "vertical";
}

/**
 * Resolve any hovered DOM element to a previewable TrackrNode, its optional
 * `#Heading` anchor, preferred placement, and hover-delay category.
 */
export function resolveHoverPreviewTarget(
  rawTarget: EventTarget | null,
  nodes: TrackrNode[],
  nodesById: Map<number, TrackrNode>,
  activePageId: number | null,
  opts?: { allowInsidePinnedCard?: boolean; excludeNodeId?: number | null },
): ResolvedHoverTarget | null {
  if (!rawTarget || typeof (rawTarget as HTMLElement).closest !== "function") return null;
  const targetEl = rawTarget as HTMLElement;
  if (opts?.allowInsidePinnedCard) {
    if (targetEl.closest(SUPPRESS_NESTED_SELECTOR)) return null;
    if (!targetEl.closest(".wikilink-hover-card.pinned")) return null;
  } else {
    if (targetEl.closest(SUPPRESS_HOST_SELECTOR)) return null;
  }
  if (isEditableNonWikilink(targetEl)) return null;

  // 1. Explicit data-preview-node-id (relation pills, right sidebar items, table titles, breadcrumbs, inactive tabs, page tiles)
  const explicitEl = targetEl.closest(EXPLICIT_SELECTOR) as HTMLElement | null;
  if (explicitEl) {
    const innerControl = targetEl.closest(INTERACTIVE_INNER_SELECTOR);
    if (innerControl && innerControl !== explicitEl && explicitEl.contains(innerControl)) return null;
    const id = parseNumericId(explicitEl.dataset.previewNodeId);
    if (opts?.excludeNodeId != null && id === opts.excludeNodeId) return null;
    const node = id > 0 ? nodesById.get(id) : undefined;
    if (!node) return null;
    const isTabOrCrumb = Boolean(explicitEl.closest(".ws-tab, .breadcrumb-btn"));
    if (isTabOrCrumb && activePageId !== null && node.id === activePageId) return null;
    return {
      el: explicitEl,
      node,
      heading: null,
      placement: placementForElement(explicitEl),
      kind: isTabOrCrumb ? "item" : "explicit",
    };
  }

  // 2. Wikilinks anywhere (.cm-md-wikilink, .md-wikilink, .backlink-chip[data-target])
  const linkEl = targetEl.closest(WIKILINK_SELECTOR) as HTMLElement | null;
  if (linkEl) {
    const ref = parseWikilinkRef(linkEl.dataset.target ?? "");
    const key = ref.page.toLowerCase();
    if (!key) return null;
    const node = getNodeTitleMap(nodes).get(key);
    if (!node) return null;
    if (opts?.excludeNodeId != null && node.id === opts.excludeNodeId) return null;
    return {
      el: linkEl,
      node,
      heading: ref.heading || null,
      placement: placementForElement(linkEl),
      kind: "link",
    };
  }

  if (opts?.allowInsidePinnedCard) return null;

  // 3. Left Sidebar items (skip the page already open in the active pane and nested chevrons/buttons)
  const sidebarEl = targetEl.closest(SIDEBAR_SELECTOR) as HTMLElement | null;
  if (sidebarEl) {
    const innerControl = targetEl.closest(INTERACTIVE_INNER_SELECTOR);
    if (innerControl && innerControl !== sidebarEl) return null;
    const id = parseNumericId(sidebarEl.dataset.sidebarNodeId);
    if (id <= 0 || (activePageId !== null && id === activePageId)) return null;
    const node = nodesById.get(id);
    if (!node) return null;
    return {
      el: sidebarEl,
      node,
      heading: null,
      placement: "right",
      kind: "sidebar",
    };
  }

  // 4. Collection cards / rows / calendar events / chronicle nodes
  const itemEl = targetEl.closest(ITEM_SELECTOR) as HTMLElement | null;
  if (itemEl) {
    if (targetEl.closest(INTERACTIVE_INNER_SELECTOR)) return null;
    if (targetEl.closest(".editable-prop-chip, .prop-inline-edit, .npill-btn")) return null;
    const id =
      parseNumericId(itemEl.dataset.itemId) ||
      parseNumericId(itemEl.dataset.calEventId) ||
      parseNumericId(itemEl.dataset.nodeId);
    if (id <= 0 || (activePageId !== null && id === activePageId)) return null;
    const node = nodesById.get(id);
    if (!node) return null;
    return {
      el: itemEl,
      node,
      heading: null,
      placement: placementForElement(itemEl),
      kind: "item",
    };
  }

  return null;
}

export function computeHoverCardPosition(
  rect: { left: number; right: number; top: number; bottom: number },
  placement: HoverPlacement,
  vw: number,
  vh: number,
): { left: number; top: number; bottom?: number } {
  const width = Math.min(CARD_WIDTH, Math.max(240, vw - VIEWPORT_PAD * 2));
  const height = Math.min(CARD_MAX_HEIGHT, Math.max(180, vh - VIEWPORT_PAD * 2));

  if (placement === "right") {
    const spaceRight = vw - rect.right - VIEWPORT_PAD;
    const left =
      spaceRight >= width + 10
        ? rect.right + 10
        : Math.max(VIEWPORT_PAD, Math.min(rect.left - width - 10, vw - width - VIEWPORT_PAD));
    const top = Math.max(VIEWPORT_PAD, Math.min(rect.top - 8, vh - height - VIEWPORT_PAD));
    return { left, top };
  }

  if (placement === "left") {
    const spaceLeft = rect.left - VIEWPORT_PAD;
    const left =
      spaceLeft >= width + 10
        ? rect.left - width - 10
        : Math.max(VIEWPORT_PAD, Math.min(rect.right + 10, vw - width - VIEWPORT_PAD));
    const top = Math.max(VIEWPORT_PAD, Math.min(rect.top - 8, vh - height - VIEWPORT_PAD));
    return { left, top };
  }

  const left = Math.max(VIEWPORT_PAD, Math.min(rect.left, vw - width - VIEWPORT_PAD));
  const spaceBelow = vh - rect.bottom - VIEWPORT_PAD;
  const spaceAbove = rect.top - VIEWPORT_PAD;
  if (spaceBelow >= Math.min(240, height) || spaceBelow >= spaceAbove) {
    const top = Math.max(VIEWPORT_PAD, Math.min(rect.bottom + 8, vh - height - VIEWPORT_PAD));
    return { left, top };
  }
  // Anchor bottom edge directly 8px above the trigger so short cards sit snugly with no dead-zone gap.
  const top = Math.max(VIEWPORT_PAD, rect.top - height - 8);
  const bottom = Math.max(VIEWPORT_PAD, Math.round(vh - rect.top + 8));
  return { left, top, bottom };
}

/** Replace internal Trackr layout/embed fence markers with blank lines so lineIdx stays 1:1 with body_md. */
export function stripEmbedMarkersForPreview(bodyMd: string): string {
  if (!bodyMd) return "";
  return bodyMd
    .split("\n")
    .map((line) => {
      const t = line.trim();
      if (/^:::trackr-(?:embed|row|col|end)\b/i.test(t)) return "";
      if (t === ":::") return "";
      return line;
    })
    .join("\n");
}

/** Slice parsed markdown blocks starting at `#heading` if present. */
export function sliceBlocksFromHeading(
  blocks: PreviewMarkdownBlock[],
  heading: string | null,
): PreviewMarkdownBlock[] {
  if (!heading) return blocks.slice(0, 24);
  const wantLow = heading.trim().toLowerCase();
  const wantSlug = slugifyHeading(heading);
  const idx = blocks.findIndex((b) => {
    if (b.kind !== "heading") return false;
    const clean = stripInlineColorMarkup(b.text).trim();
    return clean.toLowerCase() === wantLow || slugifyHeading(clean) === wantSlug;
  });
  return idx >= 0 ? blocks.slice(idx, idx + 24) : blocks.slice(0, 24);
}
