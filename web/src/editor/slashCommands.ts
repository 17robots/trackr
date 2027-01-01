import { todayIso } from "../dates";
import { currentTimeFormatted } from "./editorHelpers";

// Built-in `/` menu entries. The editor appends embed, media and template items.

export const OPEN_LINKED_DB_EVENT = "trackr:open-linked-db";

let pendingAddBlockLinkedMode = false;

export function markPendingAddBlockLinkedMode(): void {
  pendingAddBlockLinkedMode = true;
}

export function consumePendingAddBlockLinkedMode(): boolean {
  const was = pendingAddBlockLinkedMode;
  pendingAddBlockLinkedMode = false;
  return was;
}

export type SlashCategory = "AI" | "Text" | "Lists" | "Blocks" | "Media" | "Templates";

export interface SlashCommandItem {
  id: string;
  category: SlashCategory;
  label: string;
  hint: string;
  icon: string;
  keywords: string;
  /** Starts on its own line (auto-prepends a newline if invoked mid-line). */
  block?: boolean;
  /** Multi-line block that appends an exit newline when inserted at end-of-doc. */
  trailingLine?: boolean;
  insert: () => { text: string; cursorOffset?: number };
  action?: () => void;
}

export const BASE_SLASH_COMMANDS: SlashCommandItem[] = [
  { id: "h1", category: "Text", label: "Heading 1", hint: "#", icon: "H1", keywords: "h1 heading title big", block: true, insert: () => ({ text: "# " }) },
  { id: "h2", category: "Text", label: "Heading 2", hint: "##", icon: "H2", keywords: "h2 heading section", block: true, insert: () => ({ text: "## " }) },
  { id: "h3", category: "Text", label: "Heading 3", hint: "###", icon: "H3", keywords: "h3 heading sub", block: true, insert: () => ({ text: "### " }) },
  { id: "todo", category: "Lists", label: "To-do list", hint: "- [ ]", icon: "✓", keywords: "todo task check checkbox", block: true, insert: () => ({ text: "- [ ] " }) },
  { id: "bullet", category: "Lists", label: "Bulleted list", hint: "-", icon: "•", keywords: "bullet list ul", block: true, insert: () => ({ text: "- " }) },
  { id: "numbered", category: "Lists", label: "Numbered list", hint: "1.", icon: "1.", keywords: "number ordered list ol", block: true, insert: () => ({ text: "1. " }) },
  { id: "quote", category: "Blocks", label: "Quote", hint: ">", icon: "❝", keywords: "quote blockquote", block: true, insert: () => ({ text: "> " }) },
  { id: "toggle", category: "Blocks", label: "Toggle list", hint: "▸ Toggle", icon: "▸", keywords: "toggle details collapse accordion fold", block: true, trailingLine: true, insert: () => ({ text: "<details open>\n<summary>Toggle title</summary>\n\n\n</details>", cursorOffset: 24 }) },
  { id: "toggle1", category: "Blocks", label: "Toggle heading 1", hint: "▸ H1", icon: "▸H1", keywords: "toggle1 toggle heading 1 h1 collapse fold section", block: true, trailingLine: true, insert: () => ({ text: "<details open>\n<summary># Heading 1</summary>\n\n\n</details>", cursorOffset: 26 }) },
  { id: "toggle2", category: "Blocks", label: "Toggle heading 2", hint: "▸ H2", icon: "▸H2", keywords: "toggle2 toggle heading 2 h2 collapse fold section", block: true, trailingLine: true, insert: () => ({ text: "<details open>\n<summary>## Heading 2</summary>\n\n\n</details>", cursorOffset: 27 }) },
  { id: "toggle3", category: "Blocks", label: "Toggle heading 3", hint: "▸ H3", icon: "▸H3", keywords: "toggle3 toggle heading 3 h3 collapse fold section", block: true, trailingLine: true, insert: () => ({ text: "<details open>\n<summary>### Heading 3</summary>\n\n\n</details>", cursorOffset: 28 }) },
  { id: "toc", category: "Blocks", label: "Table of contents", hint: "[[_TOC_]]", icon: "≡", keywords: "toc table of contents outline headings index", block: true, trailingLine: true, insert: () => ({ text: "[[_TOC_]]" }) },
  { id: "synced", category: "Blocks", label: "Synced / Transcluded block", hint: "![[Page]]", icon: "↻", keywords: "sync synced transclude embed block reuse live", block: true, insert: () => ({ text: "![[", cursorOffset: 3 }) },
  {
    id: "linked",
    category: "Blocks",
    label: "Linked view of database",
    hint: "Embed existing DB",
    icon: "↗",
    keywords: "linked database db view collection table embed mirror sync",
    block: true,
    insert: () => {
      markPendingAddBlockLinkedMode();
      if (typeof window !== "undefined") {
        queueMicrotask(() => {
          const ev = new CustomEvent(OPEN_LINKED_DB_EVENT, { cancelable: true });
          window.dispatchEvent(ev);
          if (!ev.defaultPrevented) {
            const active = document.activeElement as HTMLElement | null;
            if (active?.closest(".cm-editor")) active.blur();
            window.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: "C",
                code: "KeyC",
                shiftKey: true,
                bubbles: true,
                cancelable: true,
              }),
            );
          }
        });
      }
      return { text: "" };
    },
  },
  { id: "web-embed", category: "Media", label: "Web Embed (YouTube, Spotify, Figma…)", hint: "![embed](url)", icon: "▶", keywords: "embed youtube video vimeo spotify soundcloud loom figma codepen maps iframe media", block: true, trailingLine: true, insert: () => ({ text: "![embed](https://)", cursorOffset: 17 }) },
  { id: "web-bookmark", category: "Media", label: "Web Bookmark Card", hint: "![bookmark](url)", icon: "🔖", keywords: "bookmark web link card preview url", block: true, trailingLine: true, insert: () => ({ text: "![bookmark](https://)", cursorOffset: 20 }) },
  { id: "callout", category: "Blocks", label: "Callout", hint: "[!note]", icon: "◈", keywords: "callout note tip info", block: true, trailingLine: true, insert: () => ({ text: "> [!note]\n> " }) },
  { id: "callout-fold", category: "Blocks", label: "Collapsible callout", hint: "[!note]-", icon: "▸", keywords: "callout fold collapse toggle spoiler", block: true, trailingLine: true, insert: () => ({ text: "> [!note]- Details\n> " }) },
  { id: "code", category: "Blocks", label: "Code block", hint: "```", icon: "</>", keywords: "code snippet fence", block: true, trailingLine: true, insert: () => ({ text: "```\n\n```", cursorOffset: 4 }) },
  { id: "mermaid", category: "Blocks", label: "Mermaid diagram", hint: "```mermaid", icon: "⬡", keywords: "mermaid diagram flowchart sequence pie graph chart", block: true, trailingLine: true, insert: () => ({ text: "```mermaid\nflowchart TD\n  A[Start] --> B[Done]\n```", cursorOffset: 24 }) },
  { id: "math", category: "Blocks", label: "Math block (LaTeX)", hint: "$$", icon: "Σ", keywords: "math latex formula equation tex", block: true, trailingLine: true, insert: () => ({ text: "$$\n\n$$", cursorOffset: 3 }) },
  { id: "divider", category: "Blocks", label: "Divider", hint: "---", icon: "—", keywords: "divider hr line separator", block: true, insert: () => ({ text: "---\n" }) },
  { id: "table", category: "Blocks", label: "Markdown table", hint: "| col |", icon: "⊞", keywords: "table grid markdown", block: true, insert: () => ({ text: "| Column 1 | Column 2 |\n| :--- | :--- |\n|  |  |", cursorOffset: 2 }) },
  { id: "footnote", category: "Blocks", label: "Footnote", hint: "[^1]", icon: "¹", keywords: "footnote reference note citation", insert: () => ({ text: "[^1]\n\n[^1]: " }) },
  { id: "comment", category: "Blocks", label: "Hidden comment", hint: "%%", icon: "◌", keywords: "comment hidden author note", insert: () => ({ text: "%%  %%", cursorOffset: 3 }) },
  { id: "today", category: "Blocks", label: "Today's date", get hint() { return todayIso(); }, icon: "◷", keywords: "today date now", insert: () => ({ text: todayIso() }) },
  { id: "time", category: "Blocks", label: "Current time", get hint() { return currentTimeFormatted(); }, icon: "◷", keywords: "time clock now hour minute timestamp", insert: () => ({ text: currentTimeFormatted() }) },
];

