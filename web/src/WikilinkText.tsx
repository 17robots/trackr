import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { getNodeTitleSet, isTemplateNode, type TrackrNode } from "./api";
import { parseHttpUrl } from "./collectionEngine";

export type WikilinkSegment =
  | { type: "text"; text: string }
  | { type: "link"; target: string; alias: string; raw: string };

const WIKILINK_RE = /\[\[([^\[\]\n]+)\]\]/g;

export function hasWikilinks(text: string): boolean {
  if (!text || !text.includes("[[")) return false;
  WIKILINK_RE.lastIndex = 0;
  return WIKILINK_RE.test(text);
}

export function parseWikilinkSegments(text: string): WikilinkSegment[] {
  const out: WikilinkSegment[] = [];
  if (!text) return out;
  WIKILINK_RE.lastIndex = 0;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK_RE.exec(text)) !== null) {
    if (m.index > lastIdx) {
      out.push({ type: "text", text: text.slice(lastIdx, m.index) });
    }
    const inner = m[1].trim();
    const pipeIdx = inner.indexOf("|");
    const target = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
    const alias = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner).trim();
    if (target) {
      out.push({ type: "link", target, alias: alias || target, raw: m[0] });
    } else {
      out.push({ type: "text", text: m[0] });
    }
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < text.length) {
    out.push({ type: "text", text: text.slice(lastIdx) });
  }
  return out;
}

export function WikilinkText(props: {
  text: string;
  allNodes?: TrackrNode[];
  onOpenWikilink?: (targetTitle: string, inNewTab?: boolean) => void;
}) {
  const segments = createMemo(() => parseWikilinkSegments(props.text));
  const titleSet = () => getNodeTitleSet(props.allNodes);

  return (
    <span class="wikilink-text">
      <For each={segments()}>
        {(seg) =>
          seg.type === "text" ? (
            <span>{seg.text}</span>
          ) : (
            <button
              type="button"
              class={
                titleSet().has(seg.target.toLowerCase())
                  ? "wikilink-inline"
                  : "wikilink-inline unresolved"
              }
              title={
                titleSet().has(seg.target.toLowerCase())
                  ? `Open "${seg.target}" (⌘-click for new tab)`
                  : `Create & open "${seg.target}" (⌘-click for new tab)`
              }
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                props.onOpenWikilink?.(seg.target, e.metaKey || e.ctrlKey);
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.stopPropagation();
                  e.preventDefault();
                  props.onOpenWikilink?.(seg.target, true);
                }
              }}
            >
              {seg.alias}
            </button>
          )
        }
      </For>
    </span>
  );
}

interface SuggestCandidate {
  title: string;
  icon: string;
  meta: string;
  isCreate?: boolean;
}

