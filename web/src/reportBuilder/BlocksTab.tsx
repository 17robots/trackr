// The Blocks tab: the add-block bar and one collapsible card per document block.
import { For, Show, type Accessor } from "solid-js";
import type { ReportDocBlock } from "../reportStudio";
import { CalculationsBlockEditor, EquationBlockEditor, ItemsBlockEditor } from "./CalcBlockEditors";
import { TableBlockEditor } from "./TableBlockEditor";
import { BLOCK_KIND_LABELS, type StudioEditor } from "./studioHelpers";
import { IconX } from "../Icons";

export function BlocksTab(props: { studio: StudioEditor }) {
  const { spec, addBlock } = props.studio;
  return (
    <>
      <div class="studio-add-blocks">
        <span class="muted" style="font-size: 11px; width: 100%">+ Add block:</span>
        <For
          each={
            ["header", "meta", "table", "items", "calculations", "equation", "text", "divider"] as ReportDocBlock["kind"][]
          }
        >
          {(bk) => (
            <button
              type="button"
              class="ghost-pill"
              onClick={() => addBlock(bk)}
            >
              {BLOCK_KIND_LABELS[bk].icon} {BLOCK_KIND_LABELS[bk].label}
            </button>
          )}
        </For>
      </div>

      <div class="studio-block-list">
        <For each={spec().blocks} keyed={(b) => b.id}>
          {(blk, idx) => <BlockCard studio={props.studio} blk={blk} idx={idx} />}
        </For>
      </div>
    </>
  );
}

function BlockCard(props: { studio: StudioEditor; blk: Accessor<ReportDocBlock>; idx: Accessor<number> }) {
  const { spec, expandedBlockId, setExpandedBlockId, moveBlock, removeBlock } = props.studio;
  const blk = props.blk;
  const idx = props.idx;
  const isOpen = () => expandedBlockId() === blk().id;
  const meta = () => BLOCK_KIND_LABELS[blk().kind];
  const summaryLabel = () => {
    const b = blk();
    if (b.kind === "header") return b.title;
    if (b.kind === "table") return b.heading || `${b.columns.length} cols`;
    if (b.kind === "calculations") return `${b.rows.length} rows · ${b.layout}`;
    if (b.kind === "equation") return b.label || b.math.slice(0, 28);
    if (b.kind === "text") return b.heading || b.markdown.slice(0, 28);
    if (b.kind === "meta") return `${b.leftHeading || "Left"} / ${b.rightHeading || "Right"}`;
    if (b.kind === "items") return b.heading || `${b.layout}${b.showBody ? " · with body" : ""}`;
    return b.style;
  };
  return (
    <div class={isOpen() ? "studio-block-card open" : "studio-block-card"}>
      <div
        class="studio-block-head"
        onClick={() => setExpandedBlockId(isOpen() ? "" : blk().id)}
      >
        <span class="ws-tab-icon">{meta().icon}</span>
        <strong>{meta().label}</strong>
        <span class="muted studio-block-summary">{summaryLabel()}</span>
        <div class="row" style="gap: 2px; margin-left: auto" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            class="icon-btn"
            disabled={idx() === 0}
            title="Move up"
            onClick={() => moveBlock(blk().id, -1)}
          >
            ↑
          </button>
          <button
            type="button"
            class="icon-btn"
            disabled={idx() === spec().blocks.length - 1}
            title="Move down"
            onClick={() => moveBlock(blk().id, 1)}
          >
            ↓
          </button>
          <button
            type="button"
            class="icon-btn danger-hover"
            title="Remove block"
            onClick={() => removeBlock(blk().id)}
          ><IconX size={14} /></button>
        </div>
      </div>

      <Show when={isOpen()}>
        <div class="studio-block-editor">
          <HeaderBlockEditor studio={props.studio} blk={blk} />

          <MetaBlockEditor studio={props.studio} blk={blk} />

          <TableBlockEditor studio={props.studio} blk={blk} />

          <CalculationsBlockEditor studio={props.studio} blk={blk} />

          <EquationBlockEditor studio={props.studio} blk={blk} />

          <TextBlockEditor studio={props.studio} blk={blk} />

          <ItemsBlockEditor studio={props.studio} blk={blk} />

          <DividerBlockEditor studio={props.studio} blk={blk} />
        </div>
      </Show>
    </div>
  );
}

