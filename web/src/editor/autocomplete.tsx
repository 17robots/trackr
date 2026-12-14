import type { EditorView } from "@codemirror/view";
import { createSignal, For, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import { isTemplateNode, isTextTemplate, type BlockPlace, type PageTemplate, type TrackrNode } from "../api";
import { utf8Offset } from "../docEmbeds";
import { BASE_SLASH_COMMANDS, type SlashCommandItem } from "./slashCommands";
import { setPendingTableFocus } from "./tableWidget";
import type { ObsidianEditorProps } from "./types";
import { pageIcon } from "../pageView";

/**
 * Caret-anchored popups that follow typing: the `[[wikilink]]` suggestions,
 * the `/` slash menu, and the formatting toolbar over a selection.
 * detectAutocompleteInView runs on every doc or selection change and decides
 * which one is open. Each function reads the current view through getView()
 * when it runs.
 */
export function createEditorAutocomplete(
  props: Pick<
    ObsidianEditorProps,
    | "allNodes"
    | "mode"
    | "pageTemplates"
    | "onInsertTemplate"
    | "onUploadFile"
    | "onEmbedCollection"
    | "onEmbedSubPage"
    | "onEmbedButton"
    | "onEmbedCanvas"
    | "onOpenEmbedMenu"
  >,
  getView: () => EditorView | undefined,
  deps: {
    triggerFileUploadPicker: (accept: string, range?: { from: number; to: number }) => void;
  },
) {
  const { triggerFileUploadPicker } = deps;
  // Floating `[[wikilink]]` autocomplete state (anchored to cursor coordinates!)
  const [wikiSuggest, setWikiSuggest] = createSignal<{
    startIdx: number;
    cursorIdx: number;
    query: string;
    left: number;
    top: number;
    bottom?: number;
  } | null>(null);
  const [wikiIdx, setWikiIdx] = createSignal(0);

  // Floating `/` Notion-style slash command menu (anchored to cursor coordinates!)
  const [slashSuggest, setSlashSuggest] = createSignal<{
    startIdx: number;
    cursorIdx: number;
    query: string;
    left: number;
    top: number;
    bottom?: number;
  } | null>(null);
  const [slashIdx, setSlashIdx] = createSignal(0);
  let slashMenuEl: HTMLDivElement | undefined;

  // Floating selection formatting toolbar (appears cleanly above selected text)
  const [selectionBar, setSelectionBar] = createSignal<{
    left: number;
    top: number;
  } | null>(null);

  function scrollSlashActiveIntoView() {
    queueMicrotask(() => {
      const active = slashMenuEl?.querySelector(".slash-item.active");
      if (active instanceof HTMLElement) {
        active.scrollIntoView({ block: "nearest" });
      }
    });
  }

  const wikiMatches = (): TrackrNode[] => {
    const s = wikiSuggest();
    if (!s || !props.allNodes) return [];
    const q = s.query.trim().toLowerCase();
    return props.allNodes
      .filter((n) => !isTemplateNode(n) && (!q || n.title.toLowerCase().includes(q)))
      .slice(0, 8);
  };

  const slashMatches = (): SlashCommandItem[] => {
    const s = slashSuggest();
    if (!s) return [];
    const q = s.query.trim().toLowerCase();
    const mediaItems: SlashCommandItem[] = props.onUploadFile
      ? [
          {
            id: "upload_image",
            category: "Media",
            label: "Image",
            hint: "Upload image",
            icon: "▣",
            keywords: "image photo picture screenshot png jpg upload media",
            insert: () => ({ text: "" }),
            action: () => {
              const cur = slashSuggest();
              setSlashSuggest(null);
              if (cur) {
                triggerFileUploadPicker("image/*", { from: cur.startIdx, to: cur.cursorIdx });
              }
            },
          },
          {
            id: "upload_file",
            category: "Media",
            label: "File",
            hint: "Attach file",
            icon: "⎙",
            keywords: "file attach attachment upload pdf document binary",
            insert: () => ({ text: "" }),
            action: () => {
              const cur = slashSuggest();
              setSlashSuggest(null);
              if (cur) {
                triggerFileUploadPicker("*/*", { from: cur.startIdx, to: cur.cursorIdx });
              }
            },
          },
        ]
      : [];
    // Each embed item clears the typed `/query` and asks the parent to add the
    // block where the query was; the server puts its marker there.
    const embedItem = (
      id: string,
      label: string,
      hint: string,
      icon: string,
      keywords: string,
      create: (place: BlockPlace) => Promise<number | null> | void,
    ): SlashCommandItem => ({
      id,
      category: "Blocks",
      label,
      hint,
      icon,
      keywords,
      insert: () => ({ text: "" }),
      action: () => {
        const cur = slashSuggest();
        const cmView = getView();
        setSlashSuggest(null);
        const range = cur ? { from: cur.startIdx, to: cur.cursorIdx } : undefined;
        if (range && cmView) {
          cmView.dispatch({
            changes: { from: range.from, to: range.to, insert: "" },
            selection: { anchor: range.from },
          });
        }
        const view = getView();
        if (!view) return;
        const pos = range ? Math.min(range.from, view.state.doc.length) : view.state.selection.main.head;
        void create({ at_offset: utf8Offset(view.state.doc.toString(), pos) });
      },
    });
    const embedItems: SlashCommandItem[] = [
      ...(props.onEmbedCollection
        ? [
            embedItem(
              "embed_collection",
              "Collection",
              "Inline base",
              "⊞",
              "collection base database table board calendar embed",
              (place) => props.onEmbedCollection?.("table", place),
            ),
          ]
        : []),
      ...(props.onEmbedSubPage
        ? [
            embedItem(
              "embed_subpage",
              "Sub-page",
              "New linked page",
              "¶",
              "page subpage doc link nested note separate",
              (place) => props.onEmbedSubPage?.(place),
            ),
          ]
        : []),
      ...(props.onEmbedButton
        ? [
            embedItem(
              "embed_button",
              "Button",
              "Action / Automation",
              "▷",
              "button action trigger automation report run",
              (place) => props.onEmbedButton?.(place),
            ),
          ]
        : []),
      ...(props.onEmbedCanvas
        ? [
            embedItem(
              "embed_canvas",
              "Canvas Diagram",
              "Spatial board",
              "◇",
              "canvas diagram whiteboard spatial flowchart mindmap graph",
              (place) => props.onEmbedCanvas?.(place),
            ),
          ]
        : []),
      ...(props.onOpenEmbedMenu
        ? [
            {
              id: "embed_existing",
              category: "Blocks" as const,
              label: "Embed Page / Diagram",
              hint: "Pick existing",
              icon: "❖",
              keywords: "embed item page diagram existing link transclude",
              insert: () => ({ text: "" }),
              action: () => {
                const cur = slashSuggest();
                setSlashSuggest(null);
                const cmView = getView();
                if (cur && cmView) {
                  cmView.dispatch({
                    changes: { from: cur.startIdx, to: cur.cursorIdx, insert: "" },
                    selection: { anchor: cur.startIdx },
                  });
                }
                props.onOpenEmbedMenu?.();
              },
            },
          ]
        : []),
    ];
    const tplItems: SlashCommandItem[] = props.onInsertTemplate
      ? (props.pageTemplates ?? []).filter(isTextTemplate).map((t) => ({
          id: `tpl_${t.id}`,
          category: "Templates",
          label: t.name,
          hint: "Template",
          icon: t.icon || "⊞",
          keywords: `template ${t.name.toLowerCase()}`,
          insert: () => ({ text: "" }),
          action: () => insertTemplateHere(t),
        }))
      : [];
    const all = [...BASE_SLASH_COMMANDS, ...embedItems, ...mediaItems, ...tplItems];
    if (!q) return all;
    return all.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.keywords.includes(q) ||
        c.category.toLowerCase().includes(q),
    );
  };

  /**
   * Puts a template where `/` was typed. A template page goes in on the
   * server (core insert_template: its text, naming copies of its blocks, on
   * lines of its own there). A built-in's text goes in here and its blocks
   * on rows right after it (core add_block).
   */
  function insertTemplateHere(t: PageTemplate) {
    const cur = slashSuggest();
    setSlashSuggest(null);
    const view = getView();
    if (!cur || !view || !props.onInsertTemplate) return;
    view.dispatch({ changes: { from: cur.startIdx, to: cur.cursorIdx, insert: "" }, selection: { anchor: cur.startIdx } });
    let pos = cur.startIdx;
    if (!t.nodeId) {
      const text = t.body_md.trimEnd();
      const line = view.state.doc.lineAt(pos);
      const before = pos > line.from ? "\n" : "";
      const after = pos < line.to ? "\n" : "";
      view.dispatch({ changes: { from: pos, to: pos, insert: `${before}${text}${after}` }, selection: { anchor: pos + before.length + text.length } });
      pos += before.length + text.length;
    }
    void props.onInsertTemplate(t, { at_offset: utf8Offset(view.state.doc.toString(), pos) });
    view.focus();
  }

  function detectAutocompleteInView(view: EditorView) {
    const { main } = view.state.selection;
    if (!main.empty) {
      setWikiSuggest(null);
      setSlashSuggest(null);
      // Position floating selection formatting bar cleanly above the selected text
      const selText = view.state.sliceDoc(main.from, main.to).trim();
      if (selText.length > 0 && view.hasFocus) {
        const startCoords = view.coordsAtPos(main.from);
        const endCoords = view.coordsAtPos(main.to);
        if (startCoords && endCoords) {
          const midX = (startCoords.left + endCoords.right) / 2;
          const topY = Math.min(startCoords.top, endCoords.top) - 44;
          setSelectionBar({
            left: Math.min(Math.max(140, midX), window.innerWidth - 140),
            top: topY < 12 ? Math.max(startCoords.bottom, endCoords.bottom) + 8 : topY,
          });
          return;
        }
      }
      setSelectionBar(null);
      return;
    }
    setSelectionBar(null);
    const pos = main.head;
    const line = view.state.doc.lineAt(pos);
    const before = line.text.slice(0, pos - line.from);

    // 1. Check [[wikilink]] first
    const open = before.lastIndexOf("[[");
    if (open >= 0) {
      const between = before.slice(open + 2);
      if (!between.includes("]]")) {
        const coords = view.coordsAtPos(pos);
        const spaceBelow = coords ? window.innerHeight - coords.bottom : 360;
        const flipUp = coords !== null && spaceBelow < 240 && coords.top > 240;
        setSlashSuggest(null);
        setWikiSuggest({
          startIdx: line.from + open,
          cursorIdx: pos,
          query: between,
          left: coords ? Math.min(Math.max(12, coords.left), window.innerWidth - 292) : 40,
          top: coords ? coords.bottom + 6 : 120,
          bottom: flipUp && coords ? window.innerHeight - coords.top + 6 : undefined,
        });
        setWikiIdx(0);
        return;
      }
    }
    setWikiSuggest(null);

    // 2. Check `/` slash command (at start of line or after whitespace, single token query)
    const slashMatch = before.match(/(^|\s)\/([a-zA-Z0-9_-]*)$/);
    if (slashMatch) {
      const slashPosInLine = before.length - slashMatch[2].length - 1;
      const anchorPos = line.from + slashPosInLine;
      const coords = view.coordsAtPos(anchorPos) ?? view.coordsAtPos(pos);
      const spaceBelow = coords ? window.innerHeight - coords.bottom : 360;
      const flipUp = coords !== null && spaceBelow < 320 && coords.top > 300;
      setSlashSuggest({
        startIdx: anchorPos,
        cursorIdx: pos,
        query: slashMatch[2],
        left: coords ? Math.min(Math.max(12, coords.left), window.innerWidth - 292) : 40,
        top: coords ? coords.bottom + 6 : 120,
        bottom: flipUp && coords ? window.innerHeight - coords.top + 6 : undefined,
      });
      setSlashIdx(0);
      return;
    }
    setSlashSuggest(null);
  }

  function insertSlashCommand(cmd: SlashCommandItem) {
    const cmView = getView();
    const s = slashSuggest();
    if (!s || !cmView) return;
    if (cmd.action) {
      cmd.action();
      return;
    }
    if (cmd.id === "table" && props.mode === "live") {
      const tableMd = "| Column 1 | Column 2 |\n| :--- | :--- |\n|  |  |";
      const lineStart = cmView.state.doc.lineAt(s.startIdx).from;
      const needsLeadingNl = s.startIdx > lineStart;
      const prefix = needsLeadingNl ? "\n" : "";
      const tableFrom = s.startIdx + prefix.length;
      const insertText = `${prefix}${tableMd}\n`;
      const caretAfter = s.startIdx + insertText.length;
      setPendingTableFocus({ tableFrom, row: -1, col: 0, selectAll: true });
      cmView.dispatch({
        changes: { from: s.startIdx, to: s.cursorIdx, insert: insertText },
        selection: { anchor: caretAfter },
      });
      setSlashSuggest(null);
      return;
    }
    const res = cmd.insert();
    const nextCaret =
      res.cursorOffset !== undefined ? s.startIdx + res.cursorOffset : s.startIdx + res.text.length;
    cmView.dispatch({
      changes: { from: s.startIdx, to: s.cursorIdx, insert: res.text },
      selection: { anchor: nextCaret },
    });
    setSlashSuggest(null);
    cmView.focus();
  }

  function insertWikilinkTitle(title: string) {
    const cmView = getView();
    const s = wikiSuggest();
    if (!s || !cmView) return;
    const after = cmView.state.sliceDoc(s.cursorIdx, Math.min(s.cursorIdx + 2, cmView.state.doc.length));
    const closing = after === "]]" ? "" : "]]";
    const inserted = `[[${title}${closing}`;
    const nextCaret = s.startIdx + inserted.length + (closing ? 0 : 2);
    cmView.dispatch({
      changes: { from: s.startIdx, to: s.cursorIdx, insert: inserted },
      selection: { anchor: nextCaret },
    });
    setWikiSuggest(null);
    cmView.focus();
  }

  function insertWikilink(node: TrackrNode) {
    insertWikilinkTitle(node.title);
  }

  return {
    wikiSuggest,
    setWikiSuggest,
    wikiIdx,
    setWikiIdx,
    slashSuggest,
    setSlashSuggest,
    slashIdx,
    setSlashIdx,
    selectionBar,
    setSelectionBar,
    setSlashMenuEl: (el: HTMLDivElement) => {
      slashMenuEl = el;
    },
    scrollSlashActiveIntoView,
    wikiMatches,
    slashMatches,
    detectAutocompleteInView,
    insertSlashCommand,
    insertWikilinkTitle,
    insertWikilink,
  };
}

