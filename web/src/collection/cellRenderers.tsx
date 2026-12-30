import { createSignal, For, Show, type Element as SolidElement } from "solid-js";
import { IconCheckSquare, IconPencil, IconSquare } from "../Icons";
import {
  currencySymbolOf,
  formatCurrencyValue,
  formatDateRangeDisplay,
  formatMultiValue,
  formatRelationIds,
  formulaExprOf,
  getNodeByIdMap,
  isComputedField,
  isCurrencyField,
  isMultiSelectField,
  isProgressField,
  isRatingField,
  multiSelectChoicesOf,
  tagColorForValue,
  parseCheckboxValue,
  parseMultiValue,
  parseProgressValue,
  parseRatingValue,
  parseRelationIds,
  ratingMaxOf,
  relationCandidatesAny,
  relationTargetOf,
  resolveRelationNodes,
  type PropValue,
  type TrackrNode,
} from "../api";
import { fieldValueOf, isStatusLikeCol, parseHttpUrl } from "../collectionEngine";
import { InlineDateRangeEditor, InlineSelectEditor, InlineTextEditor } from "../InlineCellEditors";
import { evaluateComputedField, getCompiledFormMeta, parseExtendedRollupSpec, type ComputedResult } from "../formulas";
import { hasWikilinks, SelectPillLabel, WikilinkText } from "../WikilinkText";
import type { CollectionActions } from "./context";
import { pageViewOf, viewIcon, viewCellText } from "../pageView";

