import { todayIso } from "../dates";

// Built-in `/` menu entries. The editor appends embed, media and template items.

export type SlashCategory = "Text" | "Lists" | "Blocks" | "Media" | "Templates";

export interface SlashCommandItem {
  id: string;
  category: SlashCategory;
  label: string;
  hint: string;
  icon: string;
  keywords: string;
  insert: () => { text: string; cursorOffset?: number };
  action?: () => void;
}

export const BASE_SLASH_COMMANDS: SlashCommandItem[] = [
  { id: "h1", category: "Text", label: "Heading 1", hint: "#", icon: "H1", keywords: "h1 heading title big", insert: () => ({ text: "# " }) },
  { id: "h2", category: "Text", label: "Heading 2", hint: "##", icon: "H2", keywords: "h2 heading section", insert: () => ({ text: "## " }) },
  { id: "h3", category: "Text", label: "Heading 3", hint: "###", icon: "H3", keywords: "h3 heading sub", insert: () => ({ text: "### " }) },
  { id: "todo", category: "Lists", label: "To-do list", hint: "- [ ]", icon: "✓", keywords: "todo task check checkbox", insert: () => ({ text: "- [ ] " }) },
  { id: "bullet", category: "Lists", label: "Bulleted list", hint: "-", icon: "•", keywords: "bullet list ul", insert: () => ({ text: "- " }) },
  { id: "numbered", category: "Lists", label: "Numbered list", hint: "1.", icon: "1.", keywords: "number ordered list ol", insert: () => ({ text: "1. " }) },
  { id: "quote", category: "Blocks", label: "Quote", hint: ">", icon: "❝", keywords: "quote blockquote", insert: () => ({ text: "> " }) },
  { id: "callout", category: "Blocks", label: "Callout", hint: "[!note]", icon: "◈", keywords: "callout note tip info", insert: () => ({ text: "> [!note]\n> " }) },
  { id: "callout-fold", category: "Blocks", label: "Collapsible callout", hint: "[!note]-", icon: "▸", keywords: "callout fold collapse toggle spoiler", insert: () => ({ text: "> [!note]- Details\n> " }) },
  { id: "code", category: "Blocks", label: "Code block", hint: "```", icon: "</>", keywords: "code snippet fence", insert: () => ({ text: "```\n\n```", cursorOffset: 4 }) },
  { id: "mermaid", category: "Blocks", label: "Mermaid diagram", hint: "```mermaid", icon: "⬡", keywords: "mermaid diagram flowchart sequence pie graph chart", insert: () => ({ text: "```mermaid\nflowchart TD\n  A[Start] --> B[Done]\n```", cursorOffset: 24 }) },
  { id: "math", category: "Blocks", label: "Math block (LaTeX)", hint: "$$", icon: "Σ", keywords: "math latex formula equation tex", insert: () => ({ text: "$$\n\n$$", cursorOffset: 3 }) },
  { id: "divider", category: "Blocks", label: "Divider", hint: "---", icon: "—", keywords: "divider hr line separator", insert: () => ({ text: "---\n" }) },
  { id: "table", category: "Blocks", label: "Table", hint: "| col |", icon: "⊞", keywords: "table grid", insert: () => ({ text: "| Column 1 | Column 2 |\n| :--- | :--- |\n|  |  |", cursorOffset: 2 }) },
  { id: "footnote", category: "Blocks", label: "Footnote", hint: "[^1]", icon: "¹", keywords: "footnote reference note citation", insert: () => ({ text: "[^1]\n\n[^1]: ", cursorOffset: 4 }) },
  { id: "comment", category: "Blocks", label: "Hidden comment", hint: "%%", icon: "◌", keywords: "comment hidden author note", insert: () => ({ text: "%%  %%", cursorOffset: 3 }) },
  { id: "today", category: "Blocks", label: "Today's date", hint: todayIso(), icon: "◷", keywords: "today date now", insert: () => ({ text: todayIso() }) },
];