export function WikilinkInput(props: {
  value: string;
  allNodes?: TrackrNode[];
  class?: string;
  style?: Record<string, string> | string;
  placeholder?: string;
  autoFocus?: boolean;
  selectOnFocus?: boolean;
  onInput?: (val: string) => void;
  onCommit?: (val: string) => void;
  onCancel?: () => void;
  onOpenItem?: () => void;
  onNavigate?: (dir: "next" | "prev" | "down") => void;
  stopMouseEvents?: boolean;
}) {
  let inputEl: HTMLInputElement | undefined;
  const [draft, setDraft] = createSignal(props.value);
  const [cursorPos, setCursorPos] = createSignal(props.value.length);
  const [dismissedAt, setDismissedAt] = createSignal<number | null>(null);
  const [activeIdx, setActiveIdx] = createSignal(0);
  const [anchorRect, setAnchorRect] = createSignal<{ left: number; top: number; width: number } | null>(null);

  createEffect(
    () => props.value,
    (nextVal) => {
      if (document.activeElement !== inputEl) {
        setDraft(nextVal);
      }
    },
  );

  const openTrigger = createMemo(() => {
    const val = draft();
    const pos = Math.max(0, Math.min(cursorPos(), val.length));
    const before = val.slice(0, pos);
    const m = before.match(/\[\[([^\[\]\n]*)$/);
    if (!m) return null;
    const startIdx = before.length - m[0].length;
    if (dismissedAt() === startIdx) return null;
    return { startIdx, endIdx: pos, query: m[1] };
  });

  const candidates = createMemo((): SuggestCandidate[] => {
    const trig = openTrigger();
    if (!trig || !props.allNodes) return [];
    const q = trig.query.trim().toLowerCase();
    const visible = props.allNodes.filter(
      (n) =>
        (n.kind === "container" || n.kind === "doc" || n.kind === "item") && !isTemplateNode(n),
    );
    const filtered = visible
      .filter((n) => !q || n.title.toLowerCase().includes(q))
      .sort((a, b) => {
        const aStarts = q && a.title.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = q && b.title.toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        if (a.kind === "doc" && b.kind !== "doc") return -1;
        if (a.kind !== "doc" && b.kind === "doc") return 1;
        return a.title.localeCompare(b.title);
      })
      .slice(0, 10)
      .map(
        (n): SuggestCandidate => ({
          title: n.title,
          icon:
            typeof n.props?.icon === "string" && n.props.icon.trim()
              ? n.props.icon.trim()
              : n.kind === "container"
                ? "▣"
                : n.kind === "doc"
                  ? "¶"
                  : "✦",
          meta: n.models[0] ?? n.kind,
        }),
      );
    const exact = trig.query.trim();
    if (exact && !filtered.some((c) => c.title.toLowerCase() === exact.toLowerCase())) {
      filtered.push({
        title: exact,
        icon: "+",
        meta: "Create link",
        isCreate: true,
      });
    }
    return filtered;
  });

  const showSuggest = () => openTrigger() !== null && candidates().length > 0;
  const safeIdx = () => {
    const len = candidates().length;
    if (len === 0) return 0;
    return Math.max(0, Math.min(activeIdx(), len - 1));
  };

  function syncCursorAndRect() {
    if (!inputEl) return;
    setCursorPos(inputEl.selectionStart ?? inputEl.value.length);
    const rect = inputEl.getBoundingClientRect();
    setAnchorRect({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 260)),
      top: Math.min(rect.bottom + 4, window.innerHeight - 230),
      width: Math.max(220, Math.min(300, rect.width)),
    });
  }

  function applySuggestion(cand: SuggestCandidate) {
    const trig = openTrigger();
    if (!trig) return;
    const val = draft();
    const after = val.slice(trig.endIdx);
    const alreadyClosed = after.startsWith("]]");
    const inserted = `[[${cand.title}]]`;
    const next = val.slice(0, trig.startIdx) + inserted + (alreadyClosed ? after.slice(2) : after);
    const nextCaret = trig.startIdx + inserted.length;
    setDraft(next);
    setCursorPos(nextCaret);
    setDismissedAt(null);
    setActiveIdx(0);
    props.onInput?.(next);
    queueMicrotask(() => {
      if (inputEl) {
        inputEl.focus();
        inputEl.setSelectionRange(nextCaret, nextCaret);
      }
    });
  }

  onSettled(() => {
    if (!inputEl || !props.autoFocus) return;
    inputEl.focus();
    if (props.selectOnFocus) inputEl.select();
    syncCursorAndRect();
  });

  return (
    <>
      <input
        ref={(el) => {
          inputEl = el;
        }}
        class={props.class ?? "inline-cell-input"}
        style={props.style as any}
        type="text"
        value={draft()}
        placeholder={props.placeholder}
        onClick={(e) => {
          if (props.stopMouseEvents) e.stopPropagation();
          syncCursorAndRect();
        }}
        onPointerDown={(e) => {
          if (props.stopMouseEvents) e.stopPropagation();
        }}
        onMouseDown={(e) => {
          if (props.stopMouseEvents) e.stopPropagation();
        }}
        onFocus={() => syncCursorAndRect()}
        onKeyUp={() => syncCursorAndRect()}
        onInput={(e) => {
          const val = e.currentTarget.value;
          setDraft(val);
          setDismissedAt(null);
          setActiveIdx(0);
          syncCursorAndRect();
          props.onInput?.(val);
        }}
        onBlur={(e) => {
          setDismissedAt(null);
          props.onCommit?.(e.currentTarget.value);
        }}
        onKeyDown={(e) => {
          if (showSuggest()) {
            const list = candidates();
            if (e.key === "ArrowDown") {
              e.preventDefault();
              e.stopPropagation();
              setActiveIdx((safeIdx() + 1) % list.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              e.stopPropagation();
              setActiveIdx((safeIdx() - 1 + list.length) % list.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              e.stopPropagation();
              const chosen = list[safeIdx()] ?? list[0];
              if (chosen) applySuggestion(chosen);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              const trig = openTrigger();
              if (trig) setDismissedAt(trig.startIdx);
              return;
            }
          }

          if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey && props.onOpenItem) {
            e.preventDefault();
            e.stopPropagation();
            props.onCommit?.(e.currentTarget.value);
            queueMicrotask(() => props.onOpenItem?.());
          } else if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (props.onCommit) {
              props.onCommit(e.currentTarget.value);
            } else {
              e.currentTarget.blur();
            }
          } else if (e.key === "Tab" && props.onNavigate) {
            e.preventDefault();
            e.stopPropagation();
            props.onCommit?.(e.currentTarget.value);
            const dir = e.shiftKey ? "prev" : "next";
            queueMicrotask(() => props.onNavigate?.(dir));
          } else if (e.key === "Escape" && props.onCancel) {
            e.preventDefault();
            e.stopPropagation();
            props.onCancel();
          }
        }}
      />

      <Show when={showSuggest() && anchorRect()}>
        {(rect) => (
          <div
            class="base-popover wikilink-suggest-popover"
            style={{
              position: "fixed",
              left: `${rect().left}px`,
              top: `${rect().top}px`,
              width: `${rect().width}px`,
              "z-index": "140",
            }}
            onMouseDown={(e) => {
              // Keep input focused when clicking a suggestion!
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <div class="popover-label">Link page · ↑↓ · ↵ insert</div>
            <div class="popover-list" style="max-height: 190px">
              <For each={candidates()}>
                {(cand, idx) => (
                  <button
                    type="button"
                    class={safeIdx() === idx() ? "popover-item active" : "popover-item"}
                    onMouseEnter={() => setActiveIdx(idx())}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      applySuggestion(cand);
                    }}
                  >
                    <span class="base-view-icon">{cand.icon}</span>
                    <span class="popover-item-label">
                      {cand.isCreate ? `Create "[[${cand.title}]]"` : cand.title}
                    </span>
                    <span class="popover-item-meta">{cand.meta}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
        )}
      </Show>
    </>
  );
}

export function WikilinkPropField(props: {
  value: string;
  placeholder?: string;
  allNodes?: TrackrNode[];
  onCommit: (val: string) => void;
  onOpenWikilink?: (targetTitle: string, inNewTab?: boolean) => void;
}) {
  const [editing, setEditing] = createSignal(false);

  const parsedUrl = createMemo(() => parseHttpUrl(props.value));
  const showRendered = () => !editing() && (hasWikilinks(props.value) || Boolean(parsedUrl()));

  return (
    <Show
      when={showRendered()}
      fallback={
        <WikilinkInput
          class="page-prop-input"
          style={{ width: "100%" }}
          value={props.value}
          allNodes={props.allNodes}
          placeholder={props.placeholder || "Empty (type [[ to link)"}
          autoFocus={editing()}
          onCommit={(nextVal) => {
            setEditing(false);
            const trimmed = nextVal.trim();
            if (trimmed !== props.value) {
              props.onCommit(trimmed);
            }
          }}
          onCancel={() => setEditing(false)}
        />
      }
    >
      <div
        class="page-prop-input page-prop-wikilink-view"
        tabindex={0}
        title={
          parsedUrl()
            ? `${parsedUrl()!.href} · Click ↗ to open · Click here or press Enter to edit`
            : "Click a link to open · Click empty area or press Enter to edit"
        }
        onClick={() => setEditing(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            setEditing(true);
          }
        }}
      >
        <Show
          when={parsedUrl()}
          fallback={
            <WikilinkText
              text={props.value}
              allNodes={props.allNodes}
              onOpenWikilink={props.onOpenWikilink}
            />
          }
        >
          {(u) => (
            <span class="table-url-cell">
              <span class="table-url-label">{u().label}</span>
              <a
                class="chip-url-open"
                href={u().href}
                target="_blank"
                rel="noreferrer"
                title={`Open ${u().href}`}
                onClick={(e) => e.stopPropagation()}
              >
                ↗
              </a>
            </span>
          )}
        </Show>
      </div>
    </Show>
  );
}