/**
 * Filter and rank slash commands so exact/prefix matches on core writing blocks
 * always outrank broad substring keyword matches (e.g. `/todo`, `/task`, `/im`, `/co`, `/b`).
 */
export function rankSlashCommands(
  all: SlashCommandItem[],
  rawQuery: string,
): SlashCommandItem[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return all;
  const queryWantsAi = q.startsWith("ai");
  const scored: Array<{ cmd: SlashCommandItem; score: number; idx: number }> = [];
  for (let i = 0; i < all.length; i++) {
    const c = all[i];
    const idLow = c.id.toLowerCase();
    const labelLow = c.label.toLowerCase();
    const kwLow = c.keywords.toLowerCase();
    const catLow = c.category.toLowerCase();
    let tier = -1;
    if (idLow === q || labelLow === q) {
      tier = 0;
    } else if (idLow.startsWith(q)) {
      tier = 1;
    } else if (labelLow.startsWith(q)) {
      tier = 2;
    } else if (labelLow.split(/[\s:/-]+/).some((w) => w.startsWith(q))) {
      tier = 3;
    } else {
      const kwWords = kwLow.split(/\s+/);
      if (kwWords.some((w) => w === q)) {
        tier = 4;
      } else if (kwWords.some((w) => w.startsWith(q))) {
        tier = 5;
      } else if (labelLow.includes(q)) {
        tier = 6;
      } else if (kwLow.includes(q)) {
        tier = 7;
      } else if (catLow.includes(q)) {
        tier = 8;
      }
    }
    if (tier < 0) continue;
    const aiPenalty = c.category === "AI" && !queryWantsAi ? 10 : 0;
    scored.push({ cmd: c, score: tier + aiPenalty, idx: i });
  }
  scored.sort((a, b) => a.score - b.score || a.idx - b.idx);
  return scored.map((s) => s.cmd);
}
