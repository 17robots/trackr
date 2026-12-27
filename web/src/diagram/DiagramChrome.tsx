// The screen-space chrome over the diagram: the floating selection toolbar,
// the creation dock, and the zoom/grid/history controls.

import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import type { Attachment, TrackrNode } from "../api";
import {
  CANVAS_COLOR_PRESETS,
  computeCanvasBounds,
  downloadCanvasFile,
  downloadCanvasPng,
  downloadCanvasSvg,
  edgeCurveBetween,
  resolveCanvasColor,
  type CanvasEdge,
} from "../canvasDiagram";
import type { DiagramActions } from "./diagramActions";
import type { DiagramState } from "./diagramState";
import { IconChevronDown, IconPencil } from "../Icons";

interface ChromeProps {
  state: DiagramState;
  actions: DiagramActions;
  onCreateVaultPage?: (title: string, bodyMd: string) => Promise<TrackrNode | null>;
  onSynthesizeSelection?: () => void;
  onUploadFile?: (file: File) => Promise<Attachment | null>;
  onToast?: (msg: string) => void;
}

export function DiagramSelectionBar(props: ChromeProps) {
  const s = props.state;
  const a = props.actions;

  // World-space selection target (only recomputed when selection or doc changes, NOT on pan/zoom)
  const selectionTarget = createMemo(() => {
    const selIds = s.selectedNodeIds();
    if (selIds.size > 0) {
      const selNodes = s.doc().nodes.filter((n) => selIds.has(n.id));
      if (selNodes.length > 0) {
        const b = computeCanvasBounds(selNodes)!;
        return {
          kind: "nodes" as const,
          worldX: b.cx,
          worldY: b.minY,
          offsetY: -12,
          singleNode: selNodes.length === 1 ? selNodes[0] : null,
        };
      }
    }
    const selEdgeId = s.selectedEdgeId();
    if (selEdgeId) {
      const selEdge = s.doc().edges.find((e) => e.id === selEdgeId);
      if (selEdge) {
        const fn = s.nodeById().get(selEdge.fromNode);
        const tn = s.nodeById().get(selEdge.toNode);
        if (fn && tn) {
          const curve = edgeCurveBetween(selEdge, fn, tn);
          return {
            kind: "edge" as const,
            worldX: curve.mx,
            worldY: curve.my,
            offsetY: -16,
            edge: selEdge,
          };
        }
      }
    }
    return null;
  });

  // Lightweight screen-space anchor derived purely from cached world anchor + pan/zoom
  const selectionScreenPos = createMemo(() => {
    const target = selectionTarget();
    if (!target) return null;
    const z = s.zoom();
    return {
      left: target.worldX * z + s.tx(),
      top: target.worldY * z + s.ty() + target.offsetY,
    };
  });

  const [barSize, setBarSize] = createSignal({ w: 320, h: 36 });
  let barRo: ResizeObserver | null = null;
  const disconnectBarRo = () => {
    if (barRo) {
      barRo.disconnect();
      barRo = null;
    }
  };
  onCleanup(disconnectBarRo);

  const attachBarEl = (el: HTMLDivElement) => {
    disconnectBarRo();
    const updateSize = (w: number, h: number) => {
      const rw = Math.round(w);
      const rh = Math.round(h);
      if (rw > 0 && rh > 0) {
        setBarSize((prev) => (prev.w === rw && prev.h === rh ? prev : { w: rw, h: rh }));
      }
    };
    updateSize(el.offsetWidth, el.offsetHeight);
    if (typeof ResizeObserver !== "undefined") {
      barRo = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const box = Array.isArray(entry.borderBoxSize) ? entry.borderBoxSize[0] : entry.borderBoxSize;
        if (box && box.inlineSize > 0 && box.blockSize > 0) {
          updateSize(box.inlineSize, box.blockSize);
        } else if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
          updateSize(entry.contentRect.width, entry.contentRect.height);
        }
      });
      barRo.observe(el);
    }
  };

  createEffect(
    () => Boolean(!s.editingNodeId() && !s.isReadOnly() && selectionTarget()),
    (shown) => {
      if (!shown) disconnectBarRo();
    },
  );

  return (
    <Show when={!s.editingNodeId() && !s.isReadOnly() ? selectionTarget() : null}>
      {(tb) => (
        <div
          ref={attachBarEl}
          class="cd-selection-bar"
          style={{
            left: `${Math.max(8, Math.round((selectionScreenPos()?.left ?? 0) - barSize().w / 2))}px`,
            top: `${Math.max(10, Math.round((selectionScreenPos()?.top ?? 0) - barSize().h))}px`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {/* Color Swatches */}
          <div class="cd-swatch-group">
            <button
              type="button"
              class="cd-swatch cd-swatch-none"
              title="Default color"
              onClick={() => a.setColorOnSelection(undefined)}
            />
            <For each={CANVAS_COLOR_PRESETS}>
              {(c) => (
                <button
                  type="button"
                  class="cd-swatch"
                  style={{ background: c.hex }}
                  title={c.name}
                  onClick={() => a.setColorOnSelection(c.id)}
                />
              )}
            </For>
          </div>

          <span class="cd-bar-sep" />

          <Show when={tb().kind === "nodes"}>
            <Show when={tb().kind === "nodes" && tb().singleNode?.type !== "file"}>
              <button
                type="button"
                class="cd-bar-btn"
                title="Edit (Enter)"
                onClick={() => {
                  const sn = tb().kind === "nodes" ? tb().singleNode : null;
                  if (sn) s.setEditingNodeId(sn.id);
                }}
              >
                <IconPencil size={13} />
              </button>
            </Show>
            <Show when={tb().kind === "nodes" && tb().singleNode?.type === "group"}>
              {(() => {
                const grp = () => (tb().kind === "nodes" ? tb().singleNode : null);
                return (
                  <Show when={grp()}>
                    {(g) => (
                      <>
                        <button
                          type="button"
                          class={g().collapsed ? "cd-bar-btn active" : "cd-bar-btn"}
                          title={g().collapsed ? "Expand group" : "Collapse group"}
                          onClick={() => a.toggleGroupCollapsed(g().id)}
                        >
                          {g().collapsed ? "▸ Expand" : "▾ Collapse"}
                        </button>
                        <button
                          type="button"
                          class="cd-bar-btn"
                          title="Fit group frame tightly around its cards"
                          onClick={() => a.fitGroupToContents(g().id)}
                        >
                          ⊞ Fit
                        </button>
                        <button
                          type="button"
                          class="cd-bar-btn"
                          title="Cycle group fill style (Tinted / Outline / Solid)"
                          onClick={() => {
                            const cur = g().fillStyle ?? "tinted";
                            const next = cur === "tinted" ? "outline" : cur === "outline" ? "solid" : "tinted";
                            a.updateNode(g().id, { fillStyle: next });
                          }}
                        >
                          {g().fillStyle === "outline" ? "Outline" : g().fillStyle === "solid" ? "Solid" : "Tinted"}
                        </button>
                      </>
                    )}
                  </Show>
                );
              })()}
            </Show>
            <Show when={tb().kind === "nodes" && tb().singleNode?.type === "text"}>
              {(() => {
                const sn = () => (tb().kind === "nodes" ? tb().singleNode : null);
                return (
                  <Show when={sn()}>
                    {(n) => (
                      <button
                        type="button"
                        class={n().cardStyle === "label" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title={n().cardStyle === "label" ? "Switch to bordered card" : "Switch to borderless floating label"}
                        onClick={() => a.toggleTextCardStyle(n().id)}
                      >
                        {n().cardStyle === "label" ? "▭ Card" : "T Label"}
                      </button>
                    )}
                  </Show>
                );
              })()}
            </Show>
            <Show when={tb().kind === "nodes" && tb().singleNode?.type === "text" && props.onCreateVaultPage}>
              <button
                type="button"
                class="cd-bar-btn"
                title="Convert card into a linked Vault Page"
                onClick={() => {
                  const sn = tb().kind === "nodes" ? tb().singleNode : null;
                  if (!sn || !props.onCreateVaultPage) return;
                  void a.convertTextCardToPage(sn.id, props.onCreateVaultPage).then((ok) => {
                    if (ok) props.onToast?.("Converted card to Vault Page");
                  });
                }}
              >
                ↗ Page
              </button>
            </Show>
            <Show when={tb().kind === "nodes" && tb().singleNode?.type !== "group"}>
              <button
                type="button"
                class="cd-bar-btn"
                title="Pull linked vault notes & backlinks onto canvas"
                onClick={() => {
                  const added = a.pullLinkedNotes();
                  props.onToast?.(
                    added > 0
                      ? `Pulled ${added} linked ${added === 1 ? "note" : "notes"} onto canvas`
                      : "No new linked notes found for selection",
                  );
                }}
              >
                ✦ Pull Links
              </button>
            </Show>
            <Show when={tb().kind === "nodes" && props.onSynthesizeSelection}>
              <button
                type="button"
                class="cd-bar-btn"
                disabled={s.aiBusy()}
                title="Synthesize selected cards into a structured Vault Page with AI"
                onClick={() => props.onSynthesizeSelection?.()}
              >
                {s.aiBusy() ? "✧ Thinking…" : "✧ AI Brief"}
              </button>
            </Show>
            <Show when={tb().kind === "nodes" && s.selectedNodeIds().size >= 2}>
              <div class="cd-bar-anchor">
                <button
                  type="button"
                  class={s.alignMenuOpen() ? "cd-bar-btn active" : "cd-bar-btn"}
                  title="Align, distribute & match size"
                  onClick={() => s.setAlignMenuOpen(!s.alignMenuOpen())}
                >
                  Align <IconChevronDown size={10} />
                </button>
                <Show when={s.alignMenuOpen()}>
                  <div class="cd-bar-popover" onPointerDown={(e) => e.stopPropagation()}>
                    <div class="cd-popover-label">Align</div>
                    <div class="cd-popover-grid">
                      <button type="button" class="cd-bar-btn" title="Align left" onClick={() => { a.alignSelection("left"); s.setAlignMenuOpen(false); }}>⇤</button>
                      <button type="button" class="cd-bar-btn" title="Align horizontal center" onClick={() => { a.alignSelection("center"); s.setAlignMenuOpen(false); }}>⇹</button>
                      <button type="button" class="cd-bar-btn" title="Align right" onClick={() => { a.alignSelection("right"); s.setAlignMenuOpen(false); }}>⇥</button>
                      <button type="button" class="cd-bar-btn" title="Align top" onClick={() => { a.alignSelection("top"); s.setAlignMenuOpen(false); }}>⤒</button>
                      <button type="button" class="cd-bar-btn" title="Align vertical middle" onClick={() => { a.alignSelection("middle"); s.setAlignMenuOpen(false); }}>⇳</button>
                      <button type="button" class="cd-bar-btn" title="Align bottom" onClick={() => { a.alignSelection("bottom"); s.setAlignMenuOpen(false); }}>⤓</button>
                    </div>
                    <Show when={s.selectedNodeIds().size >= 3}>
                      <div class="cd-popover-label">Distribute</div>
                      <div class="cd-popover-row">
                        <button type="button" class="cd-bar-btn" onClick={() => { a.distributeSelection("horizontal"); s.setAlignMenuOpen(false); }}>Horizontal</button>
                        <button type="button" class="cd-bar-btn" onClick={() => { a.distributeSelection("vertical"); s.setAlignMenuOpen(false); }}>Vertical</button>
                      </div>
                    </Show>
                    <div class="cd-popover-label">Match size</div>
                    <div class="cd-popover-row">
                      <button type="button" class="cd-bar-btn" onClick={() => { a.matchSelectionSize("width"); s.setAlignMenuOpen(false); }}>Width</button>
                      <button type="button" class="cd-bar-btn" onClick={() => { a.matchSelectionSize("height"); s.setAlignMenuOpen(false); }}>Height</button>
                      <button type="button" class="cd-bar-btn" onClick={() => { a.matchSelectionSize("both"); s.setAlignMenuOpen(false); }}>Both</button>
                    </div>
                  </div>
                </Show>
              </div>
            </Show>
            <button
              type="button"
              class="cd-bar-btn"
              title="Duplicate (⌘D)"
              onClick={a.duplicateSelected}
            >
              ❐
            </button>
            <button
              type="button"
              class="cd-bar-btn"
              title="Wrap in Group (G)"
              onClick={() => a.addOrWrapGroup()}
            >
              ▢
            </button>
            <button
              type="button"
              class="cd-bar-btn"
              title="Bring to Front"
              onClick={a.bringSelectionToFront}
            >
              ↑
            </button>
            <button
              type="button"
              class="cd-bar-btn"
              title="Send to Back"
              onClick={a.sendSelectionToBack}
            >
              ↓
            </button>
          </Show>

          <Show when={tb().kind === "edge"}>
            {(() => {
              const edge = () => (tb().kind === "edge" ? (tb() as { edge: CanvasEdge }).edge : null);
              return (
                <Show when={edge()}>
                  {(ed) => (
                    <>
                      <button
                        type="button"
                        class="cd-bar-btn"
                        title="Edit edge label (Enter)"
                        onClick={() => {
                          s.setEdgeLabelDraft(ed().label ?? "");
                          s.setEditingEdgeId(ed().id);
                        }}
                      >
                        Label
                      </button>
                      <button
                        type="button"
                        class={(ed().fromEnd ?? "none") === "none" && (ed().toEnd ?? "arrow") === "arrow" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Arrow forward"
                        onClick={() => a.updateEdge(ed().id, { fromEnd: "none", toEnd: "arrow" })}
                      >
                        →
                      </button>
                      <button
                        type="button"
                        class={ed().fromEnd === "arrow" && (ed().toEnd ?? "arrow") === "arrow" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Bidirectional arrow"
                        onClick={() => a.updateEdge(ed().id, { fromEnd: "arrow", toEnd: "arrow" })}
                      >
                        ↔
                      </button>
                      <button
                        type="button"
                        class={(ed().fromEnd ?? "none") === "none" && ed().toEnd === "none" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Plain line (no arrow)"
                        onClick={() => a.updateEdge(ed().id, { fromEnd: "none", toEnd: "none" })}
                      >
                        —
                      </button>
                      <button
                        type="button"
                        class="cd-bar-btn"
                        title="Flip connector direction"
                        onClick={() => a.flipEdgeDirection(ed().id)}
                      >
                        ⇄
                      </button>
                      <span class="cd-bar-sep" />
                      <button
                        type="button"
                        class={(ed().lineStyle ?? "solid") === "solid" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Solid line"
                        onClick={() => a.updateEdge(ed().id, { lineStyle: "solid" })}
                      >
                        ━
                      </button>
                      <button
                        type="button"
                        class={ed().lineStyle === "dashed" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Dashed line"
                        onClick={() => a.updateEdge(ed().id, { lineStyle: "dashed" })}
                      >
                        ╌
                      </button>
                      <button
                        type="button"
                        class={ed().lineStyle === "dotted" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Dotted line"
                        onClick={() => a.updateEdge(ed().id, { lineStyle: "dotted" })}
                      >
                        ┄
                      </button>
                      <span class="cd-bar-sep" />
                      <button
                        type="button"
                        class={(ed().routeStyle ?? "curved") === "curved" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Curved Bezier"
                        onClick={() => a.updateEdge(ed().id, { routeStyle: "curved" })}
                      >
                        ∿
                      </button>
                      <button
                        type="button"
                        class={ed().routeStyle === "straight" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Straight line"
                        onClick={() => a.updateEdge(ed().id, { routeStyle: "straight" })}
                      >
                        ╱
                      </button>
                      <button
                        type="button"
                        class={ed().routeStyle === "orthogonal" ? "cd-bar-btn active" : "cd-bar-btn"}
                        title="Right-angle elbow"
                        onClick={() => a.updateEdge(ed().id, { routeStyle: "orthogonal" })}
                      >
                        ┐
                      </button>
                      <span class="cd-bar-sep" />
                      <button
                        type="button"
                        class="cd-bar-btn"
                        title="Cycle connector thickness"
                        onClick={() => {
                          const w = ed().strokeWidth ?? 2;
                          const next = w === 1 ? 2 : w === 2 ? 3 : 1;
                          a.updateEdge(ed().id, { strokeWidth: next });
                        }}
                      >
                        {ed().strokeWidth === 1 ? "1px" : ed().strokeWidth === 3 ? "3px" : "2px"}
                      </button>
                    </>
                  )}
                </Show>
              );
            })()}
          </Show>

          <span class="cd-bar-sep" />
          <button
            type="button"
            class="cd-bar-btn danger"
            title="Delete (Backspace)"
            onClick={a.deleteSelection}
          >
            ×
          </button>
        </div>
      )}
    </Show>
  );
}

/** Bottom-center creation dock (Obsidian-style). */
export function DiagramDock(props: ChromeProps) {
  const s = props.state;
  const a = props.actions;
  let imgInputEl: HTMLInputElement | undefined;
  return (
    <Show when={!s.isReadOnly()}>
      <div class="cd-dock" onPointerDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          class="cd-dock-btn"
          title="Add Card (N or double-click canvas)"
          onClick={() => a.addTextCard(undefined, undefined, true)}
        >
          <span class="cd-dock-glyph">▭</span>
          <span>Card</span>
        </button>

        <button
          type="button"
          class="cd-dock-btn"
          title="Add Borderless Text Label (T)"
          onClick={() => a.addLabelCard(undefined, undefined, true)}
        >
          <span class="cd-dock-glyph">T</span>
          <span>Label</span>
        </button>

        <div class="cd-dock-anchor">
          <button
            type="button"
            class={s.notePickerOpen() ? "cd-dock-btn active" : "cd-dock-btn"}
            title="Add Note from Vault"
            onClick={() => {
              s.setLinkPromptOpen(false);
              s.setNotePickerOpen(!s.notePickerOpen());
            }}
          >
            <span class="cd-dock-glyph">¶</span>
            <span>Note</span>
          </button>
          <Show when={s.notePickerOpen()}>
            <div class="cd-dock-popover" onPointerDown={(e) => e.stopPropagation()}>
              <input
                class="cd-dock-search"
                placeholder="Search vault notes…"
                value={s.noteQuery()}
                ref={(el) => queueMicrotask(() => el.focus())}
                onInput={(e) => s.setNoteQuery(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") s.setNotePickerOpen(false);
                  else if (e.key === "Enter" && s.pickerNodes().length > 0) {
                    e.preventDefault();
                    a.addFileCard(s.pickerNodes()[0]);
                  }
                }}
              />
              <div class="cd-dock-list">
                <For each={s.pickerNodes()}>
                  {(n) => (
                    <button
                      type="button"
                      class="cd-dock-list-item"
                      onClick={() => a.addFileCard(n)}
                    >
                      <span class="cd-dock-item-ic">{String(n.props?.icon ?? "¶")}</span>
                      <span class="cd-dock-item-title">{n.title}</span>
                    </button>
                  )}
                </For>
                <Show when={s.pickerNodes().length === 0}>
                  <div class="cd-dock-empty">No matching notes</div>
                </Show>
              </div>
            </div>
          </Show>
        </div>

        <button
          type="button"
          class="cd-dock-btn"
          title="Add Group (G)"
          onClick={() => a.addOrWrapGroup()}
        >
          <span class="cd-dock-glyph">▢</span>
          <span>Group</span>
        </button>

        <div class="cd-dock-anchor">
          <button
            type="button"
            class={s.linkPromptOpen() ? "cd-dock-btn active" : "cd-dock-btn"}
            title="Add Web Link Card"
            onClick={() => {
              s.setNotePickerOpen(false);
              s.setLinkPromptOpen(!s.linkPromptOpen());
            }}
          >
            <span class="cd-dock-glyph">↗</span>
            <span>Link</span>
          </button>
          <Show when={s.linkPromptOpen()}>
            <div class="cd-dock-popover" onPointerDown={(e) => e.stopPropagation()}>
              <div class="cd-dock-link-row">
                <input
                  class="cd-dock-search"
                  placeholder="https://…"
                  value={s.linkUrlDraft()}
                  ref={(el) => queueMicrotask(() => el.focus())}
                  onInput={(e) => s.setLinkUrlDraft(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      a.addLinkCard(s.linkUrlDraft());
                    } else if (e.key === "Escape") {
                      s.setLinkPromptOpen(false);
                    }
                  }}
                />
                <button
                  type="button"
                  class="btn primary compact"
                  onClick={() => a.addLinkCard(s.linkUrlDraft())}
                >
                  Add
                </button>
              </div>
            </div>
          </Show>
        </div>

        <Show when={props.onUploadFile}>
          <input
            ref={imgInputEl}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (!file || !props.onUploadFile) return;
              void props.onUploadFile(file).then((att) => {
                if (!att) return;
                const path = att.url || att.filename;
                if (path) a.addImageCard(path);
              });
            }}
          />
          <button
            type="button"
            class="cd-dock-btn"
            title="Add Image Card (or drop image onto canvas)"
            onClick={() => imgInputEl?.click()}
          >
            <span class="cd-dock-glyph">▣</span>
            <span>Image</span>
          </button>
        </Show>

        <span class="cd-bar-sep" />
        <div class="cd-dock-anchor">
          <button
            type="button"
            class={s.layoutMenuOpen() ? "cd-dock-btn active" : "cd-dock-btn"}
            title="Tidy auto-layout (Tree, Flow, or Grid)"
            onClick={() => {
              s.setNotePickerOpen(false);
              s.setLinkPromptOpen(false);
              s.setLayoutMenuOpen(!s.layoutMenuOpen());
            }}
          >
            <span class="cd-dock-glyph">⊞</span>
            <span>Tidy</span>
          </button>
          <Show when={s.layoutMenuOpen()}>
            <div class="cd-dock-popover cd-tidy-popover" onPointerDown={(e) => e.stopPropagation()}>
              <div class="cd-popover-label">Auto-layout {s.selectedNodeIds().size > 1 ? "selection" : "board"}</div>
              <button type="button" class="cd-ctx-item" onClick={() => a.tidyLayout("tree")}>
                <span>⊤ Tree (Top-Down)</span>
              </button>
              <button type="button" class="cd-ctx-item" onClick={() => a.tidyLayout("flow")}>
                <span>⊢ Flow (Left-to-Right)</span>
              </button>
              <button type="button" class="cd-ctx-item" onClick={() => a.tidyLayout("grid")}>
                <span>⊞ Neat Grid</span>
              </button>
            </div>
          </Show>
        </div>
      </div>
    </Show>
  );
}

/** Bottom-right zoom, grid, search, minimap, frame stepper, lock and export pill. */
export function DiagramControls(props: { state: DiagramState; actions: DiagramActions; title: string }) {
  const s = props.state;
  const a = props.actions;
  const exportTheme = () => {
    const t = document.documentElement.dataset.theme ?? "notion";
    return t === "notion-light" || t === "paper" ? ("light" as const) : ("dark" as const);
  };
  return (
    <div class="cd-controls" onPointerDown={(e) => e.stopPropagation()}>
      <Show when={s.groupFrames().length > 0}>
        <button
          type="button"
          class="cd-ctrl-btn"
          title="Previous Group Frame"
          onClick={() => a.jumpToFrame(-1)}
        >
          ‹
        </button>
        <button
          type="button"
          class="cd-ctrl-frame"
          title="Jump to current Group Frame"
          onClick={() => a.jumpToFrame(s.activeFrameIdx(), true)}
        >
          {s.groupFrames()[s.activeFrameIdx() % s.groupFrames().length]?.label || `Frame ${(s.activeFrameIdx() % s.groupFrames().length) + 1}`}{" "}
          <span class="muted">
            {(s.activeFrameIdx() % s.groupFrames().length) + 1}/{s.groupFrames().length}
          </span>
        </button>
        <button
          type="button"
          class="cd-ctrl-btn"
          title="Next Group Frame"
          onClick={() => a.jumpToFrame(1)}
        >
          ›
        </button>
        <span class="cd-bar-sep" />
      </Show>
      <button
        type="button"
        class="cd-ctrl-btn"
        disabled={!s.canUndo() || s.isReadOnly()}
        title="Undo (⌘Z)"
        onClick={s.handleUndo}
      >
        ↶
      </button>
      <button
        type="button"
        class="cd-ctrl-btn"
        disabled={!s.canRedo() || s.isReadOnly()}
        title="Redo (⌘⇧Z)"
        onClick={s.handleRedo}
      >
        ↷
      </button>
      <span class="cd-bar-sep" />
      <button
        type="button"
        class={s.searchOpen() ? "cd-ctrl-btn active" : "cd-ctrl-btn"}
        title="Search cards (⌘F)"
        onClick={() => s.setSearchOpen(!s.searchOpen())}
      >
        ⌕
      </button>
      <button
        type="button"
        class={s.minimapOpen() ? "cd-ctrl-btn active" : "cd-ctrl-btn"}
        title="Toggle minimap (M)"
        onClick={() => s.setMinimapOpen(!s.minimapOpen())}
      >
        ▤
      </button>
      <button
        type="button"
        class={s.canvasLocked() ? "cd-ctrl-btn active" : "cd-ctrl-btn"}
        title={s.canvasLocked() ? "Canvas locked (click to unlock)" : "Lock canvas (read-only pan/zoom)"}
        onClick={() => s.setCanvasLocked(!s.canvasLocked())}
      >
        {s.canvasLocked() ? "🔒" : "🔓"}
      </button>
      <button
        type="button"
        class={s.snapToGrid() ? "cd-ctrl-btn active" : "cd-ctrl-btn"}
        title={s.snapToGrid() ? "Snap to grid: ON (hold Alt to bypass)" : "Snap to grid: OFF"}
        onClick={() => s.setSnapToGrid(!s.snapToGrid())}
      >
        ⊞
      </button>
      <span class="cd-bar-sep" />
      <button
        type="button"
        class="cd-ctrl-btn"
        title="Zoom out (-)"
        onClick={() => s.zoomByFactor(1 / 1.2)}
      >
        −
      </button>
      <button
        type="button"
        class="cd-ctrl-zoom"
        title="Reset to 100%"
        onClick={s.resetZoom}
      >
        {Math.round(s.zoom() * 100)}%
      </button>
      <button
        type="button"
        class="cd-ctrl-btn"
        title="Zoom in (+)"
        onClick={() => s.zoomByFactor(1.2)}
      >
        +
      </button>
      <button
        type="button"
        class="cd-ctrl-btn"
        title="Zoom to fit all (F or 0)"
        onClick={() => s.zoomToFit()}
      >
        ⊡
      </button>
      <span class="cd-bar-sep" />
      <div class="cd-bar-anchor">
        <button
          type="button"
          class={s.exportMenuOpen() ? "cd-ctrl-btn active" : "cd-ctrl-btn"}
          title="Export canvas (.canvas, .svg, .png)"
          onClick={() => s.setExportMenuOpen(!s.exportMenuOpen())}
        >
          ↓ Export
        </button>
        <Show when={s.exportMenuOpen()}>
          <div class="cd-export-popover" onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              class="cd-ctx-item"
              onClick={() => {
                s.setExportMenuOpen(false);
                downloadCanvasFile(props.title, s.doc());
              }}
            >
              <span>❖ Obsidian JSON Canvas (.canvas)</span>
            </button>
            <button
              type="button"
              class="cd-ctx-item"
              onClick={() => {
                s.setExportMenuOpen(false);
                downloadCanvasSvg(props.title, s.doc(), exportTheme());
              }}
            >
              <span>◇ Vector Diagram (.svg)</span>
            </button>
            <button
              type="button"
              class="cd-ctx-item"
              onClick={() => {
                s.setExportMenuOpen(false);
                downloadCanvasPng(props.title, s.doc(), exportTheme());
              }}
            >
              <span>▣ High-DPI Image (.png)</span>
            </button>
          </div>
        </Show>
      </div>
    </div>
  );
}

/** Interactive corner minimap showing groups, colored cards, edges, and live viewport frame. */
export function DiagramMinimap(props: { state: DiagramState }) {
  const s = props.state;
  const W = 176;
  const H = 114;

  // Static content-derived minimap transform: ONLY recomputes when nodes change, never on pan/zoom.
  const contentGeom = createMemo(() => {
    const nodes = s.doc().nodes;
    const nodeBounds = computeCanvasBounds(nodes);
    if (!nodeBounds) {
      return { scale: 1, offX: W / 2, offY: H / 2 };
    }
    const pad = 160;
    const minX = nodeBounds.minX - pad;
    const minY = nodeBounds.minY - pad;
    const maxX = nodeBounds.maxX + pad;
    const maxY = nodeBounds.maxY + pad;
    const spanW = Math.max(200, maxX - minX);
    const spanH = Math.max(150, maxY - minY);
    const scale = Math.min((W - 12) / spanW, (H - 12) / spanH);
    const offX = (W - spanW * scale) / 2 - minX * scale;
    const offY = (H - spanH * scale) / 2 - minY * scale;
    return { scale, offX, offY };
  });

  const groupRects = createMemo(() => {
    const { scale, offX, offY } = contentGeom();
    const out: Array<{
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
      fill: string;
      stroke: string;
    }> = [];
    for (const g of s.doc().nodes) {
      if (g.type !== "group") continue;
      const col = resolveCanvasColor(g.color);
      out.push({
        id: g.id,
        x: g.x * scale + offX,
        y: g.y * scale + offY,
        width: Math.max(4, g.width * scale),
        height: Math.max(4, g.height * scale),
        fill: col ? col.bg : "rgba(128,128,128,0.12)",
        stroke: col ? col.border : "var(--border)",
      });
    }
    return out;
  });

  const edgeLines = createMemo(() => {
    const { scale, offX, offY } = contentGeom();
    const map = s.nodeById();
    const out: Array<{ id: string; x1: number; y1: number; x2: number; y2: number }> = [];
    for (const e of s.doc().edges) {
      const fn = map.get(e.fromNode);
      const tn = map.get(e.toNode);
      if (!fn || !tn) continue;
      out.push({
        id: e.id,
        x1: (fn.x + fn.width / 2) * scale + offX,
        y1: (fn.y + fn.height / 2) * scale + offY,
        x2: (tn.x + tn.width / 2) * scale + offX,
        y2: (tn.y + tn.height / 2) * scale + offY,
      });
    }
    return out;
  });

  const cardRects = createMemo(() => {
    const { scale, offX, offY } = contentGeom();
    const out: Array<{
      id: string;
      x: number;
      y: number;
      width: number;
      height: number;
      baseFill: string;
    }> = [];
    for (const n of s.doc().nodes) {
      if (n.type === "group") continue;
      const col = resolveCanvasColor(n.color);
      out.push({
        id: n.id,
        x: n.x * scale + offX,
        y: n.y * scale + offY,
        width: Math.max(3, n.width * scale),
        height: Math.max(3, n.height * scale),
        baseFill: col ? col.stroke : "var(--text-soft, var(--muted))",
      });
    }
    return out;
  });

  // Lightweight live viewport indicator: the ONLY element reacting to pan/zoom.
  const vpRect = createMemo(() => {
    const { scale, offX, offY } = contentGeom();
    const vs = s.viewportSize();
    const z = s.zoom();
    const vpWorldMinX = -s.tx() / z;
    const vpWorldMinY = -s.ty() / z;
    const vpWorldW = vs.width / z;
    const vpWorldH = vs.height / z;
    const width = Math.min(W - 2, Math.max(10, vpWorldW * scale));
    const height = Math.min(H - 2, Math.max(8, vpWorldH * scale));
    const rawX = vpWorldMinX * scale + offX;
    const rawY = vpWorldMinY * scale + offY;
    const x = Math.max(-width + 6, Math.min(W - 6, rawX));
    const y = Math.max(-height + 6, Math.min(H - 6, rawY));
    return { x, y, width, height };
  });

  let stopMinimapDrag: (() => void) | null = null;
  const cleanupMinimapDrag = () => {
    if (stopMinimapDrag) {
      const fn = stopMinimapDrag;
      stopMinimapDrag = null;
      fn();
    }
  };
  onCleanup(cleanupMinimapDrag);

  function panToClientPos(rect: DOMRect, clientX: number, clientY: number) {
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const g = contentGeom();
    const wx = (mx - g.offX) / g.scale;
    const wy = (my - g.offY) / g.scale;
    const vs = s.viewportSize();
    s.setTx(vs.width / 2 - wx * s.zoom());
    s.setTy(vs.height / 2 - wy * s.zoom());
  }

  return (
    <Show when={s.minimapOpen() && s.doc().nodes.length > 0}>
      <div class="cd-minimap" onPointerDown={(e) => e.stopPropagation()}>
        <svg
          width={W}
          height={H}
          class="cd-minimap-svg"
          onPointerDown={(e) => {
            e.stopPropagation();
            cleanupMinimapDrag();
            const svgRect = e.currentTarget.getBoundingClientRect();
            panToClientPos(svgRect, e.clientX, e.clientY);
            let rafId: number | null = null;
            let pendingEv: PointerEvent | null = null;
            const move = (ev: PointerEvent) => {
              if (typeof requestAnimationFrame !== "function") {
                panToClientPos(svgRect, ev.clientX, ev.clientY);
                return;
              }
              pendingEv = ev;
              if (rafId === null) {
                rafId = requestAnimationFrame(() => {
                  rafId = null;
                  const latest = pendingEv;
                  pendingEv = null;
                  if (latest) panToClientPos(svgRect, latest.clientX, latest.clientY);
                });
              }
            };
            const stop = () => {
              if (rafId !== null && typeof cancelAnimationFrame === "function") {
                cancelAnimationFrame(rafId);
              }
              rafId = null;
              pendingEv = null;
              window.removeEventListener("pointermove", move);
              window.removeEventListener("pointerup", up);
              window.removeEventListener("pointercancel", up);
            };
            const up = () => {
              const flushEv = pendingEv;
              cleanupMinimapDrag();
              if (flushEv) panToClientPos(svgRect, flushEv.clientX, flushEv.clientY);
            };
            stopMinimapDrag = stop;
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", up);
            window.addEventListener("pointercancel", up);
          }}
        >
          <For each={groupRects()}>
            {(g) => (
              <rect
                x={g.x}
                y={g.y}
                width={g.width}
                height={g.height}
                rx={2}
                fill={g.fill}
                stroke={g.stroke}
                stroke-width={0.75}
              />
            )}
          </For>
          <For each={edgeLines()}>
            {(e) => (
              <line
                x1={e.x1}
                y1={e.y1}
                x2={e.x2}
                y2={e.y2}
                stroke="var(--muted)"
                stroke-width={0.8}
                stroke-opacity={0.5}
              />
            )}
          </For>
          <For each={cardRects()}>
            {(n) => {
              const sel = () => s.selectedNodeIds().has(n.id);
              return (
                <rect
                  x={n.x}
                  y={n.y}
                  width={n.width}
                  height={n.height}
                  rx={1.5}
                  fill={sel() ? "var(--accent)" : n.baseFill}
                  fill-opacity={sel() ? 0.95 : 0.65}
                />
              );
            }}
          </For>
          <rect
            class="cd-minimap-vp"
            x={vpRect().x}
            y={vpRect().y}
            width={vpRect().width}
            height={vpRect().height}
            rx={2}
          />
        </svg>
      </div>
    </Show>
  );
}

/** Floating in-canvas card search bar (⌘F). */
export function DiagramSearchBar(props: { state: DiagramState }) {
  const s = props.state;

  function jumpToMatch(index: number) {
    const list = s.searchMatches();
    if (list.length === 0) return;
    const safeIdx = ((index % list.length) + list.length) % list.length;
    s.setSearchMatchIdx(safeIdx);
    const hit = list[safeIdx];
    s.setSelectedNodeIds(new Set([hit.id]));
    s.setSelectedEdgeId(null);
    s.panToNode(hit);
  }

  return (
    <Show when={s.searchOpen()}>
      <div class="cd-search-bar" onPointerDown={(e) => e.stopPropagation()}>
        <span class="cd-search-icon">⌕</span>
        <input
          class="cd-search-input"
          placeholder="Find card on canvas…"
          value={s.searchQuery()}
          ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
          onInput={(e) => {
            s.setSearchQuery(e.currentTarget.value);
            s.setSearchMatchIdx(0);
            const list = s.searchMatches();
            if (list.length > 0) {
              s.setSelectedNodeIds(new Set([list[0].id]));
              s.panToNode(list[0]);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              jumpToMatch(s.searchMatchIdx() + (e.shiftKey ? -1 : 1));
            } else if (e.key === "Escape") {
              e.preventDefault();
              s.setSearchOpen(false);
              s.focusViewport();
            }
          }}
        />
        <span class="cd-search-count">
          {s.searchMatches().length > 0
            ? `${(s.searchMatchIdx() % s.searchMatches().length) + 1}/${s.searchMatches().length}`
            : s.searchQuery().trim()
              ? "0"
              : ""}
        </span>
        <button
          type="button"
          class="cd-ctrl-btn"
          disabled={s.searchMatches().length === 0}
          title="Previous match (⇧Enter)"
          onClick={() => jumpToMatch(s.searchMatchIdx() - 1)}
        >
          ‹
        </button>
        <button
          type="button"
          class="cd-ctrl-btn"
          disabled={s.searchMatches().length === 0}
          title="Next match (Enter)"
          onClick={() => jumpToMatch(s.searchMatchIdx() + 1)}
        >
          ›
        </button>
        <button
          type="button"
          class="cd-ctrl-btn"
          title="Close search (Esc)"
          onClick={() => {
            s.setSearchOpen(false);
            s.focusViewport();
          }}
        >
          ×
        </button>
      </div>
    </Show>
  );
}

/** Right-click context menu for background, cards, and edges. */
export function DiagramContextMenu(props: ChromeProps) {
  const s = props.state;
  const a = props.actions;

  const menuPos = createMemo(() => {
    const cm = s.contextMenu();
    const vp = s.viewport();
    if (!cm || !vp) return null;
    const rect = vp.getBoundingClientRect();
    const x = Math.max(8, Math.min(rect.width - 210, cm.clientX - rect.left));
    const y = Math.max(8, Math.min(rect.height - 240, cm.clientY - rect.top));
    return { x, y, cm };
  });

  const close = () => s.setContextMenu(null);

  return (
    <Show when={menuPos()}>
      {(mp) => {
        const cm = () => mp().cm;
        const targetNode = () => {
          const t = cm().target;
          return t.kind === "node" ? s.nodeById().get(t.nodeId) ?? null : null;
        };
        return (
          <div
            class="cd-ctx-menu"
            style={{ left: `${mp().x}px`, top: `${mp().y}px` }}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <Show when={cm().target.kind === "canvas"}>
              <Show when={!s.isReadOnly()}>
                <button
                  type="button"
                  class="cd-ctx-item"
                  onClick={() => {
                    a.addTextCard(cm().worldX, cm().worldY, true);
                    close();
                  }}
                >
                  <span>▭ Add Card here</span>
                  <span class="cd-ctx-key">N</span>
                </button>
                <button
                  type="button"
                  class="cd-ctx-item"
                  onClick={() => {
                    a.addLabelCard(cm().worldX, cm().worldY, true);
                    close();
                  }}
                >
                  <span>T Add Floating Label</span>
                  <span class="cd-ctx-key">T</span>
                </button>
                <button
                  type="button"
                  class="cd-ctx-item"
                  onClick={() => {
                    a.addOrWrapGroup(cm().worldX, cm().worldY);
                    close();
                  }}
                >
                  <span>▢ Add Group here</span>
                  <span class="cd-ctx-key">G</span>
                </button>
                <button
                  type="button"
                  class="cd-ctx-item"
                  onClick={() => {
                    void a.pasteFromClipboard(cm().worldX, cm().worldY);
                    close();
                  }}
                >
                  <span>⎘ Paste here</span>
                  <span class="cd-ctx-key">⌘V</span>
                </button>
                <div class="cd-ctx-sep" />
              </Show>
              <button
                type="button"
                class="cd-ctx-item"
                onClick={() => {
                  s.zoomToFit();
                  close();
                }}
              >
                <span>⊡ Zoom to Fit</span>
                <span class="cd-ctx-key">F</span>
              </button>
              <button
                type="button"
                class="cd-ctx-item"
                onClick={() => {
                  s.setCanvasLocked(!s.canvasLocked());
                  close();
                }}
              >
                <span>{s.canvasLocked() ? "🔓 Unlock Canvas" : "🔒 Lock Canvas"}</span>
              </button>
            </Show>

            <Show when={cm().target.kind === "node" && targetNode()}>
              {(node) => (
                <>
                  <Show when={!s.isReadOnly() && node().type !== "file"}>
                    <button
                      type="button"
                      class="cd-ctx-item"
                      onClick={() => {
                        s.setEditingNodeId(node().id);
                        close();
                      }}
                    >
                      <span>✎ Edit</span>
                      <span class="cd-ctx-key">Enter</span>
                    </button>
                  </Show>
                  <Show when={!s.isReadOnly() && node().type !== "group"}>
                    <button
                      type="button"
                      class="cd-ctx-item"
                      onClick={() => {
                        const added = a.pullLinkedNotes(new Set([node().id]));
                        close();
                        props.onToast?.(
                          added > 0
                            ? `Pulled ${added} linked ${added === 1 ? "note" : "notes"}`
                            : "No new linked notes found",
                        );
                      }}
                    >
                      <span>✦ Pull Linked Notes</span>
                    </button>
                  </Show>
                  <Show when={!s.isReadOnly() && node().type === "text"}>
                    <button
                      type="button"
                      class="cd-ctx-item"
                      onClick={() => {
                        a.toggleTextCardStyle(node().id);
                        close();
                      }}
                    >
                      <span>{node().cardStyle === "label" ? "▭ Switch to Card" : "T Switch to Floating Label"}</span>
                    </button>
                  </Show>
                  <Show when={!s.isReadOnly() && node().type === "text" && props.onCreateVaultPage}>
                    <button
                      type="button"
                      class="cd-ctx-item"
                      onClick={() => {
                        close();
                        void a.convertTextCardToPage(node().id, props.onCreateVaultPage!).then((ok) => {
                          if (ok) props.onToast?.("Converted card to Vault Page");
                        });
                      }}
                    >
                      <span>↗ Convert to Vault Page</span>
                    </button>
                  </Show>
                  <Show when={!s.isReadOnly()}>
                    <button
                      type="button"
                      class="cd-ctx-item"
                      onClick={() => {
                        a.copySelectionToClipboard();
                        close();
                      }}
                    >
                      <span>⎘ Copy</span>
                      <span class="cd-ctx-key">⌘C</span>
                    </button>
                    <button
                      type="button"
                      class="cd-ctx-item"
                      onClick={() => {
                        a.duplicateSelected();
                        close();
                      }}
                    >
                      <span>❐ Duplicate</span>
                      <span class="cd-ctx-key">⌘D</span>
                    </button>
                    <button
                      type="button"
                      class="cd-ctx-item"
                      onClick={() => {
                        a.addOrWrapGroup();
                        close();
                      }}
                    >
                      <span>▢ Wrap in Group</span>
                      <span class="cd-ctx-key">G</span>
                    </button>
                    <div class="cd-ctx-sep" />
                    <button
                      type="button"
                      class="cd-ctx-item"
                      onClick={() => {
                        a.bringSelectionToFront();
                        close();
                      }}
                    >
                      <span>↑ Bring to Front</span>
                    </button>
                    <button
                      type="button"
                      class="cd-ctx-item"
                      onClick={() => {
                        a.sendSelectionToBack();
                        close();
                      }}
                    >
                      <span>↓ Send to Back</span>
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="cd-ctx-item"
                    onClick={() => {
                      a.zoomToSelection();
                      close();
                    }}
                  >
                    <span>⊡ Zoom to Selection</span>
                    <span class="cd-ctx-key">Z</span>
                  </button>
                  <Show when={!s.isReadOnly()}>
                    <div class="cd-ctx-sep" />
                    <button
                      type="button"
                      class="cd-ctx-item danger"
                      onClick={() => {
                        a.deleteSelection();
                        close();
                      }}
                    >
                      <span>× Delete</span>
                      <span class="cd-ctx-key">⌫</span>
                    </button>
                  </Show>
                </>
              )}
            </Show>

            <Show when={cm().target.kind === "edge"}>
              {(() => {
                const edgeId = () => {
                  const t = cm().target;
                  return t.kind === "edge" ? t.edgeId : "";
                };
                const edge = () => s.doc().edges.find((e) => e.id === edgeId());
                return (
                  <Show when={!s.isReadOnly() && edge()}>
                    {(ed) => (
                      <>
                        <button
                          type="button"
                          class="cd-ctx-item"
                          onClick={() => {
                            s.setEdgeLabelDraft(ed().label ?? "");
                            s.setEditingEdgeId(ed().id);
                            close();
                          }}
                        >
                          <span>✎ Edit Label</span>
                          <span class="cd-ctx-key">Enter</span>
                        </button>
                        <button
                          type="button"
                          class="cd-ctx-item"
                          onClick={() => {
                            a.flipEdgeDirection(ed().id);
                            close();
                          }}
                        >
                          <span>⇄ Flip Direction</span>
                        </button>
                        <div class="cd-ctx-sep" />
                        <button
                          type="button"
                          class="cd-ctx-item danger"
                          onClick={() => {
                            a.deleteSelection();
                            close();
                          }}
                        >
                          <span>× Delete Connection</span>
                          <span class="cd-ctx-key">⌫</span>
                        </button>
                      </>
                    )}
                  </Show>
                );
              })()}
            </Show>
          </div>
        );
      }}
    </Show>
  );
}