function HeaderBlockEditor(props: { studio: StudioEditor; blk: Accessor<ReportDocBlock> }) {
  const { patchBlock } = props.studio;
  const blk = props.blk;
  return (
    <Show when={blk().kind === "header"}>
      {(() => {
        const hb = () => blk() as Extract<ReportDocBlock, { kind: "header" }>;
        return (
          <>
            <div class="studio-grid-2">
              <label class="field compact">
                <span>Title</span>
                <input
                  class="input compact"
                  value={hb().title}
                  onInput={(e) =>
                    patchBlock(blk().id, (b) => ({
                      ...(b as Extract<ReportDocBlock, { kind: "header" }>),
                      title: e.currentTarget.value,
                    }))
                  }
                />
              </label>
              <label class="field compact">
                <span>Subtitle</span>
                <input
                  class="input compact"
                  value={hb().subtitle ?? ""}
                  onInput={(e) =>
                    patchBlock(blk().id, (b) => ({
                      ...(b as Extract<ReportDocBlock, { kind: "header" }>),
                      subtitle: e.currentTarget.value,
                    }))
                  }
                />
              </label>
            </div>
            <div class="studio-grid-2">
              <label class="field compact">
                <span>Right Brand / Company</span>
                <input
                  class="input compact"
                  value={hb().rightTitle ?? ""}
                  onInput={(e) =>
                    patchBlock(blk().id, (b) => ({
                      ...(b as Extract<ReportDocBlock, { kind: "header" }>),
                      rightTitle: e.currentTarget.value,
                    }))
                  }
                />
              </label>
              <label class="field compact">
                <span>Alignment</span>
                <select
                  class="input compact"
                  value={hb().align}
                  onChange={(e) =>
                    patchBlock(blk().id, (b) => ({
                      ...(b as Extract<ReportDocBlock, { kind: "header" }>),
                      align: e.currentTarget.value as "split" | "left" | "center",
                    }))
                  }
                >
                  <option value="split">Split (Left + Right)</option>
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                </select>
              </label>
            </div>
            <label class="field compact">
              <span>Right Lines (one per line · supports {"{{params}}"})</span>
              <textarea
                class="input compact"
                rows={2}
                value={hb().rightLines ?? ""}
                onInput={(e) =>
                  patchBlock(blk().id, (b) => ({
                    ...(b as Extract<ReportDocBlock, { kind: "header" }>),
                    rightLines: e.currentTarget.value,
                  }))
                }
              />
            </label>
            <label class="row" style="gap: 6px; font-size: 12px; cursor: pointer">
              <input
                type="checkbox"
                checked={Boolean(hb().showAccentBar)}
                onChange={(e) =>
                  patchBlock(blk().id, (b) => ({
                    ...(b as Extract<ReportDocBlock, { kind: "header" }>),
                    showAccentBar: e.currentTarget.checked,
                  }))
                }
              />
              <span>Show accent bottom border</span>
            </label>
          </>
        );
      })()}
    </Show>
  );
}

