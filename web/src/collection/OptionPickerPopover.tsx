import { For, Show, createMemo, createSignal } from "solid-js";
import {
  ALL_TAG_COLORS,
  displayWikilinkLabel,
  formatMultiValue,
  formatWikilinkOption,
  getNodeTitleSet,
  getUnresolvedWikilinkTargets,
  isMultiSelectField,
  isTemplateNode,
  isTrashedNode,
  tagColorForValue,
  parseMultiValue,
  parseWikilinkValue,
  type FormField,
  type TagColor,
  type TrackrNode,
} from "../api";
import { isNarrowViewport } from "../app/mobile";
import { pageIcon } from "../pageView";
import { SelectPillLabel } from "../WikilinkText";
import { createPointerHoverGuard } from "../pointerHoverGuard";

interface SelectOptionState {
  type: "select" | "multiselect";
  choices: string[];
  colors: Record<string, TagColor>;
  sourceCollectionId?: number | null;
  sourceTitle?: string;
}

interface SelectOptionMutation {
  choices: string[];
  colors: Record<string, TagColor>;
  choiceRenames?: Record<string, string>;
}

export interface OptionPickerPopoverProps {
  left: number;
  top: number;
  col: string;
  targetNode: TrackrNode | null;
  field: FormField | undefined;
  allNodes?: TrackrNode[];
  canMutateOpts: boolean;
  optInfo: SelectOptionState;
  onClose: () => void;
  onOpenWikilink?: (targetTitle: string, inNewTab?: boolean) => void;
  onQuickCreateInSourceCollection?: (sourceBlockId: number, title: string) => Promise<void>;
  onQuickPropChange?: (node: TrackrNode, col: string, value: string) => void;
  onMutateSelectOptions: (
    col: string,
    updater: (cur: SelectOptionState) => SelectOptionMutation,
  ) => void;
}

