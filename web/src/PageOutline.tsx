import { For, Show } from "solid-js";
import { extractOutlineHeadings, type OutlineHeading } from "./pageOutlineParser";

export { extractOutlineHeadings, type OutlineHeading };

export interface PageOutlineProps {
  headings: OutlineHeading[];
  onJump: (heading: OutlineHeading) => void;
  onClose: () => void;
}

export function PageOutline(props: PageOutlineProps) {
  const minLevel = () =>
    props.headings.reduce((min, h) => Math.min(min, h.level), 4);

  return (
    <aside class="page-outline-panel" aria-label="Document outline">
      <div class="page-outline-head">
        <span class="page-outline-title">≡ Outline</span>
        <span class="muted" style="font-size: 11px">
          {props.headings.length}
        </span>
        <button
          type="button"
          class="icon-btn"
          style="margin-left: auto; width: 24px; height: 24px"
          title="Hide outline (Ctrl+Shift+O)"
          onClick={() => props.onClose()}
        >
          ×
        </button>
      </div>
      <Show
        when={props.headings.length > 0}
        fallback={<div class="page-outline-empty muted">Add # headings to build an outline.</div>}
      >
        <nav class="page-outline-list">
          <For each={props.headings}>
            {(h) => (
              <button
                type="button"
                class={`page-outline-item level-${h.level}`}
                style={{ "--outline-depth": String(Math.max(0, h.level - minLevel())) }}
                title={h.text}
                onClick={() => props.onJump(h)}
              >
                <span class="page-outline-dot" aria-hidden="true" />
                <span class="page-outline-label">{h.text}</span>
              </button>
            )}
          </For>
        </nav>
      </Show>
    </aside>
  );
}