export type EditorAutocomplete = ReturnType<typeof createEditorAutocomplete>;

export function WikilinkSuggestMenu(props: { ac: EditorAutocomplete }) {
  const { wikiSuggest, wikiIdx, setWikiIdx, wikiMatches, insertWikilink, insertWikilinkTitle } =
    props.ac;
  return (
    <Show
      when={
        wikiSuggest() &&
        (wikiMatches().length > 0 || wikiSuggest()!.query.trim().length > 0)
      }
    >
      {(() => {
        const qText = () => wikiSuggest()!.query.trim();
        const hasExact = () =>
          wikiMatches().some((n) => n.title.toLowerCase() === qText().toLowerCase());
        return (
          <Portal>
            <div
              class="wikilink-suggest floating"
              style={{
                position: "fixed",
                left: `${Math.max(12, wikiSuggest()!.left)}px`,
                ...(wikiSuggest()!.bottom !== undefined
                  ? { top: "auto", bottom: `${Math.max(12, wikiSuggest()!.bottom!)}px` }
                  : { top: `${Math.max(12, wikiSuggest()!.top)}px`, bottom: "auto" }),
                "z-index": "95",
              }}
            >
              <div class="popover-label">Link to page · ↵</div>
              <For each={wikiMatches()}>
                {(n, idx) => (
                  <button
                    type="button"
                    class={wikiIdx() === idx() ? "popover-item active" : "popover-item"}
                    onMouseEnter={() => setWikiIdx(idx())}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertWikilink(n);
                    }}
                  >
                    <span class="base-view-icon">
                      {pageIcon(n)}
                    </span>
                    <span class="popover-item-label">{n.title}</span>
                    <span class="popover-item-meta">{n.models[0] ?? n.kind}</span>
                  </button>
                )}
              </For>
              <Show when={qText().length > 0 && !hasExact()}>
                <button
                  type="button"
                  class="popover-item add-view-btn"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertWikilinkTitle(qText());
                  }}
                >
                  <span>+</span>
                  <span class="popover-item-label">Link &amp; create "{qText()}"</span>
                </button>
              </Show>
            </div>
          </Portal>
        );
      })()}
    </Show>
  );
}