export function OptionPickerPopover(props: OptionPickerPopoverProps) {
  const [optionSearch, setOptionSearch] = createSignal("");
  const [editingOptName, setEditingOptName] = createSignal<string | null>(null);
  const [editingOptDraft, setEditingOptDraft] = createSignal("");
  const [optActiveIdx, setOptActiveIdx] = createSignal(0);
  const hoverGuard = createPointerHoverGuard();

  const isMulti = () => Boolean(props.field && isMultiSelectField(props.field));

  const selectedVals = (): string[] => {
    const n = props.targetNode;
    if (!n) return [];
    const raw = n.props[props.col];
    if (isMulti()) return parseMultiValue(raw);
    return raw !== undefined && String(raw).trim() !== "" ? [String(raw).trim()] : [];
  };

  const query = () => optionSearch().trim();
  const wantsLinkQuery = () => query().startsWith("[[");
  const cleanSearchName = () =>
    query()
      .replace(/^\[\[/, "")
      .replace(/\]\]$/, "")
      .replace(/,/g, "")
      .trim();

  const existingTitleSet = () => getNodeTitleSet(props.allNodes);

  const filteredOpts = () => {
    const q = cleanSearchName().toLowerCase();
    if (!q) return props.optInfo.choices;
    return props.optInfo.choices.filter(
      (c) =>
        c.toLowerCase().includes(q) ||
        displayWikilinkLabel(c).toLowerCase().includes(q),
    );
  };

  const canCreatePlain = () => {
    if (wantsLinkQuery()) return false;
    const clean = cleanSearchName();
    if (!clean || !props.canMutateOpts) return false;
    const low = clean.toLowerCase();
    return !props.optInfo.choices.some(
      (c) => c.toLowerCase() === low || displayWikilinkLabel(c).toLowerCase() === low,
    );
  };

  const canCreateLinked = () => {
    const clean = cleanSearchName();
    if (!clean || !props.canMutateOpts) return false;
    const formatted = formatWikilinkOption(clean);
    if (!formatted) return false;
    const lowFmt = formatted.toLowerCase();
    return !props.optInfo.choices.some((c) => c.toLowerCase() === lowFmt);
  };

  const canCreateQuery = () => canCreatePlain() || canCreateLinked();

  const linkSuggestions = createMemo(() => {
    if (!props.canMutateOpts || !props.allNodes) return [];
    const showAll = wantsLinkQuery();
    const q = cleanSearchName().toLowerCase();
    if (!showAll && !q) return [];

    const existingChoiceKeys = new Set<string>();
    for (const c of props.optInfo.choices) {
      existingChoiceKeys.add(c.toLowerCase());
      existingChoiceKeys.add(displayWikilinkLabel(c).toLowerCase());
    }

    const out: Array<{ title: string; icon: string; meta: string; unresolved?: boolean; rank: number }> = [];
    const seen = new Set<string>();

    for (const u of getUnresolvedWikilinkTargets(props.allNodes)) {
      const low = u.title.toLowerCase();
      if (existingChoiceKeys.has(low) || seen.has(low)) continue;
      if (q && !low.includes(q)) continue;
      seen.add(low);
      const inCol = u.propCols.has(props.col);
      out.push({
        title: u.title,
        icon: "◌",
        meta: inCol ? `${props.col} · ${u.count}` : `Uncreated · ${u.count}`,
        unresolved: true,
        rank: (q && low.startsWith(q) ? 0 : 10) + (inCol ? 0 : 2),
      });
    }

    for (const n of props.allNodes) {
      if (isTemplateNode(n) || isTrashedNode(n)) continue;
      const title = (n.title || "").trim();
      if (!title) continue;
      const low = title.toLowerCase();
      if (existingChoiceKeys.has(low) || seen.has(low)) continue;
      if (q && !low.includes(q)) continue;
      seen.add(low);
      out.push({
        title,
        icon: pageIcon(n),
        meta: n.models[0] ?? "Page",
        rank: (q && low.startsWith(q) ? 0 : 10) + 1,
      });
    }

    out.sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
    return out.slice(0, 6);
  });

  const safeOptIdx = () => {
    const len = filteredOpts().length;
    if (len === 0) return 0;
    return Math.max(0, Math.min(optActiveIdx(), len - 1));
  };

  const assignVal = (val: string) => {
    const n = props.targetNode;
    if (!n || !props.onQuickPropChange) return;
    if (isMulti()) {
      const cur = selectedVals();
      const next = cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val];
      props.onQuickPropChange(
        n,
        props.col,
        formatMultiValue(next, props.field?.dcf_type ?? "list<string>"),
      );
    } else {
      props.onQuickPropChange(n, props.col, val);
      props.onClose();
    }
  };

  const createAndSelect = (rawLabel: string) => {
    const clean = rawLabel.trim().replace(/,/g, "");
    if (!clean) return;
    props.onMutateSelectOptions(props.col, (cur) => {
      if (cur.choices.some((c) => c.toLowerCase() === clean.toLowerCase())) return cur;
      return {
        choices: [...cur.choices, clean],
        colors: { ...cur.colors, [clean]: tagColorForValue(clean) },
      };
    });
    setOptionSearch("");
    const n = props.targetNode;
    if (n && props.onQuickPropChange) {
      if (isMulti()) {
        const next = [...selectedVals().filter((x) => x !== clean), clean];
        props.onQuickPropChange(
          n,
          props.col,
          formatMultiValue(next, props.field?.dcf_type ?? "list<string>"),
        );
      } else {
        props.onQuickPropChange(n, props.col, clean);
        props.onClose();
      }
    }
  };

  return (
    <div
      class="base-popover opt-cell-popover"
      style={{
        position: "fixed",
        left: `${props.left}px`,
        top: `${props.top}px`,
        width: "268px",
        "max-height": "360px",
        "overflow-y": "auto",
        "z-index": "96",
      }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Selected pills bar + search/create box */}
      <div class="opt-picker-top">
        <Show when={selectedVals().length > 0}>
          <div class="opt-selected-bar">
            <For each={selectedVals()}>
              {(sv) => {
                const color = () => tagColorForValue(sv, props.optInfo.colors);
                return (
                  <span class={`npill npill-${color()} opt-sel-pill`}>
                    <span class={`status-mini-dot ndot-${color()}`} />
                    <SelectPillLabel
                      value={sv}
                      allNodes={props.allNodes}
                      onOpenWikilink={(target, inNewTab) => {
                        props.onOpenWikilink?.(target, inNewTab);
                        props.onClose();
                      }}
                    />
                    <button
                      type="button"
                      class="opt-sel-x"
                      title={`Remove "${sv}"`}
                      onClick={() => {
                        const n = props.targetNode;
                        if (!n || !props.onQuickPropChange) return;
                        if (isMulti()) {
                          const next = selectedVals().filter((x) => x !== sv);
                          props.onQuickPropChange(
                            n,
                            props.col,
                            formatMultiValue(next, props.field?.dcf_type ?? "list<string>"),
                          );
                        } else {
                          props.onQuickPropChange(n, props.col, "");
                        }
                      }}
                    >
                      ×
                    </button>
                  </span>
                );
              }}
            </For>
          </div>
        </Show>

        <input
          class="input compact"
          enterkeyhint="done"
          ref={(el) => {
            // Avoid forcing the iOS virtual keyboard open on phones when the user just wants to tap an option.
            if (isNarrowViewport()) return;
            queueMicrotask(() => el.focus());
            requestAnimationFrame(() => el.focus());
          }}
          value={optionSearch()}
          onInput={(e) => {
            hoverGuard.lock();
            setOptionSearch(e.currentTarget.value);
            setOptActiveIdx(0);
          }}
          onKeyDown={(e) => {
            const opts = filteredOpts();
            if (e.key === "ArrowDown") {
              e.preventDefault();
              e.stopPropagation();
              hoverGuard.lock();
              if (opts.length > 0) setOptActiveIdx((safeOptIdx() + 1) % opts.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              e.stopPropagation();
              hoverGuard.lock();
              if (opts.length > 0) {
                setOptActiveIdx((safeOptIdx() - 1 + opts.length) % opts.length);
              }
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              props.onClose();
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              if (opts.length > 0 && !wantsLinkQuery()) {
                assignVal(opts[safeOptIdx()] ?? opts[0]);
              } else if (wantsLinkQuery()) {
                const firstSug = linkSuggestions()[0];
                if (firstSug && firstSug.title.toLowerCase() === cleanSearchName().toLowerCase()) {
                  createAndSelect(formatWikilinkOption(firstSug.title));
                } else if (canCreateLinked()) {
                  createAndSelect(formatWikilinkOption(cleanSearchName()));
                } else if (opts.length > 0) {
                  assignVal(opts[safeOptIdx()] ?? opts[0]);
                }
              } else if (canCreatePlain()) {
                createAndSelect(cleanSearchName());
              } else if (canCreateLinked()) {
                createAndSelect(formatWikilinkOption(cleanSearchName()));
              }
            }
          }}
          placeholder={
            props.canMutateOpts ? "Search, create, or type [[ to link..." : "Filter options..."
          }
        />
      </div>

      <div class="opt-picker-hint">
        <span>
          <Show
            when={props.optInfo.sourceCollectionId && props.optInfo.sourceTitle}
            fallback={`Select an option${props.canMutateOpts ? " or create one" : ""}`}
          >
            From ⊞ {props.optInfo.sourceTitle}
          </Show>
        </span>
        <Show when={isMulti() || isNarrowViewport()}>
          <button
            type="button"
            class="popover-ghost accent"
            onClick={() => props.onClose()}
          >
            Done
          </button>
        </Show>
      </div>

      <div class="opt-picker-list">
        <For each={filteredOpts()}>
          {(opt, optIdx) => {
            const isSelected = () => selectedVals().includes(opt);
            const color = () => tagColorForValue(opt, props.optInfo.colors);
            const isEditingThis = () => editingOptName() === opt;
            return (
              <div class="opt-picker-item">
                <div
                  class={[
                    "opt-picker-row",
                    isSelected() ? "selected" : "",
                    safeOptIdx() === optIdx() ? "active" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onMouseMove={(e) => hoverGuard.onMove(e, () => setOptActiveIdx(optIdx()))}
                >
                  <button
                    type="button"
                    class="opt-picker-select-btn"
                    onClick={() => assignVal(opt)}
                  >
                    <span class={`npill npill-${color()}`}>
                      <span class={`status-mini-dot ndot-${color()}`} />
                      <SelectPillLabel value={opt} allNodes={props.allNodes} disableNav={true} />
                    </span>
                    <Show when={isSelected()}>
                      <span class="popover-check">✓</span>
                    </Show>
                  </button>
                  {(() => {
                    const wl = parseWikilinkValue(opt);
                    const matchedPlain = !wl && existingTitleSet().has(opt.trim().toLowerCase());
                    const jumpTarget = wl ? wl.target : matchedPlain ? opt.trim() : null;
                    const pageExists = wl ? existingTitleSet().has(wl.target.toLowerCase()) : matchedPlain;
                    return (
                      <Show when={jumpTarget && props.onOpenWikilink}>
                        <button
                          type="button"
                          class="icon-btn opt-jump-btn"
                          title={
                            pageExists
                              ? `Open "${jumpTarget}" (⌘-click for new tab)`
                              : `Create & open "${jumpTarget}"`
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onOpenWikilink?.(jumpTarget!, e.metaKey || e.ctrlKey);
                            props.onClose();
                          }}
                        >
                          {pageExists ? "↗" : "+"}
                        </button>
                      </Show>
                    );
                  })()}
                  <Show when={props.canMutateOpts}>
                    <button
                      type="button"
                      class={isEditingThis() ? "icon-btn active-icon" : "icon-btn"}
                      title={`Edit color, rename, or delete "${opt}"`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isEditingThis()) {
                          setEditingOptName(null);
                        } else {
                          setEditingOptName(opt);
                          setEditingOptDraft(opt);
                        }
                      }}
                    >
                      ⋯
                    </button>
                  </Show>
                </div>

                <Show when={isEditingThis() && props.canMutateOpts}>
                  <div class="opt-inline-edit-drawer">
                    <form
                      class="row"
                      style="gap: 4px"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const nextLabel = editingOptDraft().trim().replace(/,/g, "");
                        if (!nextLabel || nextLabel === opt) {
                          setEditingOptName(null);
                          return;
                        }
                        props.onMutateSelectOptions(props.col, (cur) => {
                          const seen = new Set<string>();
                          const nextChoices: string[] = [];
                          for (const c of cur.choices) {
                            const label = c === opt ? nextLabel : c;
                            if (!seen.has(label)) {
                              seen.add(label);
                              nextChoices.push(label);
                            }
                          }
                          const nextColors = { ...cur.colors };
                          const oldCol = nextColors[opt] ?? tagColorForValue(opt);
                          delete nextColors[opt];
                          if (!(nextLabel in nextColors)) {
                            nextColors[nextLabel] = oldCol;
                          }
                          return {
                            choices: nextChoices,
                            colors: nextColors,
                            choiceRenames: { [opt]: nextLabel },
                          };
                        });
                        setEditingOptName(null);
                      }}
                    >
                      <input
                        class="input compact"
                        style="flex: 1; min-width: 0"
                        value={editingOptDraft()}
                        onInput={(e) => setEditingOptDraft(e.currentTarget.value)}
                        placeholder="Rename option..."
                      />
                      <button type="submit" class="btn compact primary">
                        Save
                      </button>
                    </form>

                    <div class="opt-swatch-row">
                      <For each={ALL_TAG_COLORS}>
                        {(c) => (
                          <button
                            type="button"
                            class={
                              color() === c
                                ? `opt-swatch ndot-${c} swatch-selected`
                                : `opt-swatch ndot-${c}`
                            }
                            title={c}
                            onClick={() => {
                              props.onMutateSelectOptions(props.col, (cur) => ({
                                choices: cur.choices,
                                colors: { ...cur.colors, [opt]: c },
                              }));
                            }}
                          />
                        )}
                      </For>
                    </div>

                    {(() => {
                      const wl = parseWikilinkValue(opt);
                      const target = wl ? wl.target : opt.trim();
                      const exists = Boolean(target && existingTitleSet().has(target.toLowerCase()));
                      const renameOptionTo = (nextLabel: string) => {
                        if (!nextLabel || nextLabel === opt) return;
                        props.onMutateSelectOptions(props.col, (cur) => {
                          const existsInChoices = cur.choices.some(
                            (c) => c !== opt && c.toLowerCase() === nextLabel.toLowerCase(),
                          );
                          const nextChoices = existsInChoices
                            ? cur.choices.filter((c) => c !== opt)
                            : cur.choices.map((c) => (c === opt ? nextLabel : c));
                          const nextColors = { ...cur.colors };
                          const oldCol = nextColors[opt] ?? tagColorForValue(opt);
                          delete nextColors[opt];
                          nextColors[nextLabel] = oldCol;
                          return {
                            choices: nextChoices,
                            colors: nextColors,
                            choiceRenames: { [opt]: nextLabel },
                          };
                        });
                        setEditingOptName(null);
                      };
                      return (
                        <>
                          <Show when={props.onOpenWikilink && target}>
                            <button
                              type="button"
                              class="popover-item"
                              style="padding: 4px 6px; font-size: 12px"
                              onClick={(e) => {
                                props.onOpenWikilink?.(target, e.metaKey || e.ctrlKey);
                                props.onClose();
                              }}
                            >
                              <span>{exists ? "↗" : "+"}</span>
                              <span>
                                {exists ? `Open "${target}"` : `Create page "${target}"`}
                              </span>
                            </button>
                          </Show>
                          <Show
                            when={wl}
                            fallback={
                              <button
                                type="button"
                                class="popover-item"
                                style="padding: 4px 6px; font-size: 12px"
                                title="Upgrade this option to a [[wikilink]] across all rows (no page created yet)"
                                onClick={() => renameOptionTo(formatWikilinkOption(opt))}
                              >
                                <span>◌</span>
                                <span>Make linkable ([[{opt}]])</span>
                              </button>
                            }
                          >
                            {(w) => (
                              <button
                                type="button"
                                class="popover-item"
                                style="padding: 4px 6px; font-size: 12px"
                                onClick={() => renameOptionTo(w().label)}
                              >
                                <span>⤫</span>
                                <span>Unlink (plain label)</span>
                              </button>
                            )}
                          </Show>
                        </>
                      );
                    })()}

                    <button
                      type="button"
                      class="popover-item danger-text"
                      style="padding: 4px 6px; font-size: 12px"
                      onClick={() => {
                        // Renaming to "" deletes the option and clears it from every item.
                        props.onMutateSelectOptions(props.col, (cur) => {
                          const nextColors = { ...cur.colors };
                          delete nextColors[opt];
                          return {
                            choices: cur.choices.filter((c) => c !== opt),
                            colors: nextColors,
                            choiceRenames: { [opt]: "" },
                          };
                        });
                        setEditingOptName(null);
                      }}
                    >
                      <span>×</span>
                      <span>Delete option</span>
                    </button>
                  </div>
                </Show>
              </div>
            );
          }}
        </For>

        <Show when={linkSuggestions().length > 0}>
          <div class="popover-sep" />
          <div class="popover-label" style="padding: 4px 6px 2px">
            Link page or reference
          </div>
          <For each={linkSuggestions()}>
            {(sug) => (
              <button
                type="button"
                class="opt-create-btn"
                onClick={() => createAndSelect(formatWikilinkOption(sug.title))}
              >
                <span class="base-view-icon">{sug.icon}</span>
                <span class="popover-item-label">{sug.title}</span>
                <span class="popover-item-meta">{sug.meta}</span>
              </button>
            )}
          </For>
        </Show>

        <Show
          when={
            props.optInfo.sourceCollectionId &&
            props.onQuickCreateInSourceCollection &&
            cleanSearchName() &&
            canCreateLinked()
          }
        >
          <button
            type="button"
            class="opt-create-btn"
            title={`Create a new item in "${props.optInfo.sourceTitle}" and select it`}
            onClick={() => {
              const title = cleanSearchName();
              const srcId = props.optInfo.sourceCollectionId;
              if (!title || !srcId) return;
              void props.onQuickCreateInSourceCollection?.(srcId, title);
              const opt = formatWikilinkOption(title);
              setOptionSearch("");
              assignVal(opt);
            }}
          >
            <span class="muted">+ Add to</span>
            <span class={`npill npill-${tagColorForValue(formatWikilinkOption(cleanSearchName()))}`}>
              <span>⊞ {props.optInfo.sourceTitle}: {cleanSearchName()}</span>
            </span>
          </button>
        </Show>

        <Show when={canCreatePlain()}>
          <button
            type="button"
            class="opt-create-btn"
            onClick={() => createAndSelect(cleanSearchName())}
          >
            <span class="muted">Create</span>
            <span class={`npill npill-${tagColorForValue(cleanSearchName())}`}>
              <span class={`status-mini-dot ndot-${tagColorForValue(cleanSearchName())}`} />
              <span>{cleanSearchName()}</span>
            </span>
          </button>
        </Show>

        <Show when={canCreateLinked()}>
          <button
            type="button"
            class="opt-create-btn"
            title="Create a linkable option without creating a page yet — shows up in Backlinks once you create the page later"
            onClick={() => createAndSelect(formatWikilinkOption(cleanSearchName()))}
          >
            <span class="muted">Link</span>
            <span class={`npill npill-${tagColorForValue(formatWikilinkOption(cleanSearchName()))}`}>
              <span
                class={`status-mini-dot ndot-${tagColorForValue(formatWikilinkOption(cleanSearchName()))}`}
              />
              <span class="pill-wl-label unresolved">{cleanSearchName()}</span>
              <span class="pill-wl-badge unresolved">◌</span>
            </span>
          </button>
        </Show>

        <Show
          when={
            filteredOpts().length === 0 &&
            !canCreateQuery() &&
            linkSuggestions().length === 0
          }
        >
          <div class="muted" style="font-size: 12px; padding: 8px 6px">
            {props.canMutateOpts ? "Type above to create an option or [[link." : "No matching options."}
          </div>
        </Show>
      </div>
    </div>
  );
}
