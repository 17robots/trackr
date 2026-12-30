import { createMemo, For, Show } from "solid-js";
import {
  extractOutlineHeadings,
  extractPageSections,
  type OutlineHeading,
  type PageSectionItem,
} from "./pageOutlineParser";

export { extractOutlineHeadings, extractPageSections, type OutlineHeading, type PageSectionItem };

export interface PageOutlineProps {
  headings: OutlineHeading[];
  sections?: PageSectionItem[];
  onJump: (heading: OutlineHeading) => void;
  onJumpBlock?: (blockId: number) => void;
  onClose: () => void;
}

export function PageOutline(props: PageOutlineProps) {
  const items = createMemo<PageSectionItem[]>(() =>
    props.sections ??
    props.headings.map((h) => ({
      kind: "heading" as const,
      key: `h:${h.lineIdx}:${h.text}`,
      label: h.text,
      level: h.level,
      lineIdx: h.lineIdx,
      heading: h,
    })),
  );
  const minLevel = () =>
    props.headings.reduce((min, h) => Math.min(min, h.level), 4);

  return (
    <aside class="page-outline-panel" aria-label="Document outline">
      <div class="page-outline-head">
        <span class="page-outline-title">≡ Outline</span>
        <span class="muted" style="font-size: 11px">
          {items().length}
        </span>
        <button
          type="button"
          class="icon-btn"
          style="margin-left: auto; width: 24px; height: 24px"
          title="Hide outline"
          onClick={() => props.onClose()}
        >
          ×
        </button>
      </div>
      <Show
        when={items().length > 0}
        fallback={<div class="page-outline-empty muted">Add # headings or embedded blocks to jump between sections.</div>}
      >
        <nav class="page-outline-list">
          <For each={items()}>
            {(item) => (
              <button
                type="button"
                class={
                  item.kind === "heading"
                    ? `page-outline-item level-${item.level}`
                    : "page-outline-item level-block"
                }
                style={
                  item.kind === "heading"
                    ? { "--outline-depth": String(Math.max(0, item.level - minLevel())) }
                    : { "--outline-depth": "0" }
                }
                title={item.label}
                onClick={() => {
                  if (item.kind === "heading") props.onJump(item.heading);
                  else props.onJumpBlock?.(item.blockId);
                }}
              >
                <Show
                  when={item.kind === "block"}
                  fallback={<span class="page-outline-dot" aria-hidden="true" />}
                >
                  <span class="muted" style="font-size: 11px; flex-shrink: 0" aria-hidden="true">
                    {item.kind === "block" ? item.icon : ""}
                  </span>
                </Show>
                <span class="page-outline-label">{item.label}</span>
              </button>
            )}
          </For>
        </nav>
      </Show>
    </aside>
  );
}