export function SlashMenu(props: { ac: EditorAutocomplete }) {
  const {
    slashSuggest,
    setSlashSuggest,
    slashIdx,
    setSlashIdx,
    slashMatches,
    insertSlashCommand,
    setSlashMenuEl,
  } = props.ac;
  return (
    <Show when={slashSuggest() && slashMatches().length > 0}>
      {(() => {
        const matches = () => slashMatches();
        const showGroups = () => !(slashSuggest()?.query.trim());
        return (
          <Portal>
            <div
              ref={(el) => {
                setSlashMenuEl(el);
              }}
              class="slash-menu floating"
              style={{
                position: "fixed",
                left: `${Math.max(12, slashSuggest()!.left)}px`,
                ...(slashSuggest()!.bottom !== undefined
                  ? { top: "auto", bottom: `${Math.max(12, slashSuggest()!.bottom!)}px` }
                  : { top: `${Math.max(12, slashSuggest()!.top)}px`, bottom: "auto" }),
                "z-index": "95",
              }}
            >
              <div class="slash-menu-head">
                <span>
                  {slashSuggest()!.query
                    ? `/${slashSuggest()!.query}`
                    : "Insert"}
                </span>
                <span class="slash-menu-kbd">↑↓ · ↵ · Esc</span>
                <button
                  type="button"
                  class="slash-menu-close"
                  aria-label="Close insert menu"
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setSlashSuggest(null);
                  }}
                >
                  ×
                </button>
              </div>
              <div class="slash-menu-list">
                <For each={matches()}>
                  {(cmd, idx) => {
                    const prevCat = () => (idx() > 0 ? matches()[idx() - 1]?.category : null);
                    const needsHeader = () => showGroups() && prevCat() !== cmd.category;
                    return (
                      <>
                        <Show when={needsHeader()}>
                          <div class="slash-menu-cat">{cmd.category}</div>
                        </Show>
                        <button
                          type="button"
                          class={slashIdx() === idx() ? "slash-item active" : "slash-item"}
                          onMouseEnter={() => setSlashIdx(idx())}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            insertSlashCommand(cmd);
                          }}
                        >
                          <span class="slash-item-icon">{cmd.icon}</span>
                          <span class="slash-item-label">{cmd.label}</span>
                          <span class="slash-item-hint">{cmd.hint}</span>
                        </button>
                      </>
                    );
                  }}
                </For>
              </div>
            </div>
          </Portal>
        );
      })()}
    </Show>
  );
}
