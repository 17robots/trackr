import type { EditorView } from "@codemirror/view";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Portal } from "@solidjs/web";
import {
  getNodeTitleMap,
  isTextTemplate,
  type BlockPlace,
  type PageTemplate,
} from "../api";
import { utf8Offset } from "../docEmbeds";
import { extractDocumentBlockIds, extractDocumentHeadings } from "../markdownHelpers";
import { insertTemplateIntoView } from "./editorCommands";
import {
  applyTemplatePromptValues,
  OPEN_INSERT_TEMPLATE_EVENT,
  resolveTemplateForSlashInsert,
  type OpenInsertTemplateDetail,
} from "./templateInsert";
import { BASE_SLASH_COMMANDS, rankSlashCommands, type SlashCommandItem } from "./slashCommands";
import { setPendingTableFocus } from "./tableWidget";
import {
  buildInlineTokenSuggestions,
  collectVaultTags,
  detectInlineTokenTrigger,
  type InlineTokenKind,
  type InlineTokenSuggestion,
} from "./inlineSuggest";
import type { InlineAiMode } from "./AiPromptPopover";
import type { MarkdownEditorProps } from "./types";
import { createPointerHoverGuard } from "../pointerHoverGuard";
import { computeWikiMatches, type WikiMatchItem } from "./wikiMatch";

export { computeWikiMatches, type WikiMatchItem };

/**
 * Caret-anchored popups that follow typing: the `[[wikilink]]` suggestions,
 * the `/` slash menu, and the formatting toolbar over a selection.
 * detectAutocompleteInView runs on every doc or selection change and decides
 * which one is open. Each function reads the current view through getView()
 * when it runs.
 */
