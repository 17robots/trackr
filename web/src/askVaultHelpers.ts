import type { AiChatMessage, AiProvidersResponse } from "./api";

export interface AskVaultTurnLike {
  role: "user" | "assistant";
  content: string;
  error?: string;
}

/**
 * Validates a saved AI connection name against the latest workspace provider list.
 * Falls back to default_connection (if valid) or the first available connection.
 */
export function resolveSelectedAiConnection(
  current: string,
  res: Pick<AiProvidersResponse, "default_connection" | "connections">,
): string {
  const conns = res.connections ?? [];
  if (conns.length === 0) return "";
  if (current && conns.some((c) => c.name === current)) return current;
  if (res.default_connection && conns.some((c) => c.name === res.default_connection)) {
    return res.default_connection;
  }
  return conns[0].name;
}

/**
 * Builds clean alternating user/assistant history for follow-up Ask Vault requests.
 * Drops any assistant error turn AND its immediately preceding user turn so
 * Anthropic/Gemini never receive consecutive "user" turns.
 */
export function buildAskVaultHistory(
  turns: ReadonlyArray<AskVaultTurnLike>,
  limit = 8,
): AiChatMessage[] {
  const cleaned: AiChatMessage[] = [];
  for (const t of turns) {
    if (t.error) {
      if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === "user") {
        cleaned.pop();
      }
      continue;
    }
    const content = t.content.trim();
    if (!content) {
      if (t.role === "assistant" && cleaned.length > 0 && cleaned[cleaned.length - 1].role === "user") {
        cleaned.pop();
      }
      continue;
    }
    if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === t.role) {
      if (t.role === "user") {
        cleaned[cleaned.length - 1] = { role: "user", content };
      }
      continue;
    }
    cleaned.push({ role: t.role, content });
  }
  // Never end history on an orphaned user turn because the new question is appended as "user".
  while (cleaned.length > 0 && cleaned[cleaned.length - 1].role === "user") {
    cleaned.pop();
  }
  const sliced = cleaned.slice(-limit);
  while (sliced.length > 0 && sliced[0].role === "assistant") {
    sliced.shift();
  }
  return sliced;
}

export type AskInlineToken =
  | { kind: "text"; value: string }
  | { kind: "code"; value: string }
  | { kind: "wikilink"; label: string; target: string }
  | { kind: "link"; label: string; href: string }
  | { kind: "bold"; children: AskInlineToken[] }
  | { kind: "italic"; children: AskInlineToken[] }
  | { kind: "boldItalic"; children: AskInlineToken[] }
  | { kind: "strike"; children: AskInlineToken[] };

export type AskMarkdownBlock =
  | { kind: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { kind: "code"; lang: string; code: string }
  | { kind: "blockquote"; text: string }
  | { kind: "ul"; items: Array<{ text: string; checked?: boolean }> }
  | { kind: "ol"; start: number; items: string[] }
  | { kind: "hr" }
  | { kind: "paragraph"; text: string };

function isSafeExternalUrl(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  return s.startsWith("https://") || s.startsWith("http://") || s.startsWith("mailto:");
}

/** Parses inline Markdown (code, [[wikilinks]], links, bold, italic, strikethrough). */
export function parseAskVaultInline(text: string): AskInlineToken[] {
  const out: AskInlineToken[] = [];
  const tokenRe =
    /`([^`]+)`|\[\[([^\[\]|]+)(?:\|([^\[\]]+))?\]\]|\[([^\]]+)\]\(([^)\s]+)\)|\*\*\*([\s\S]+?)\*\*\*|\*\*([\s\S]+?)\*\*|~~([\s\S]+?)~~|\*([^*\n]+)\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) {
      out.push({ kind: "text", value: text.slice(last, m.index) });
    }
    if (m[1] !== undefined) {
      out.push({ kind: "code", value: m[1] });
    } else if (m[2] !== undefined) {
      const target = m[2].trim();
      const label = (m[3] ?? target).trim();
      out.push({ kind: "wikilink", label, target });
    } else if (m[4] !== undefined && m[5] !== undefined) {
      const href = m[5].trim();
      if (isSafeExternalUrl(href)) {
        out.push({ kind: "link", label: m[4], href });
      } else {
        out.push({ kind: "text", value: m[0] });
      }
    } else if (m[6] !== undefined) {
      out.push({ kind: "boldItalic", children: parseAskVaultInline(m[6]) });
    } else if (m[7] !== undefined) {
      out.push({ kind: "bold", children: parseAskVaultInline(m[7]) });
    } else if (m[8] !== undefined) {
      out.push({ kind: "strike", children: parseAskVaultInline(m[8]) });
    } else if (m[9] !== undefined) {
      out.push({ kind: "italic", children: parseAskVaultInline(m[9]) });
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) {
    out.push({ kind: "text", value: text.slice(last) });
  }
  return out;
}

/** Parses block-level Markdown for Ask Vault answers without HTML injection. */
export function parseAskVaultMarkdown(md: string): AskMarkdownBlock[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const blocks: AskMarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const lang = fenceMatch[2].trim();
      const codeLines: string[] = [];
      i++;
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ kind: "code", lang, code: codeLines.join("\n") });
      continue;
    }

    const headingMatch = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = Math.min(6, Math.max(1, headingMatch[1].length)) as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ kind: "heading", level, text: headingMatch[2].trim() });
      i++;
      continue;
    }

    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push({ kind: "hr" });
      i++;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      blocks.push({ kind: "blockquote", text: quoteLines.join("\n") });
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: Array<{ text: string; checked?: boolean }> = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const rawItem = lines[i].replace(/^\s*[-*+]\s+/, "");
        const taskMatch = rawItem.match(/^\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          items.push({ text: taskMatch[2], checked: taskMatch[1].toLowerCase() === "x" });
        } else {
          items.push({ text: rawItem });
        }
        i++;
      }
      blocks.push({ kind: "ul", items });
      continue;
    }

    const olFirst = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (olFirst) {
      const start = Number(olFirst[1]) || 1;
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*\d+[.)]\s+(.*)$/);
        if (!m) break;
        items.push(m[1]);
        i++;
      }
      blocks.push({ kind: "ol", start, items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (
        !cur.trim() ||
        /^\s*(`{3,}|~{3,})/.test(cur) ||
        /^\s*#{1,6}\s+/.test(cur) ||
        /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(cur) ||
        /^\s*>\s?/.test(cur) ||
        /^\s*[-*+]\s+/.test(cur) ||
        /^\s*\d+[.)]\s+/.test(cur)
      ) {
        break;
      }
      paraLines.push(cur);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: "paragraph", text: paraLines.join("\n") });
    }
  }

  return blocks;
}