function MetaBlockEditor(props: { studio: StudioEditor; blk: Accessor<ReportDocBlock> }) {
  const { patchBlock } = props.studio;
  const blk = props.blk;
  return (
    <Show when={blk().kind === "meta"}>
      {(() => {
        const mb = () => blk() as Extract<ReportDocBlock, { kind: "meta" }>;
        const renderPairCol = (side: "left" | "right") => {
          const heading = () =>
            side === "left" ? mb().leftHeading ?? "" : mb().rightHeading ?? "";
          const pairs = () =>
            side === "left" ? mb().leftPairs : mb().rightPairs;
          const setSide = (
            nextPairs: { label: string; value: string }[],
            nextHeading?: string,
          ) =>
            patchBlock(blk().id, (b) => {
              const cur = b as Extract<ReportDocBlock, { kind: "meta" }>;
              return side === "left"
                ? {
                    ...cur,
                    leftHeading: nextHeading !== undefined ? nextHeading : cur.leftHeading,
                    leftPairs: nextPairs,
                  }
                : {
                    ...cur,
                    rightHeading: nextHeading !== undefined ? nextHeading : cur.rightHeading,
                    rightPairs: nextPairs,
                  };
            });
          return (
            <div class="studio-subbox">
              <input
                class="input compact"
                placeholder={`${side === "left" ? "Left" : "Right"} heading (e.g. Bill To)`}
                value={heading()}
                onInput={(e) => setSide(pairs(), e.currentTarget.value)}
              />
              <For each={pairs()} keyed={false}>
                {(pair, pi) => (
                  <div class="row" style="gap: 4px">
                    <input
                      class="input compact"
                      style="width: 38%"
                      placeholder="Label"
                      value={pair().label}
                      onInput={(e) => {
                        const copy = pairs().map((x, i) =>
                          i === pi ? { ...x, label: e.currentTarget.value } : x,
                        );
                        setSide(copy);
                      }}
                    />
                    <input
                      class="input compact"
                      style="flex: 1"
                      placeholder="Value or {{expr}}"
                      value={pair().value}
                      onInput={(e) => {
                        const copy = pairs().map((x, i) =>
                          i === pi ? { ...x, value: e.currentTarget.value } : x,
                        );
                        setSide(copy);
                      }}
                    />
                    <button
                      type="button"
                      class="icon-btn danger-hover"
                      onClick={() =>
                        setSide(pairs().filter((_, i) => i !== pi))
                      }
                    ><IconX size={14} /></button>
                  </div>
                )}
              </For>
              <button
                type="button"
                class="link-btn"
                style="font-size: 11px; align-self: flex-start"
                onClick={() => setSide([...pairs(), { label: "Field", value: "" }])}
              >
                + Add {side} row
              </button>
            </div>
          );
        };
        return (
          <div style="display: flex; flex-direction: column; gap: 8px">
            {renderPairCol("left")}
            {renderPairCol("right")}
          </div>
        );
      })()}
    </Show>
  );
}

function TextBlockEditor(props: { studio: StudioEditor; blk: Accessor<ReportDocBlock> }) {
  const { patchBlock } = props.studio;
  const blk = props.blk;
  return (
    <Show when={blk().kind === "text"}>
      {(() => {
        const tb = () => blk() as Extract<ReportDocBlock, { kind: "text" }>;
        return (
          <>
            <label class="field compact">
              <span>Heading (optional)</span>
              <input
                class="input compact"
                value={tb().heading ?? ""}
                onInput={(e) =>
                  patchBlock(blk().id, (b) => ({
                    ...(b as Extract<ReportDocBlock, { kind: "text" }>),
                    heading: e.currentTarget.value,
                  }))
                }
              />
            </label>
            <label class="field compact">
              <span>Markdown (supports {"{{param}}"}, {"{{currency(total)}}"})</span>
              <textarea
                class="input compact"
                rows={4}
                value={tb().markdown}
                onInput={(e) =>
                  patchBlock(blk().id, (b) => ({
                    ...(b as Extract<ReportDocBlock, { kind: "text" }>),
                    markdown: e.currentTarget.value,
                  }))
                }
              />
            </label>
          </>
        );
      })()}
    </Show>
  );
}

function DividerBlockEditor(props: { studio: StudioEditor; blk: Accessor<ReportDocBlock> }) {
  const { patchBlock } = props.studio;
  const blk = props.blk;
  return (
    <Show when={blk().kind === "divider"}>
      {(() => {
        const db = () => blk() as Extract<ReportDocBlock, { kind: "divider" }>;
        return (
          <select
            class="input compact"
            value={db().style}
            onChange={(e) =>
              patchBlock(blk().id, (b) => ({
                ...(b as Extract<ReportDocBlock, { kind: "divider" }>),
                style: e.currentTarget.value as "line" | "dashed" | "space",
              }))
            }
          >
            <option value="line">Solid Line</option>
            <option value="dashed">Dashed Line</option>
            <option value="space">Blank Spacer</option>
          </select>
        );
      })()}
    </Show>
  );
}