export function createEditorAutocomplete(
  props: Pick<
    MarkdownEditorProps,
    | "allNodes"
    | "currentNode"
    | "mode"
    | "pageTemplates"
    | "onInsertTemplate"
    | "onUploadFile"
    | "onEmbedCollection"
    | "onEmbedSubPage"
    | "onEmbedButton"
    | "onEmbedCanvas"
    | "onInsertTextLayout"
    | "onOpenEmbedMenu"
  >,
  getView: () => EditorView | undefined,
  deps: {
    triggerFileUploadPicker: (accept: string, range?: { from: number; to: number }) => void;
    openAiBar?: (mode?: InlineAiMode) => void;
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
    maxHeight?: number;
    hasCoords?: boolean;
  } | null>(null);
  const [wikiIdx, setWikiIdxRaw] = createSignal(0);
  const wikiHoverGuard = createPointerHoverGuard();
  const setWikiIdx: typeof setWikiIdxRaw = ((v: Parameters<typeof setWikiIdxRaw>[0]) => {
    wikiHoverGuard.lock();
    return setWikiIdxRaw(v);
  }) as typeof setWikiIdxRaw;

  // Floating `/` slash command menu (anchored to cursor coordinates!)
  const [slashSuggest, setSlashSuggest] = createSignal<{
    startIdx: number;
    cursorIdx: number;
    query: string;
    left: number;
    top: number;
    bottom?: number;
    maxHeight?: number;
    hasCoords?: boolean;
  } | null>(null);
  const [slashIdx, setSlashIdxRaw] = createSignal(0);
  const slashHoverGuard = createPointerHoverGuard();
  const setSlashIdx: typeof setSlashIdxRaw = ((v: Parameters<typeof setSlashIdxRaw>[0]) => {
    slashHoverGuard.lock();
    return setSlashIdxRaw(v);
  }) as typeof setSlashIdxRaw;
  let slashMenuEl: HTMLDivElement | undefined;
  let wikiMenuEl: HTMLDivElement | undefined;
  let tokenMenuEl: HTMLDivElement | undefined;
  let dismissedTrigger: {
    kind: "wiki" | "slash" | "token";
    startIdx: number;
    tokenKind?: InlineTokenKind;
  } | null = null;

  function dismissWiki() {
    const cur = wikiSuggest();
    if (cur) dismissedTrigger = { kind: "wiki", startIdx: cur.startIdx };
    setWikiSuggest(null);
  }

  function dismissSlash() {
    const cur = slashSuggest();
    if (cur) dismissedTrigger = { kind: "slash", startIdx: cur.startIdx };
    setSlashSuggest(null);
  }

  function dismissToken() {
    const cur = tokenSuggest();
    if (cur) dismissedTrigger = { kind: "token", startIdx: cur.startIdx, tokenKind: cur.kind };
    setTokenSuggest(null);
  }

  // Floating inline token autocomplete (`#tag`, `@date`/`@mention`, `!priority`)
  const [tokenSuggest, setTokenSuggest] = createSignal<{
    kind: InlineTokenKind;
    startIdx: number;
    cursorIdx: number;
    query: string;
    left: number;
    top: number;
    bottom?: number;
    maxHeight?: number;
    hasCoords?: boolean;
  } | null>(null);
  const [tokenIdx, setTokenIdxRaw] = createSignal(0);
  const tokenHoverGuard = createPointerHoverGuard();
  const setTokenIdx: typeof setTokenIdxRaw = ((v: Parameters<typeof setTokenIdxRaw>[0]) => {
    tokenHoverGuard.lock();
    return setTokenIdxRaw(v);
  }) as typeof setTokenIdxRaw;

  const tagAutocompleteOpen = createMemo(() => tokenSuggest()?.kind === "tag");
  const vaultTags = createMemo(() => {
    if (!tagAutocompleteOpen()) return [];
    return collectVaultTags(props.allNodes ?? []);
  });
  const tokenMatches = createMemo((): InlineTokenSuggestion[] => {
    const t = tokenSuggest();
    if (!t) return [];
    return buildInlineTokenSuggestions(
      t,
      props.allNodes ?? [],
      new Date(),
      t.kind === "tag" ? vaultTags() : undefined,
    );
  });

  // Floating selection formatting toolbar (appears cleanly above selected text)
  const [selectionBar, setSelectionBar] = createSignal<{
    left: number;
    top: number;
  } | null>(null);

  function focusViewWithoutScroll(view: EditorView) {
    if (view.hasFocus) return;
    try {
      view.contentDOM.focus({ preventScroll: true });
    } catch {
      view.focus();
    }
  }

  function computePopupPlacement(
    coords: { left: number; top: number; bottom: number } | null,
    preferredHeight: number,
  ): { left: number; top: number; bottom?: number; maxHeight: number } {
    const narrow = window.innerWidth <= 780;
    const vv = window.visualViewport;
    const vvTop = vv ? Math.round(vv.offsetTop) : 0;
    const vvHeight = vv ? Math.round(vv.height) : window.innerHeight;
    const safeTop = narrow ? vvTop + 50 : 8;
    const safeBottom = vvTop + vvHeight - 8;
    const fallbackMaxH = Math.max(120, Math.min(preferredHeight, safeBottom - safeTop));
    if (!coords) {
      return { left: narrow ? 8 : 40, top: safeTop, maxHeight: fallbackMaxH };
    }
    const left = narrow ? 8 : Math.min(Math.max(12, coords.left), window.innerWidth - 292);
    const spaceBelow = safeBottom - (coords.bottom + 6);
    const spaceAbove = coords.top - 6 - safeTop;
    // Always pick the side with enough room so the popup never covers the `/` or `[[` line.
    const minComfort = narrow ? 160 : preferredHeight;
    const placeAbove = spaceBelow < minComfort && spaceAbove > spaceBelow;
    if (placeAbove) {
      const maxHeight = Math.max(110, Math.min(preferredHeight, spaceAbove));
      const bottom = Math.max(8, Math.round(window.innerHeight - (coords.top - 6)));
      return { left, top: safeTop, bottom, maxHeight };
    }
    const top = Math.max(safeTop, Math.round(coords.bottom + 6));
    const maxHeight = Math.max(110, Math.min(preferredHeight, safeBottom - top));
    return { left, top, maxHeight };
  }

  function scrollMenuActiveIntoView(container: HTMLElement | null | undefined, selector: string) {
    queueMicrotask(() => {
      if (!container) return;
      const active = container.querySelector(selector);
      if (!(active instanceof HTMLElement)) return;
      // Scroll ONLY the menu list itself (never call Element.scrollIntoView, which can
      // scroll ancestor .node-page-scroll / window behind the popup!).
      const cRect = container.getBoundingClientRect();
      const aRect = active.getBoundingClientRect();
      if (aRect.top < cRect.top) {
        container.scrollTop -= cRect.top - aRect.top + 4;
      } else if (aRect.bottom > cRect.bottom) {
        container.scrollTop += aRect.bottom - cRect.bottom + 4;
      }
    });
  }

  function scrollSlashActiveIntoView() {
    scrollMenuActiveIntoView(slashMenuEl?.querySelector<HTMLElement>(".slash-menu-list"), ".slash-item.active");
  }

  function scrollWikiActiveIntoView() {
    scrollMenuActiveIntoView(wikiMenuEl, ".popover-item.active");
  }

  function scrollTokenActiveIntoView() {
    scrollMenuActiveIntoView(tokenMenuEl, ".popover-item.active");
  }

  const wikiMatches = createMemo(
    (): Array<{
      title: string;
      insertValue?: string;
      icon: string;
      meta: string;
      unresolved?: boolean;
    }> => {
      const s = wikiSuggest();
      if (!s || !props.allNodes) return [];
      const rawQuery = s.query.trim();
      const hashIdx = rawQuery.indexOf("#");

      // `[[Page#Heading]]` & `[[Page#^block-id]]` autocomplete!
      if (hashIdx >= 0) {
        const pagePart = rawQuery.slice(0, hashIdx).trim();
        const fragQuery = rawQuery.slice(hashIdx + 1).trim();
        const isBlockRef = fragQuery.startsWith("^");
        const subQ = (isBlockRef ? fragQuery.slice(1) : fragQuery).toLowerCase();
        const cmView = getView();
        const targetNode = pagePart
          ? getNodeTitleMap(props.allNodes).get(pagePart.toLowerCase())
          : undefined;
        const bodyMd = targetNode ? targetNode.body_md : cmView ? cmView.state.doc.toString() : "";
        const prefix = targetNode ? targetNode.title : pagePart;

        if (isBlockRef) {
          return extractDocumentBlockIds(bodyMd)
            .filter(
              (b) =>
                !subQ ||
                b.id.toLowerCase().includes(subQ) ||
                b.preview.toLowerCase().includes(subQ),
            )
            .slice(0, 10)
            .map((b) => ({
              title: b.preview,
              insertValue: `${prefix}#^${b.id}`,
              icon: "^",
              meta: `^${b.id}`,
            }));
        }

        const headings = extractDocumentHeadings(bodyMd)
          .filter((h) => !subQ || h.text.toLowerCase().includes(subQ))
          .slice(0, 10)
          .map((h) => ({
            title: h.text,
            insertValue: `${prefix}#${h.text}`,
            icon: `H${Math.min(3, h.level)}`,
            meta: prefix ? `${prefix} › Heading` : "Heading",
          }));
        if (headings.length > 0) return headings;
        // Also surface block refs when typing `#` with no matching heading yet
        return extractDocumentBlockIds(bodyMd)
          .filter((b) => !subQ || b.id.toLowerCase().includes(subQ) || b.preview.toLowerCase().includes(subQ))
          .slice(0, 6)
          .map((b) => ({
            title: b.preview,
            insertValue: `${prefix}#^${b.id}`,
            icon: "^",
            meta: `^${b.id}`,
          }));
      }

      return computeWikiMatches(props.allNodes, rawQuery, 10);
    },
  );

  const wikiCanCreate = createMemo(() => {
    const ws = wikiSuggest();
    if (!ws) return false;
    const qText = ws.query.trim();
    if (!qText) return false;
    const low = qText.toLowerCase();
    return !wikiMatches().some((n) => n.title.toLowerCase() === low);
  });

  const wikiTotalCount = () => wikiMatches().length + (wikiCanCreate() ? 1 : 0);

  const slashMatches = createMemo((): SlashCommandItem[] => {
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
    const layoutItem = (
      id: string,
      label: string,
      hint: string,
      icon: string,
      keywords: string,
      cols: number,
      rowsPerCol: number,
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
        const line0 = view.state.doc.lineAt(pos).number - 1;
        props.onInsertTextLayout?.(cols, rowsPerCol, line0, view.state.doc.toString());
      },
    });
    const embedItems: SlashCommandItem[] = [
      ...(props.onInsertTextLayout
        ? [
            layoutItem(
              "layout_2col",
              "2 Columns",
              "Side-by-side text & blocks",
              "◫",
              "columns 2col two columns row layout split side by side text",
              2,
              1,
            ),
            layoutItem(
              "layout_3col",
              "3 Columns",
              "Three-column layout",
              "⫼",
              "columns 3col three columns row layout split text",
              3,
              1,
            ),
            layoutItem(
              "layout_4col",
              "4 Columns",
              "Four-column layout",
              "⊞",
              "columns 4col four columns row layout split text",
              4,
              1,
            ),
            layoutItem(
              "layout_grid",
              "2×2 Grid",
              "Multi-row & multi-column text",
              "▦",
              "grid multirow rows columns 2x2 matrix stack layout text",
              2,
              2,
            ),
          ]
        : []),
      ...(props.onEmbedCollection
        ? [
            embedItem(
              "embed_collection",
              "Collection (Table)",
              "Inline collection",
              "⊞",
              "collection base database table grid tracker embed",
              (place) => props.onEmbedCollection?.("table", place),
            ),
            embedItem(
              "embed_board",
              "Board (Kanban)",
              "Inline board",
              "◫",
              "board kanban columns status collection embed",
              (place) => props.onEmbedCollection?.("board", place),
            ),
            embedItem(
              "embed_calendar",
              "Calendar",
              "Inline calendar",
              "◷",
              "calendar week month schedule dates collection embed",
              (place) => props.onEmbedCollection?.("calendar", place),
            ),
            embedItem(
              "embed_cards",
              "Cards / Gallery",
              "Inline cards",
              "▤",
              "cards gallery grid collection embed",
              (place) => props.onEmbedCollection?.("cards", place),
            ),
            embedItem(
              "embed_list",
              "List (Collection)",
              "Inline list",
              "≡",
              "list collection rows embed",
              (place) => props.onEmbedCollection?.("list", place),
            ),
            embedItem(
              "embed_timeline",
              "Timeline",
              "Inline timeline",
              "⇄",
              "timeline gantt roadmap schedule collection embed",
              (place) => props.onEmbedCollection?.("timeline", place),
            ),
            embedItem(
              "embed_chart",
              "Chart",
              "Inline chart",
              "◔",
              "chart graph bar line pie analytics collection embed",
              (place) => props.onEmbedCollection?.("chart", place),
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
      ? [
          {
            id: "tpl_browse",
            category: "Templates" as const,
            label: "Insert template…",
            hint: "Browse & merge fields",
            icon: "⊞",
            keywords: "template insert boilerplate snippet merge properties",
            insert: () => ({ text: "" }),
            action: () => {
              const cur = slashSuggest();
              const cmView = getView();
              setSlashSuggest(null);
              if (cur && cmView) {
                cmView.dispatch({
                  changes: { from: cur.startIdx, to: cur.cursorIdx, insert: "" },
                  selection: { anchor: cur.startIdx },
                });
              }
              if (typeof window !== "undefined") {
                window.dispatchEvent(
                  new CustomEvent<OpenInsertTemplateDetail>(OPEN_INSERT_TEMPLATE_EVENT, {
                    detail: { targetNode: props.currentNode, handled: false },
                  }),
                );
              }
            },
          },
          ...(props.pageTemplates ?? []).filter(isTextTemplate).map((t) => ({
            id: `tpl_${t.id}`,
            category: "Templates" as const,
            label: t.name,
            hint: "Template",
            icon: t.icon || "⊞",
            keywords: `template ${t.name.toLowerCase()}`,
            insert: () => ({ text: "" }),
            action: () => insertTemplateHere(t),
          })),
        ]
      : [];
    const aiAction = (mode: InlineAiMode) => () => {
      const cur = slashSuggest();
      const cmView = getView();
      setSlashSuggest(null);
      if (cur && cmView) {
        cmView.dispatch({
          changes: { from: cur.startIdx, to: cur.cursorIdx, insert: "" },
          selection: { anchor: cur.startIdx },
        });
      }
      deps.openAiBar?.(mode);
    };
    const aiItems: SlashCommandItem[] = deps.openAiBar
      ? [
          {
            id: "ai_ask",
            category: "AI",
            label: "Ask AI",
            hint: "/ai · Local or BYOK",
            icon: "✦",
            keywords: "ai ask assistant llm ollama lm studio claude openai gemini write prompt",
            insert: () => ({ text: "" }),
            action: aiAction(""),
          },
          {
            id: "ai_summarize",
            category: "AI",
            label: "AI: Summarize note",
            hint: "Bullet summary",
            icon: "✦",
            keywords: "ai summarize summary tldr digest bullet",
            insert: () => ({ text: "" }),
            action: aiAction("summarize"),
          },
          {
            id: "ai_continue",
            category: "AI",
            label: "AI: Continue writing",
            hint: "Draft next paragraph",
            icon: "✦",
            keywords: "ai continue write draft expand autocomplete",
            insert: () => ({ text: "" }),
            action: aiAction("continue"),
          },
          {
            id: "ai_improve",
            category: "AI",
            label: "AI: Improve writing",
            hint: "Polish clarity & flow",
            icon: "✦",
            keywords: "ai improve rewrite edit polish grammar fix",
            insert: () => ({ text: "" }),
            action: aiAction("improve"),
          },
          {
            id: "ai_tasks",
            category: "AI",
            label: "AI: Extract tasks",
            hint: "Checklist from note",
            icon: "✦",
            keywords: "ai tasks action items todos extract checklist",
            insert: () => ({ text: "" }),
            action: aiAction("tasks"),
          },
        ]
      : [];
    const all = [...BASE_SLASH_COMMANDS, ...embedItems, ...mediaItems, ...tplItems, ...aiItems];
    return rankSlashCommands(all, q);
  });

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

    const pageTitle = props.currentNode?.title ?? "";
    const resolved = resolveTemplateForSlashInsert(t, { title: pageTitle });

    // If the template contains interactive prompts, give the app modal a chance to handle it first.
    if (resolved.prompts.length > 0 && typeof window !== "undefined") {
      const ev = new CustomEvent<OpenInsertTemplateDetail>(OPEN_INSERT_TEMPLATE_EVENT, {
        detail: { template: t, targetNode: props.currentNode, handled: false },
      });
      window.dispatchEvent(ev);
      if (ev.detail.handled) {
        return;
      }
    }

    const onInsert = props.onInsertTemplate;
    // If a server-backed template with embedded blocks still contains `{{...}}` tokens,
    // expand any remaining placeholders in the live editor view after server insertion lands.
    const needsPostExpand = Boolean(resolved.template.nodeId && resolved.changed);
    const wrappedInsert = needsPostExpand
      ? async (tpl: PageTemplate, place: BlockPlace) => {
          const ok = await onInsert(tpl, place);
          if (ok) {
            window.setTimeout(() => {
              const liveView = getView();
              if (!liveView) return;
              const rawDoc = liveView.state.doc.toString();
              if (!rawDoc.includes("{{")) return;
              const nextDoc = applyTemplatePromptValues(rawDoc, {}, { title: pageTitle });
              if (nextDoc !== rawDoc) {
                liveView.dispatch({
                  changes: { from: 0, to: rawDoc.length, insert: nextDoc },
                });
              }
            }, 250);
          }
          return ok;
        }
      : onInsert;

    insertTemplateIntoView(view, resolved.template, cur.startIdx, wrappedInsert);
    focusViewWithoutScroll(view);
  }

  function detectAutocompleteInView(view: EditorView) {
    const { main } = view.state.selection;
    if (!main.empty) {
      dismissedTrigger = null;
      setWikiSuggest(null);
      setSlashSuggest(null);
      setTokenSuggest(null);
      // Position floating selection formatting bar cleanly above the selected text
      const selText = view.state.sliceDoc(main.from, main.to).trim();
      if (selText.length > 0 && view.hasFocus) {
        const startCoords = view.coordsAtPos(main.from);
        const endCoords = view.coordsAtPos(main.to);
        if (startCoords && endCoords) {
          const midX = (startCoords.left + endCoords.right) / 2;
          const topY = Math.min(startCoords.top, endCoords.top) - 44;
          setSelectionBar({
            left: Math.round(Math.min(Math.max(140, midX), window.innerWidth - 140)),
            top: Math.round(topY < 12 ? Math.max(startCoords.bottom, endCoords.bottom) + 8 : topY),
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
        const startIdx = line.from + open;
        if (dismissedTrigger?.kind === "wiki" && dismissedTrigger.startIdx === startIdx) {
          setWikiSuggest(null);
          setSlashSuggest(null);
          setTokenSuggest(null);
          return;
        }
        if (dismissedTrigger?.kind === "wiki") dismissedTrigger = null;
        const prev = wikiSuggest();
        setSlashSuggest(null);
        setTokenSuggest(null);
        if (prev && prev.startIdx === startIdx && prev.hasCoords) {
          // Keep placement stable while typing query characters on the same `[[` trigger.
          setWikiSuggest({ ...prev, cursorIdx: pos, query: between });
        } else {
          const coords = view.coordsAtPos(startIdx) ?? view.coordsAtPos(pos);
          const posBox = computePopupPlacement(coords, 260);
          setWikiSuggest({
            startIdx,
            cursorIdx: pos,
            query: between,
            ...posBox,
            hasCoords: coords !== null,
          });
          // Re-measure right after CodeMirror finishes DOM layout so newly typed lines
          // never stay stuck at fallback coordinates or cover the `[[` line.
          view.requestMeasure({
            read: (v) => v.coordsAtPos(startIdx) ?? v.coordsAtPos(Math.min(pos, v.state.doc.length)),
            write: (measured) => {
              if (!measured) return;
              const cur = wikiSuggest();
              if (!cur || cur.startIdx !== startIdx) return;
              setWikiSuggest({
                ...cur,
                ...computePopupPlacement(measured, 260),
                hasCoords: true,
              });
            },
          });
        }
        setWikiIdx(0);
        return;
      }
    }
    if (dismissedTrigger?.kind === "wiki") dismissedTrigger = null;
    setWikiSuggest(null);

    // 2. Check `/` slash command (at start of line or after whitespace, single token query)
    const slashMatch = before.match(/(^|\s)\/([a-zA-Z0-9_-]*)$/);
    if (slashMatch) {
      const slashPosInLine = before.length - slashMatch[2].length - 1;
      const anchorPos = line.from + slashPosInLine;
      if (dismissedTrigger?.kind === "slash" && dismissedTrigger.startIdx === anchorPos) {
        setSlashSuggest(null);
        setTokenSuggest(null);
        return;
      }
      if (dismissedTrigger?.kind === "slash") dismissedTrigger = null;
      const prev = slashSuggest();
      setTokenSuggest(null);
      if (prev && prev.startIdx === anchorPos && prev.hasCoords) {
        // Keep placement stable while filtering `/query` so the menu never jumps mid-typing.
        setSlashSuggest({ ...prev, cursorIdx: pos, query: slashMatch[2] });
      } else {
        const coords = view.coordsAtPos(anchorPos) ?? view.coordsAtPos(pos);
        const posBox = computePopupPlacement(coords, 300);
        setSlashSuggest({
          startIdx: anchorPos,
          cursorIdx: pos,
          query: slashMatch[2],
          ...posBox,
          hasCoords: coords !== null,
        });
        // Re-measure right after CodeMirror finishes DOM layout so newly typed `/` lines
        // always anchor cleanly above or below the caret instead of covering it.
        view.requestMeasure({
          read: (v) => v.coordsAtPos(anchorPos) ?? v.coordsAtPos(Math.min(pos, v.state.doc.length)),
          write: (measured) => {
            if (!measured) return;
            const cur = slashSuggest();
            if (!cur || cur.startIdx !== anchorPos) return;
            setSlashSuggest({
              ...cur,
              ...computePopupPlacement(measured, 300),
              hasCoords: true,
            });
          },
        });
      }
      setSlashIdx(0);
      return;
    }
    if (dismissedTrigger?.kind === "slash") dismissedTrigger = null;
    setSlashSuggest(null);

    // 3. Check `#tag`, `@date`/`@page`, `!priority` inline token triggers
    const tok = detectInlineTokenTrigger(before, line.from, pos);
    if (tok) {
      if (
        dismissedTrigger?.kind === "token" &&
        dismissedTrigger.startIdx === tok.startIdx &&
        dismissedTrigger.tokenKind === tok.kind
      ) {
        setTokenSuggest(null);
        return;
      }
      if (dismissedTrigger?.kind === "token") dismissedTrigger = null;
      const prev = tokenSuggest();
      if (prev && prev.kind === tok.kind && prev.startIdx === tok.startIdx && prev.hasCoords) {
        setTokenSuggest({ ...prev, cursorIdx: tok.cursorIdx, query: tok.query });
      } else {
        const coords = view.coordsAtPos(tok.startIdx) ?? view.coordsAtPos(pos);
        const posBox = computePopupPlacement(coords, 260);
        setTokenSuggest({
          ...tok,
          ...posBox,
          hasCoords: coords !== null,
        });
        view.requestMeasure({
          read: (v) => v.coordsAtPos(tok.startIdx) ?? v.coordsAtPos(Math.min(pos, v.state.doc.length)),
          write: (measured) => {
            if (!measured) return;
            const cur = tokenSuggest();
            if (!cur || cur.startIdx !== tok.startIdx || cur.kind !== tok.kind) return;
            setTokenSuggest({
              ...cur,
              ...computePopupPlacement(measured, 260),
              hasCoords: true,
            });
          },
        });
      }
      setTokenIdx(0);
      return;
    }
    if (dismissedTrigger?.kind === "token") dismissedTrigger = null;
    setTokenSuggest(null);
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
      setSlashSuggest(null);
      setPendingTableFocus({ tableFrom, row: -1, col: 0, selectAll: true });
      cmView.dispatch({
        changes: { from: s.startIdx, to: s.cursorIdx, insert: insertText },
        selection: { anchor: caretAfter },
      });
      return;
    }
    const res = cmd.insert();
    const lineStart = cmView.state.doc.lineAt(s.startIdx).from;
    const prefix = cmd.block && s.startIdx > lineStart ? "\n" : "";
    const needsTrailingNl =
      Boolean(cmd.trailingLine) && s.cursorIdx >= cmView.state.doc.length;
    const suffix = needsTrailingNl ? "\n" : "";
    const insertText = `${prefix}${res.text}${suffix}`;
    const baseOffset = s.startIdx + prefix.length;
    const nextCaret =
      res.cursorOffset !== undefined ? baseOffset + res.cursorOffset : baseOffset + res.text.length;
    setSlashSuggest(null);
    cmView.dispatch({
      changes: { from: s.startIdx, to: s.cursorIdx, insert: insertText },
      selection: { anchor: nextCaret },
    });
    focusViewWithoutScroll(cmView);
  }

  function insertWikilinkTitle(title: string) {
    const cmView = getView();
    const s = wikiSuggest();
    if (!s || !cmView) return;
    const after = cmView.state.sliceDoc(s.cursorIdx, Math.min(s.cursorIdx + 2, cmView.state.doc.length));
    const closing = after === "]]" ? "" : "]]";
    const inserted = `[[${title}${closing}`;
    const nextCaret = s.startIdx + inserted.length + (closing ? 0 : 2);
    dismissedTrigger = null;
    setWikiSuggest(null);
    cmView.dispatch({
      changes: { from: s.startIdx, to: s.cursorIdx, insert: inserted },
      selection: { anchor: nextCaret },
    });
    focusViewWithoutScroll(cmView);
  }

  function insertWikilink(item: { title: string; insertValue?: string }) {
    insertWikilinkTitle(item.insertValue ?? item.title);
  }

  function insertTokenSuggestion(item: InlineTokenSuggestion) {
    const cmView = getView();
    const s = tokenSuggest();
    if (!s || !cmView) return;
    const nextCaret = s.startIdx + item.insertText.length;
    dismissedTrigger = null;
    setTokenSuggest(null);
    cmView.dispatch({
      changes: { from: s.startIdx, to: s.cursorIdx, insert: item.insertText },
      selection: { anchor: nextCaret },
    });
    focusViewWithoutScroll(cmView);
  }

  return {
    wikiSuggest,
    setWikiSuggest,
    wikiIdx,
    setWikiIdx,
    onWikiHoverMove: (e: MouseEvent, idx: number) => wikiHoverGuard.onMove(e, () => setWikiIdxRaw(idx)),
    slashSuggest,
    setSlashSuggest,
    slashIdx,
    setSlashIdx,
    onSlashHoverMove: (e: MouseEvent, idx: number) => slashHoverGuard.onMove(e, () => setSlashIdxRaw(idx)),
    tokenSuggest,
    setTokenSuggest,
    tokenIdx,
    setTokenIdx,
    onTokenHoverMove: (e: MouseEvent, idx: number) => tokenHoverGuard.onMove(e, () => setTokenIdxRaw(idx)),
    selectionBar,
    setSelectionBar,
    setSlashMenuEl: (el: HTMLDivElement) => {
      slashMenuEl = el;
    },
    setWikiMenuEl: (el: HTMLDivElement) => {
      wikiMenuEl = el;
    },
    setTokenMenuEl: (el: HTMLDivElement) => {
      tokenMenuEl = el;
    },
    dismissWiki,
    dismissSlash,
    dismissToken,
    wikiCanCreate,
    wikiTotalCount,
    scrollSlashActiveIntoView,
    scrollWikiActiveIntoView,
    scrollTokenActiveIntoView,
    wikiMatches,
    slashMatches,
    tokenMatches,
    detectAutocompleteInView,
    insertSlashCommand,
    insertWikilinkTitle,
    insertWikilink,
    insertTokenSuggestion,
  };
}

export type EditorAutocomplete = ReturnType<typeof createEditorAutocomplete>;

export function WikilinkSuggestMenu(props: { ac: EditorAutocomplete }) {
  const {
    wikiSuggest,
    wikiIdx,
    onWikiHoverMove,
    wikiMatches,
    wikiCanCreate,
    insertWikilink,
    insertWikilinkTitle,
    setWikiMenuEl,
  } = props.ac;
  return (
    <Show
      when={
        wikiSuggest() &&
        (wikiMatches().length > 0 || wikiSuggest()!.query.trim().length > 0)
      }
    >
      {(() => {
        const qText = () => wikiSuggest()!.query.trim();
        return (
          <Portal>
            <div
              ref={(el) => {
                setWikiMenuEl(el);
              }}
              class="wikilink-suggest floating"
              style={{
                position: "fixed",
                left: `${Math.max(8, wikiSuggest()!.left)}px`,
                ...(wikiSuggest()!.bottom !== undefined
                  ? { top: "auto", bottom: `${Math.max(8, wikiSuggest()!.bottom!)}px` }
                  : { top: `${Math.max(8, wikiSuggest()!.top)}px`, bottom: "auto" }),
                ...(wikiSuggest()!.maxHeight !== undefined
                  ? { "max-height": `${wikiSuggest()!.maxHeight}px` }
                  : {}),
                "z-index": "95",
              }}
            >
              <div class="popover-label">Link to page · ↵</div>
              <For each={wikiMatches()}>
                {(item, idx) => (
                  <button
                    type="button"
                    class={wikiIdx() === idx() ? "popover-item active" : "popover-item"}
                    onMouseMove={(e) => onWikiHoverMove(e, idx())}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertWikilink(item);
                    }}
                  >
                    <span class="base-view-icon">{item.icon}</span>
                    <span class="popover-item-label">{item.title}</span>
                    <span class="popover-item-meta">{item.meta}</span>
                  </button>
                )}
              </For>
              <Show when={wikiCanCreate()}>
                <button
                  type="button"
                  class={
                    wikiIdx() === wikiMatches().length
                      ? "popover-item add-view-btn active"
                      : "popover-item add-view-btn"
                  }
                  onMouseMove={(e) => onWikiHoverMove(e, wikiMatches().length)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertWikilinkTitle(qText());
                  }}
                >
                  <span>+</span>
                  <span class="popover-item-label">Link "[[{qText()}]]"</span>
                  <span class="popover-item-meta">No page yet</span>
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
    dismissSlash,
    slashIdx,
    onSlashHoverMove,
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
                left: `${Math.max(8, slashSuggest()!.left)}px`,
                ...(slashSuggest()!.bottom !== undefined
                  ? { top: "auto", bottom: `${Math.max(8, slashSuggest()!.bottom!)}px` }
                  : { top: `${Math.max(8, slashSuggest()!.top)}px`, bottom: "auto" }),
                ...(slashSuggest()!.maxHeight !== undefined
                  ? { "max-height": `${slashSuggest()!.maxHeight}px` }
                  : {}),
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
                    dismissSlash();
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
                          onMouseMove={(e) => onSlashHoverMove(e, idx())}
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

export function TokenSuggestMenu(props: { ac: EditorAutocomplete }) {
  const {
    tokenSuggest,
    tokenIdx,
    onTokenHoverMove,
    tokenMatches,
    insertTokenSuggestion,
    setTokenMenuEl,
  } = props.ac;
  const heading = () => {
    const k = tokenSuggest()?.kind;
    if (k === "tag") return "Tags · ↵";
    if (k === "priority") return "Priority · ↵";
    return "Date or page · ↵";
  };
  return (
    <Show when={tokenSuggest() && tokenMatches().length > 0}>
      <Portal>
        <div
          ref={(el) => {
            setTokenMenuEl(el);
          }}
          class="wikilink-suggest floating token-suggest"
          style={{
            position: "fixed",
            left: `${Math.max(8, tokenSuggest()!.left)}px`,
            ...(tokenSuggest()!.bottom !== undefined
              ? { top: "auto", bottom: `${Math.max(8, tokenSuggest()!.bottom!)}px` }
              : { top: `${Math.max(8, tokenSuggest()!.top)}px`, bottom: "auto" }),
            ...(tokenSuggest()!.maxHeight !== undefined
              ? { "max-height": `${tokenSuggest()!.maxHeight}px` }
              : {}),
            "z-index": "95",
          }}
        >
          <div class="popover-label">{heading()}</div>
          <For each={tokenMatches()}>
            {(item, idx) => (
              <button
                type="button"
                class={tokenIdx() === idx() ? "popover-item active" : "popover-item"}
                onMouseMove={(e) => onTokenHoverMove(e, idx())}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertTokenSuggestion(item);
                }}
              >
                <span class="base-view-icon">{item.icon}</span>
                <span class="popover-item-label">{item.label}</span>
                <span class="popover-item-meta">{item.meta}</span>
              </button>
            )}
          </For>
        </div>
      </Portal>
    </Show>
  );
}