// Renderers for an item's title and property values, shared by every view:
// table cells, list/card/board chips, compact badges and inline editors.
export function createCellRenderers(deps: CollectionActions) {
  const {
    props,
    setEditingCell,
    setRenamingNode,
    setFocusedNodeId,
    setFocusedColIdx,
    isCellFocusedKey,
    isRowRenaming,
    isCellEditing,
    poolNodes,
    poolNodesById,
    effectiveModelForm,
    fieldByCol,
    colorsForCol,
    activeView,
    openCellEditor,
    refocusCollection,
    navigateFromCell,
  } = deps;

  function commitInlineCell(node: TrackrNode, col: string, rawVal: string) {
    setEditingCell(null);
    refocusCollection();
    if (!props.onQuickPropChange) return;
    const f = fieldByCol(col);
    const trimmed = rawVal.trim();
    const prev = node.props[col];
    if (f && relationTargetOf(f)) {
      const ids = parseRelationIds(trimmed);
      const nextVal = formatRelationIds(ids);
      if (String(prev ?? "") === String(nextVal)) return;
      props.onQuickPropChange(node, col, nextVal);
      return;
    }
    if (f?.widget === "number") {
      if (trimmed === "") {
        if (prev === undefined || prev === "") return;
        props.onQuickPropChange(node, col, "");
        return;
      }
      const cleaned = isCurrencyField(f)
        ? trimmed.replace(/[$€£¥,\s]/g, "")
        : isProgressField(f)
          ? trimmed.replace(/%$/, "")
          : trimmed;
      let num = Number(cleaned);
      if (Number.isFinite(num)) {
        if (isProgressField(f)) num = Math.max(0, Math.min(100, Math.round(num)));
        else if (isRatingField(f)) num = Math.max(0, Math.min(ratingMaxOf(f), Math.round(num)));
      }
      const finalVal: PropValue = Number.isNaN(num) ? trimmed : num;
      if (prev === finalVal) return;
      props.onQuickPropChange(node, col, finalVal);
      return;
    }
    if (String(prev ?? "") === trimmed) return;
    props.onQuickPropChange(node, col, trimmed);
  }

  function commitInlineRename(node: TrackrNode, draft: string) {
    setRenamingNode(null);
    refocusCollection();
    const clean = draft.trim();
    if (!clean || clean === node.title) return;
    props.onQuickRename?.(node, clean);
  }

  // Reusable inline title (with Open ↗ pill in Table view + hover rename & delete!)
  function renderEditableTitle(node: TrackrNode, tableMode = false) {
    const isRenaming = () => isRowRenaming(node.id);
    return (
      <Show
        when={!isRenaming()}
        fallback={
          <InlineTextEditor
            initialValue={node.title}
            minWidth="120px"
            onCommit={(val) => commitInlineRename(node, val)}
            onCancel={() => {
              setRenamingNode(null);
              refocusCollection();
            }}
            onOpenItem={() => props.onOpenNode(node)}
            onNavigate={
              tableMode ? (dir) => navigateFromCell(node, "__title__", dir) : undefined
            }
          />
        }
      >
        <span class="editable-title-wrap">
          <Show when={pageViewOf(node) !== "text"}>
            <span class="container-glyph">{viewIcon(pageViewOf(node))}</span>
          </Show>
          <span class="editable-title-text">{node.title}</span>
          <Show when={props.onQuickRename && !tableMode}>
            <button
              type="button"
              class="inline-rename-btn"
              title="Rename inline"
              onClick={(e) => {
                e.stopPropagation();
                setRenamingNode(node.id);
              }}
            >
              <IconPencil size={12} />
            </button>
          </Show>
          <Show when={props.onDeleteNode && !tableMode}>
            <button
              type="button"
              class="inline-rename-btn danger-hover"
              title="Delete page"
              onClick={(e) => {
                e.stopPropagation();
                props.onDeleteNode?.(node);
              }}
            >
              ×
            </button>
          </Show>
        </span>
      </Show>
    );
  }

  // Reusable inline property editor control (used inside Table cells AND List/Cards/Board chips!)
  function renderInlineEditorControl(node: TrackrNode, col: string) {
    const f = fieldByCol(col);
    const relTarget = f ? relationTargetOf(f) : null;
    const latestNode = () => getNodeByIdMap(poolNodes()).get(node.id) ?? node;
    const raw = () => latestNode().props[col];

    if (relTarget) {
      const candidates = relationCandidatesAny(poolNodes(), relTarget, node.id);
      const [relQuery, setRelQuery] = createSignal("");
      const selectedIds = () => parseRelationIds(raw());
      const filtered = () => {
        const q = relQuery().trim().toLowerCase();
        if (!q) return candidates.slice(0, 60);
        return candidates
          .filter(
            (c) =>
              c.title.toLowerCase().includes(q) ||
              c.models.some((m) => m.toLowerCase().includes(q)) ||
              String(c.id) === q,
          )
          .slice(0, 60);
      };
      const toggleId = (id: number) => {
        const cur = selectedIds();
        const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
        props.onQuickPropChange?.(latestNode(), col, formatRelationIds(next));
      };
      return (
        <div
          class="rel-inline-picker"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setEditingCell(null);
              refocusCollection();
            }
          }}
        >
          <div class="rel-inline-search-row">
            <input
              class="input compact"
              style="flex: 1; min-width: 120px"
              placeholder="Link any page…"
              value={relQuery()}
              ref={(el) => queueMicrotask(() => el.focus())}
              onInput={(e) => setRelQuery(e.currentTarget.value)}
            />
            <button
              type="button"
              class="popover-ghost accent"
              onClick={() => {
                setEditingCell(null);
                refocusCollection();
              }}
            >
              Done
            </button>
          </div>
          <div class="rel-inline-list">
            <For each={filtered()}>
              {(cand) => {
                const active = () => selectedIds().includes(cand.id);
                return (
                  <button
                    type="button"
                    class={active() ? "popover-item active" : "popover-item"}
                    onClick={() => toggleId(cand.id)}
                  >
                    <span class="base-view-icon">{viewIcon(pageViewOf(cand))}</span>
                    <span class="popover-item-label">{cand.title || "Untitled"}</span>
                    <Show when={cand.models.length > 0}>
                      <span class="popover-item-meta">{cand.models[0]}</span>
                    </Show>
                    <Show when={active()}>
                      <span class="popover-check">✓</span>
                    </Show>
                  </button>
                );
              }}
            </For>
            <Show when={filtered().length === 0}>
              <div class="muted" style="padding: 6px 8px; font-size: 11.5px">
                No matching pages
              </div>
            </Show>
          </div>
          <Show when={selectedIds().length > 0}>
            <button
              type="button"
              class="popover-ghost"
              style="align-self: flex-start; font-size: 11px; margin-top: 2px"
              onClick={() => props.onQuickPropChange?.(latestNode(), col, "")}
            >
              Clear links
            </button>
          </Show>
        </div>
      );
    }

    if (f && isMultiSelectField(f)) {
      const opts = multiSelectChoicesOf(f);
      const selected = () => parseMultiValue(raw());
      const colMap = colorsForCol(col);
      return (
        <div
          class="multi-inline-picker"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <For each={opts}>
            {(opt) => {
              const active = () => selected().includes(opt);
              const color = () => tagColorForValue(opt, colMap);
              return (
                <button
                  type="button"
                  class={`npill npill-${color()} clickable ${active() ? "multi-on" : "multi-off"}`}
                  onClick={() => {
                    const cur = selected();
                    const next = cur.includes(opt)
                      ? cur.filter((x) => x !== opt)
                      : [...cur, opt];
                    props.onQuickPropChange?.(latestNode(), col, formatMultiValue(next, f.dcf_type));
                  }}
                >
                  <span>{active() ? "✓" : "+"}</span>
                  <SelectPillLabel value={opt} allNodes={poolNodes()} disableNav={true} />
                </button>
              );
            }}
          </For>
          <button
            type="button"
            class="popover-ghost accent"
            onClick={() => setEditingCell(null)}
          >
            Done
          </button>
        </div>
      );
    }

    if (f?.widget === "select" && f.choices.length > 0) {
      return (
        <InlineSelectEditor
          value={String(raw() ?? f.default ?? f.choices[0])}
          options={f.choices.map((choice) => ({ value: choice, label: choice }))}
          onCommit={(val) => commitInlineCell(latestNode(), col, val)}
          onCancel={() => {
            setEditingCell(null);
            refocusCollection();
          }}
          onOpenItem={() => props.onOpenNode(latestNode())}
          onNavigate={
            activeView().type === "table"
              ? (dir) => navigateFromCell(latestNode(), col, dir)
              : undefined
          }
        />
      );
    }

    const initialText = raw() !== undefined && raw() !== null ? String(raw()) : "";
    if (f?.widget === "date") {
      return (
        <InlineDateRangeEditor
          initialValue={initialText}
          onCommit={(val) => commitInlineCell(latestNode(), col, val)}
          onCancel={() => {
            setEditingCell(null);
            refocusCollection();
          }}
          onOpenItem={() => props.onOpenNode(latestNode())}
          onNavigate={
            activeView().type === "table"
              ? (dir) => navigateFromCell(latestNode(), col, dir)
              : undefined
          }
          enterNavigatesDown={activeView().type === "table"}
        />
      );
    }

    if (f && isProgressField(f)) {
      const curPct = () => parseProgressValue(raw()) ?? 0;
      return (
        <div
          class="progress-inline-editor"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            class="progress-range"
            value={curPct()}
            onInput={(e) => {
              const v = Math.max(0, Math.min(100, Math.round(Number(e.currentTarget.value))));
              props.onQuickPropChange?.(latestNode(), col, v);
            }}
          />
          <input
            type="number"
            min="0"
            max="100"
            class="inline-cell-input progress-num-input"
            value={curPct()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitInlineCell(latestNode(), col, e.currentTarget.value);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setEditingCell(null);
                refocusCollection();
              }
            }}
            onBlur={(e) => commitInlineCell(latestNode(), col, e.currentTarget.value)}
          />
          <span class="muted" style="font-size: 11px">%</span>
        </div>
      );
    }

    const inputType =
      f?.widget === "number"
        ? "number"
        : f?.widget === "url"
          ? "url"
          : f?.widget === "email"
            ? "email"
            : "text";

    return (
      <InlineTextEditor
        initialValue={initialText}
        inputType={inputType}
        propName={col}
        allNodes={inputType === "text" ? poolNodes() : undefined}
        onCommit={(val) => commitInlineCell(latestNode(), col, val)}
        onCancel={() => {
          setEditingCell(null);
          refocusCollection();
        }}
        onOpenItem={() => props.onOpenNode(latestNode())}
        onNavigate={
          activeView().type === "table"
            ? (dir) => navigateFromCell(latestNode(), col, dir)
            : undefined
        }
        enterNavigatesDown={activeView().type === "table"}
      />
    );
  }

  function renderComputedValue(res: ComputedResult, compactChip = false, colLabel?: string) {
    if (res.percent !== undefined) {
      const pct = Math.max(0, Math.min(100, res.percent));
      return (
        <span
          class={compactChip ? "rollup-progress compact" : "rollup-progress"}
          title={res.error || `${pct}% complete`}
          onClick={(e) => {
            if (!e.shiftKey) e.stopPropagation();
          }}
        >
          <Show when={compactChip && colLabel}>
            <span class="chip-key">{colLabel}:</span>
          </Show>
          <span class="rollup-bar-track">
            <span class="rollup-bar-fill" style={{ width: `${pct}%` }} />
          </span>
          <span class="rollup-pct">{pct}%</span>
        </span>
      );
    }
    const glyph = res.kind === "formula" ? "ƒ" : "Σ";
    return (
      <span
        class={res.error ? "computed-pill error" : "computed-pill"}
        title={res.error || (res.kind === "formula" ? "Computed formula" : "Computed rollup")}
        onClick={(e) => {
          if (!e.shiftKey) e.stopPropagation();
        }}
      >
        <span class="computed-glyph">{glyph}</span>
        <Show when={compactChip && colLabel}>
          <span class="chip-key">{colLabel}:</span>
        </Show>
        <span>{res.display || "—"}</span>
      </span>
    );
  }

  // Inline-editable property chip for Cards, Board, and List views!
  function renderCompactPropBadge(
    node: TrackrNode,
    col: string,
    hideEmpty = false,
  ): SolidElement {
    if (col === "view") {
      return (
        <span class="compact-prop-badge" title="view">
          {viewIcon(pageViewOf(node))} {viewCellText(node, poolNodes())}
        </span>
      );
    }
    if (col === "collection") {
      const colName = fieldValueOf(
        node,
        "collection",
        poolNodes(),
        props.modelForm,
        props.formsByModel,
        props.collectionNameByNodeId,
      );
      return (
        <span class="compact-prop-badge" title={`Source collection: ${colName}`}>
          ⊞ {colName}
        </span>
      );
    }
    if (col === "page") {
      const parent =
        node.parent_id !== null
          ? getNodeByIdMap(poolNodes()).get(node.parent_id) ?? null
          : null;
      return (
        <span class="compact-prop-badge" title={`Parent page: ${parent?.title ?? "Root"}`}>
          ▣ {parent?.title ?? "Root"}
        </span>
      );
    }
    const raw = node.props[col];
    const f = fieldByCol(col);
    if (f && isComputedField(f)) {
      const res = evaluateComputedField(node, f, poolNodes(), props.formsByModel);
      const disp = res?.display || (res?.percent !== undefined ? `${res.percent}%` : "");
      if (!disp && hideEmpty) return null;
      return (
        <span class="compact-prop-badge" title={`${col}: ${disp || "—"}`}>
          {disp ? (
            <>
              <span class="compact-prop-key">{col}:</span> {disp}
            </>
          ) : (
            `${col}: —`
          )}
        </span>
      );
    }
    if (f?.widget === "checkbox" || typeof raw === "boolean") {
      const checked = parseCheckboxValue(raw);
      return (
        <span
          class={checked ? "compact-prop-badge checked" : "compact-prop-badge muted-val"}
          title={`${col}: ${checked ? "Yes" : "No"}`}
        >
          {checked ? <IconCheckSquare size={12} /> : <IconSquare size={12} />} {col}
        </span>
      );
    }
    const relTarget = f ? relationTargetOf(f) : null;
    if (relTarget) {
      const str = raw !== undefined && raw !== "" ? String(raw) : "";
      const linked = str ? resolveRelationNodes(getNodeByIdMap(poolNodes()), str) : [];
      if (linked.length === 0 && !str && hideEmpty) return null;
      const summary = linked.length > 0 ? linked.map((n) => n.title).join(", ") : str || `${col}: —`;
      return (
        <span class="compact-prop-badge" title={`${col}: ${summary}`}>
          ↗ {summary}
        </span>
      );
    }
    if (f && isMultiSelectField(f)) {
      const vals = parseMultiValue(raw);
      if (vals.length === 0) {
        return hideEmpty ? null : <span class="compact-prop-badge muted-val">{col}: —</span>;
      }
      const cMap = colorsForCol(col);
      return (
        <span class="compact-prop-group">
          <For each={vals}>
            {(v) => (
              <span class={`compact-prop-pill npill-${tagColorForValue(v, cMap)}`}>
                <SelectPillLabel
                  value={v}
                  allNodes={poolNodes()}
                  onOpenWikilink={props.onOpenWikilink}
                />
              </span>
            )}
          </For>
        </span>
      );
    }
    if (f && isRatingField(f)) {
      const max = ratingMaxOf(f);
      const val = parseRatingValue(raw, max);
      if (val <= 0) {
        return hideEmpty ? null : <span class="compact-prop-badge muted-val">{col}: —</span>;
      }
      return (
        <span class="compact-prop-badge rating-badge" title={`${col}: ${val}/${max}`}>
          {"★".repeat(val)}
          <span class="rating-empty-txt">{"☆".repeat(max - val)}</span>
        </span>
      );
    }
    if (f && isProgressField(f)) {
      const pct = parseProgressValue(raw);
      if (pct === null) {
        return hideEmpty ? null : <span class="compact-prop-badge muted-val">{col}: —</span>;
      }
      return (
        <span class="compact-prop-badge progress-badge" title={`${col}: ${pct}%`}>
          <span class="progress-track mini">
            <span class={pct >= 100 ? "progress-fill done" : "progress-fill"} style={{ width: `${pct}%` }} />
          </span>
          <span>{pct}%</span>
        </span>
      );
    }
    if (f && isCurrencyField(f)) {
      const formatted = formatCurrencyValue(raw, currencySymbolOf(f));
      if (!formatted) {
        return hideEmpty ? null : <span class="compact-prop-badge muted-val">{col}: —</span>;
      }
      return (
        <span class="compact-prop-badge currency-cell" title={`${col}: ${formatted}`}>
          <span class="compact-prop-key">{col}:</span> {formatted}
        </span>
      );
    }
    if (f?.widget === "select") {
      const val = raw !== undefined && raw !== "" ? String(raw) : "";
      if (!val) {
        return hideEmpty ? null : <span class="compact-prop-badge muted-val">{col}: —</span>;
      }
      const cMap = colorsForCol(col);
      return (
        <span class={`compact-prop-pill npill-${tagColorForValue(val, cMap)}`} title={`${col}: ${val}`}>
          <SelectPillLabel
            value={val}
            allNodes={poolNodes()}
            onOpenWikilink={props.onOpenWikilink}
          />
        </span>
      );
    }
    const valStr =
      raw !== undefined && raw !== ""
        ? f?.widget === "date"
          ? formatDateRangeDisplay(raw)
          : String(raw)
        : "";
    if (!valStr) {
      return hideEmpty ? null : <span class="compact-prop-badge muted-val">{col}: —</span>;
    }
    if (hasWikilinks(valStr)) {
      return (
        <span class="compact-prop-badge" title={`${col}: ${valStr}`}>
          <span class="compact-prop-key">{col}:</span>{" "}
          <WikilinkText
            text={valStr}
            allNodes={poolNodes()}
            onOpenWikilink={props.onOpenWikilink}
          />
        </span>
      );
    }
    return (
      <span class="compact-prop-badge" title={`${col}: ${valStr}`}>
        <span class="compact-prop-key">{col}:</span> {valStr}
      </span>
    );
  }

  function renderEditablePropChip(node: TrackrNode, col: string, showEmpty = false) {
    if (col === "view") {
      return (
        <span class="editable-prop-chip readonly" title="view">
          {viewIcon(pageViewOf(node))} {viewCellText(node, poolNodes())}
        </span>
      );
    }
    if (col === "collection") {
      const colName = fieldValueOf(
        node,
        "collection",
        poolNodes(),
        props.modelForm,
        props.formsByModel,
        props.collectionNameByNodeId,
      );
      return (
        <span class="editable-prop-chip readonly" title={`Source collection: ${colName}`}>
          <span class="container-glyph" style="margin-right: 2px">⊞</span>
          <span>{colName}</span>
        </span>
      );
    }
    if (col === "page") {
      const parent = node.parent_id !== null
        ? getNodeByIdMap(poolNodes()).get(node.parent_id) ?? null
        : null;
      return (
        <button
          type="button"
          class="editable-prop-chip"
          title="Open parent page"
          onClick={(e) => {
            e.stopPropagation();
            if (parent) props.onOpenNode(parent);
          }}
        >
          <span class="container-glyph" style="margin-right: 2px">▣</span>
          <span>{parent?.title ?? "Root"}</span>
        </button>
      );
    }

    const raw = node.props[col];
    const f = fieldByCol(col);
    if (f && isComputedField(f)) {
      const res = evaluateComputedField(node, f, poolNodes(), props.formsByModel);
      if (!res || (!showEmpty && !res.display && res.percent === undefined)) return null;
      return renderComputedValue(res, true, col);
    }
    const relTarget = f ? relationTargetOf(f) : null;
    const isEditing = () => isCellEditing(`${node.id}:${col}`);
    const canEdit = Boolean(props.onQuickPropChange);

    if (!showEmpty && (raw === undefined || raw === "") && f?.widget !== "checkbox") {
      return null;
    }

    // Inline rating stars chip (1-click edit!)
    if (f && isRatingField(f)) {
      const max = ratingMaxOf(f);
      const latest = () => poolNodesById().get(node.id) ?? node;
      const val = () => parseRatingValue(latest().props[col], max);
      const stars = Array.from({ length: max }, (_, i) => i + 1);
      return (
        <span
          class="editable-prop-chip rating-chip"
          onClick={(e) => e.stopPropagation()}
          title={`${col}: ${val()}/${max}`}
        >
          <span class="chip-key">{col}:</span>
          <span class="rating-stars">
            <For each={stars}>
              {(n) => (
                <button
                  type="button"
                  class={n <= val() ? "rating-star on" : "rating-star"}
                  disabled={!canEdit}
                  title={`Set ${col} to ${n}/${max}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onQuickPropChange?.(latest(), col, val() === n ? 0 : n);
                  }}
                >
                  {n <= val() ? "★" : "☆"}
                </button>
              )}
            </For>
          </span>
        </span>
      );
    }

    // Inline progress bar chip
    if (f && isProgressField(f)) {
      const latest = () => poolNodesById().get(node.id) ?? node;
      const pct = () => parseProgressValue(latest().props[col]);
      return (
        <Show
          when={!isEditing()}
          fallback={
            <span class="inline-chip-editor" onClick={(e) => e.stopPropagation()}>
              {renderInlineEditorControl(node, col)}
            </span>
          }
        >
          <button
            type="button"
            class={pct() === null ? "editable-prop-chip muted-chip" : "editable-prop-chip progress-chip"}
            title={pct() !== null ? `${col}: ${pct()}% — click to edit` : `Click to set ${col}`}
            onClick={(e) => {
              e.stopPropagation();
              if (!canEdit) return;
              openCellEditor(node, col, e.currentTarget);
            }}
          >
            <span class="chip-key">{col}:</span>
            <span class="progress-track mini">
              <span
                class={(pct() ?? 0) >= 100 ? "progress-fill done" : "progress-fill"}
                style={{ width: `${pct() ?? 0}%` }}
              />
            </span>
            <span class="chip-val">{pct() !== null ? `${pct()}%` : "—"}</span>
          </button>
        </Show>
      );
    }

    // Inline currency chip
    if (f && isCurrencyField(f)) {
      const formatted = formatCurrencyValue(raw, currencySymbolOf(f));
      return (
        <Show
          when={!isEditing()}
          fallback={
            <span class="inline-chip-editor" onClick={(e) => e.stopPropagation()}>
              {renderInlineEditorControl(node, col)}
            </span>
          }
        >
          <button
            type="button"
            class={!formatted ? "editable-prop-chip muted-chip" : "editable-prop-chip currency-cell"}
            title={formatted ? `${col}: ${formatted} — click to edit` : `Click to edit ${col}`}
            onClick={(e) => {
              e.stopPropagation();
              if (!canEdit) return;
              openCellEditor(node, col, e.currentTarget);
            }}
          >
            <span class="chip-key">{col}:</span>
            <span class="chip-val">{formatted || "—"}</span>
          </button>
        </Show>
      );
    }

    // Inline checkbox chip
    if (f?.widget === "checkbox" || typeof raw === "boolean") {
      return (
        <label
          class="editable-prop-chip"
          onClick={(e) => e.stopPropagation()}
          title={`Toggle ${col}`}
        >
          <input
            type="checkbox"
            checked={parseCheckboxValue(raw)}
            disabled={!canEdit}
            onChange={(e) => props.onQuickPropChange?.(node, col, e.currentTarget.checked)}
          />
          <span>{col}</span>
        </label>
      );
    }

    const renderDisplayChip = () => {
      if (relTarget) {
        const linked = resolveRelationNodes(poolNodesById(), raw);
        return (
          <span class="relation-chip-group" onClick={(e) => e.stopPropagation()}>
            <Show
              when={linked.length > 0}
              fallback={
                <Show when={showEmpty && canEdit}>
                  <button
                    type="button"
                    class="editable-prop-chip muted-chip"
                    onClick={() => setEditingCell({ nodeId: node.id, col })}
                  >
                    ⇄ {col}
                  </button>
                </Show>
              }
            >
              <For each={linked}>
                {(target) => (
                  <button
                    type="button"
                    class="relation-pill"
                    data-preview-node-id={target.id}
                    title={`Open "${target.title}"`}
                    onClick={() => props.onOpenNode(target)}
                  >
                    <span>⇄</span>
                    <span>{target.title}</span>
                  </button>
                )}
              </For>
            </Show>
            <Show when={linked.length > 0 && canEdit}>
              <button
                type="button"
                class="chip-edit-dot"
                title={`Edit ${col} links`}
                onClick={() => setEditingCell({ nodeId: node.id, col })}
              >
                <IconPencil size={11} />
              </button>
            </Show>
          </span>
        );
      }

      if (f && isMultiSelectField(f)) {
        const vals = parseMultiValue(raw);
        const colMap = colorsForCol(col);
        return (
          <div
            class="multi-pills-wrap"
            onClick={(e) => {
              e.stopPropagation();
              if (!canEdit) return;
              openCellEditor(node, col, e.currentTarget);
            }}
            title={canEdit ? `Click to pick, add, or recolor ${col}` : undefined}
          >
            <Show
              when={vals.length > 0}
              fallback={
                <Show when={showEmpty && canEdit}>
                  <span class="editable-prop-chip muted-chip">+ {col}</span>
                </Show>
              }
            >
              <For each={vals}>
                {(v) => {
                  const color = tagColorForValue(v, colMap);
                  return (
                    <span class={`npill npill-${color} clickable`}>
                      <span class={`status-mini-dot ndot-${color}`} />
                      <SelectPillLabel
                        value={v}
                        allNodes={poolNodes()}
                        onOpenWikilink={props.onOpenWikilink}
                      />
                    </span>
                  );
                }}
              </For>
            </Show>
          </div>
        );
      }

      const hasVal = raw !== undefined && String(raw) !== "";
      if (hasVal && isStatusLikeCol(col, f)) {
        const valText = String(raw);
        const color = tagColorForValue(valText, colorsForCol(col));
        return (
          <span
            role="button"
            tabindex={0}
            class={`npill npill-${color} clickable`}
            title={canEdit ? `Click to pick, add, or recolor ${col}` : undefined}
            onClick={(e) => {
              e.stopPropagation();
              if (!canEdit) return;
              openCellEditor(node, col, e.currentTarget);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                if (!canEdit) return;
                openCellEditor(node, col, e.currentTarget);
              }
            }}
          >
            <span class={`status-mini-dot ndot-${color}`} />
            <SelectPillLabel
              value={valText}
              allNodes={poolNodes()}
              onOpenWikilink={props.onOpenWikilink}
            />
          </span>
        );
      }

      const rawStr = hasVal
        ? f?.widget === "date"
          ? formatDateRangeDisplay(raw)
          : String(raw)
        : "";
      const hasLinks = hasVal && hasWikilinks(rawStr);
      if (hasLinks) {
        return (
          <span
            class={canEdit ? "editable-prop-chip" : "pill"}
            title={canEdit ? `Click link to open · Click chip to edit ${col}` : undefined}
            onClick={(e) => {
              e.stopPropagation();
              if (!canEdit) return;
              openCellEditor(node, col, e.currentTarget);
            }}
          >
            <span class="chip-key">{col}:</span>
            <WikilinkText
              text={rawStr}
              allNodes={poolNodes()}
              onOpenWikilink={props.onOpenWikilink}
            />
          </span>
        );
      }

      const parsedUrl = hasVal && f?.widget !== "date" ? parseHttpUrl(rawStr) : null;
      if (parsedUrl) {
        return (
          <span
            class={canEdit ? "editable-prop-chip url-prop-chip" : "pill url-prop-chip"}
            title={`${col}: ${parsedUrl.href}${canEdit ? " — click to edit, ↗ to open" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              if (!canEdit) return;
              openCellEditor(node, col, e.currentTarget);
            }}
          >
            <span class="chip-key">{col}:</span>
            <span class="chip-val">{parsedUrl.label}</span>
            <a
              class="chip-url-open"
              href={parsedUrl.href}
              target="_blank"
              rel="noreferrer"
              title={`Open ${parsedUrl.href}`}
              onClick={(e) => e.stopPropagation()}
            >
              ↗
            </a>
          </span>
        );
      }

      return (
        <button
          type="button"
          class={
            !hasVal
              ? "editable-prop-chip muted-chip"
              : canEdit
                ? "editable-prop-chip"
                : "pill"
          }
          title={
            hasVal
              ? `${col}: ${rawStr}${canEdit ? " — click to edit" : ""}`
              : canEdit
                ? `Click to edit ${col}`
                : undefined
          }
          onClick={(e) => {
            e.stopPropagation();
            if (!canEdit) return;
            openCellEditor(node, col, e.currentTarget);
          }}
        >
          <span class="chip-key">{col}:</span>
          <span class="chip-val">{hasVal ? rawStr : "—"}</span>
        </button>
      );
    };

    return (
      <Show
        when={!isEditing()}
        fallback={
          <span class="inline-chip-editor" onClick={(e) => e.stopPropagation()}>
            {renderInlineEditorControl(node, col)}
          </span>
        }
      >
        {renderDisplayChip()}
      </Show>
    );
  }

  function renderTableCell(node: TrackrNode, col: string, colIdx: number) {
    const isCellFocused = () => isCellFocusedKey(`${node.id}:${colIdx}`);
    if (col === "view") {
      return (
        <td
          data-col-idx={colIdx}
          class={isCellFocused() ? "inline-cell cell-focused" : "inline-cell"}
          onClick={(e) => {
            if (e.shiftKey) return;
            e.stopPropagation();
            setFocusedNodeId(node.id);
            setFocusedColIdx(colIdx);
          }}
        >
          <span class="view-cell">
            <span class="container-glyph" style="margin-right: 4px">{viewIcon(pageViewOf(node))}</span>
            <span>{viewCellText(node, poolNodes())}</span>
          </span>
        </td>
      );
    }
    if (col === "collection") {
      const colName = fieldValueOf(
        node,
        "collection",
        poolNodes(),
        deps.effectiveModelForm(),
        props.formsByModel,
        props.collectionNameByNodeId,
      );
      return (
        <td
          data-col-idx={colIdx}
          class={isCellFocused() ? "inline-cell cell-focused" : "inline-cell"}
          onClick={(e) => {
            if (e.shiftKey) return;
            e.stopPropagation();
            setFocusedNodeId(node.id);
            setFocusedColIdx(colIdx);
          }}
        >
          <span class="editable-prop-chip readonly" title={`Source collection: ${colName}`}>
            <span class="container-glyph" style="margin-right: 2px">⊞</span>
            <span>{colName}</span>
          </span>
        </td>
      );
    }
    if (col === "page") {
      const parent = node.parent_id !== null
        ? poolNodesById().get(node.parent_id) ?? null
        : null;
      return (
        <td
          data-col-idx={colIdx}
          class={isCellFocused() ? "inline-cell cell-focused" : "inline-cell"}
          onClick={(e) => {
            if (e.shiftKey) return;
            e.stopPropagation();
            setFocusedNodeId(node.id);
            setFocusedColIdx(colIdx);
          }}
        >
          <button
            type="button"
            class="editable-prop-chip"
            onClick={(e) => {
              if (e.shiftKey) return;
              if (parent) props.onOpenNode(parent);
            }}
          >
            <span class="container-glyph" style="margin-right: 2px">▣</span>
            <span>{parent?.title ?? "Root"}</span>
          </button>
        </td>
      );
    }

    const form = effectiveModelForm();
    const meta = form ? getCompiledFormMeta(form).get(col) : undefined;
    const f = meta ? meta.field : fieldByCol(col);
    if (meta ? meta.isComputed : Boolean(f && isComputedField(f))) {
      const res = evaluateComputedField(node, f!, poolNodes(), props.formsByModel, meta);
      const fExpr = meta ? meta.formulaExpr : formulaExprOf(f!);
      const rSpec = meta ? meta.parsedRollupSpec : parseExtendedRollupSpec(f!);
      return (
        <td
          data-col-idx={colIdx}
          class={
            isCellFocused()
              ? "inline-cell computed-cell cell-focused"
              : "inline-cell computed-cell"
          }
          title={
            fExpr
              ? `Formula: ${fExpr}`
              : rSpec
                ? `Rollup: ${rSpec.agg}(${rSpec.relation}${rSpec.prop ? `.${rSpec.prop}` : ""})`
                : undefined
          }
          onClick={(e) => {
            if (e.shiftKey) return;
            e.stopPropagation();
            setFocusedNodeId(node.id);
            setFocusedColIdx(colIdx);
          }}
        >
          <Show when={res} fallback={<span class="table-empty-cell" />}>
            {(r) => renderComputedValue(r(), false)}
          </Show>
        </td>
      );
    }
    const relTarget = meta ? meta.relationTarget : f ? relationTargetOf(f) : null;
    const raw = node.props[col];
    const isEditing = () => isCellEditing(`${node.id}:${col}`);
    const canEdit = Boolean(props.onQuickPropChange);

    if (meta ? meta.isRating : Boolean(f && isRatingField(f))) {
      const max = ratingMaxOf(f!);
      const latest = () => poolNodesById().get(node.id) ?? node;
      const val = () => parseRatingValue(latest().props[col], max);
      const stars = Array.from({ length: max }, (_, i) => i + 1);
      return (
        <td
          data-col-idx={colIdx}
          class={isCellFocused() ? "inline-cell rating-cell cell-focused" : "inline-cell rating-cell"}
          onClick={(e) => {
            if (e.shiftKey) return;
            e.stopPropagation();
            setFocusedNodeId(node.id);
            setFocusedColIdx(colIdx);
          }}
        >
          <span class="rating-stars">
            <For each={stars}>
              {(n) => (
                <button
                  type="button"
                  class={n <= val() ? "rating-star on" : "rating-star"}
                  disabled={!canEdit}
                  title={`Set ${col} to ${n}/${max}`}
                  onClick={(e) => {
                    if (e.shiftKey) return;
                    e.stopPropagation();
                    props.onQuickPropChange?.(latest(), col, val() === n ? 0 : n);
                  }}
                >
                  {n <= val() ? "★" : "☆"}
                </button>
              )}
            </For>
          </span>
        </td>
      );
    }

    if (f?.widget === "checkbox" || typeof raw === "boolean") {
      return (
        <td
          data-col-idx={colIdx}
          class={isCellFocused() ? "inline-cell cell-focused" : "inline-cell"}
          onClick={(e) => {
            if (e.shiftKey) return;
            e.stopPropagation();
            setFocusedNodeId(node.id);
            setFocusedColIdx(colIdx);
          }}
        >
          <input
            type="checkbox"
            checked={parseCheckboxValue(raw)}
            disabled={!canEdit}
            onClick={(e) => {
              if (e.shiftKey) e.preventDefault();
            }}
            onChange={(e) => props.onQuickPropChange?.(node, col, e.currentTarget.checked)}
          />
        </td>
      );
    }

    const renderDisplayContent = () => {
      if (relTarget) {
        const linked = resolveRelationNodes(poolNodesById(), raw);
        return (
          <Show when={linked.length > 0} fallback={<span class="table-empty-cell" />}>
            <span class="relation-chip-group">
              <For each={linked}>
                {(target) => (
                  <button
                    type="button"
                    class="relation-pill"
                    data-preview-node-id={target.id}
                    title={`Open "${target.title}"`}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onOpenNode(target);
                    }}
                  >
                    <span>⇄</span>
                    <span>{target.title}</span>
                  </button>
                )}
              </For>
            </span>
          </Show>
        );
      }

      if (meta ? meta.isProgress : Boolean(f && isProgressField(f))) {
        const pct = parseProgressValue(raw);
        return (
          <Show when={pct !== null} fallback={<span class="table-empty-cell" />}>
            <div class="progress-cell" title={`${pct}%`}>
              <span class="progress-track">
                <span
                  class={(pct ?? 0) >= 100 ? "progress-fill done" : "progress-fill"}
                  style={{ width: `${pct ?? 0}%` }}
                />
              </span>
              <span class="progress-pct">{pct}%</span>
            </div>
          </Show>
        );
      }

      if (meta ? meta.isCurrency : Boolean(f && isCurrencyField(f))) {
        const formatted = formatCurrencyValue(raw, currencySymbolOf(f!));
        return (
          <Show when={formatted} fallback={<span class="table-empty-cell" />}>
            <span class="currency-cell">{formatted}</span>
          </Show>
        );
      }

      if (meta ? meta.isMultiSelect : Boolean(f && isMultiSelectField(f))) {
        const vals = parseMultiValue(raw);
        const colMap = colorsForCol(col);
        return (
          <Show when={vals.length > 0} fallback={<span class="table-empty-cell" />}>
            <div class="multi-pills-wrap">
              <For each={vals}>
                {(v) => {
                  const color = tagColorForValue(v, colMap);
                  return (
                    <span class={`npill npill-${color}`}>
                      <span class={`status-mini-dot ndot-${color}`} />
                      <SelectPillLabel
                        value={v}
                        allNodes={poolNodes()}
                        onOpenWikilink={props.onOpenWikilink}
                      />
                    </span>
                  );
                }}
              </For>
            </div>
          </Show>
        );
      }

      return (
        <Show when={raw !== undefined && String(raw) !== ""} fallback={<span class="table-empty-cell" />}>
          <Show
            when={isStatusLikeCol(col, f)}
            fallback={
              <Show
                when={hasWikilinks(String(raw))}
                fallback={(() => {
                  const parsedUrl = f?.widget === "date" ? null : parseHttpUrl(String(raw));
                  if (parsedUrl) {
                    return (
                      <span class="table-url-cell">
                        <span class="table-url-label" title={parsedUrl.href}>
                          {parsedUrl.label}
                        </span>
                        <a
                          class="chip-url-open"
                          href={parsedUrl.href}
                          target="_blank"
                          rel="noreferrer"
                          title={`Open ${parsedUrl.href}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          ↗
                        </a>
                      </span>
                    );
                  }
                  return (
                    <span>
                      {f?.widget === "date" ? formatDateRangeDisplay(raw) : String(raw)}
                    </span>
                  );
                })()}
              >
                <WikilinkText
                  text={String(raw)}
                  allNodes={poolNodes()}
                  onOpenWikilink={props.onOpenWikilink}
                />
              </Show>
            }
          >
            {(() => {
              const valText = String(raw);
              const color = tagColorForValue(valText, colorsForCol(col));
              return (
                <span class={`npill npill-${color}`}>
                  <span class={`status-mini-dot ndot-${color}`} />
                  <SelectPillLabel
                    value={valText}
                    allNodes={poolNodes()}
                    onOpenWikilink={props.onOpenWikilink}
                  />
                </span>
              );
            })()}
          </Show>
        </Show>
      );
    };

    const cellTitle = () => {
      if (!canEdit || isEditing()) return undefined;
      if (relTarget) return "Click to change relation";
      if (f && isMultiSelectField(f)) return `Click to toggle ${col}`;
      return "Click to edit inline";
    };

    return (
      <td
        data-col-idx={colIdx}
        data-col-name={col}
        data-row-id={node.id}
        class={[
          "inline-cell",
          isEditing() ? "editing" : canEdit ? "editable" : "",
          isCellFocused() ? "cell-focused" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        title={cellTitle()}
        onClick={(e) => {
          if (e.shiftKey) return;
          setFocusedNodeId(node.id);
          setFocusedColIdx(colIdx);
          if (!canEdit) return;
          e.stopPropagation();
          if (isEditing()) return;
          openCellEditor(node, col, e.currentTarget);
        }}
      >
        <Show when={!isEditing()} fallback={renderInlineEditorControl(node, col)}>
          {renderDisplayContent()}
        </Show>
        <Show when={isCellFocused() && canEdit && !isEditing()}>
          <span
            class="table-cell-fill-handle"
            data-fill-node-id={node.id}
            data-fill-col={col}
            data-fill-col-idx={colIdx}
            title="Drag down to fill column cells"
          />
        </Show>
      </td>
    );
  }

  return {
    renderEditableTitle,
    renderInlineEditorControl,
    renderComputedValue,
    renderCompactPropBadge,
    renderEditablePropChip,
    renderTableCell,
  };
}

export type CellRenderers = ReturnType<typeof createCellRenderers>;
