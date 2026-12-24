// Lightweight page comments / discussion threads stored in internal `_comments_json` prop.
// Syncs transparently across local vaults, server vaults, and E2EE relay without schema changes.

import type { PropValue } from "./api";

export const PAGE_COMMENTS_PROP_KEY = "_comments_json";
export const OPEN_INLINE_COMMENT_EVENT = "trackr:open-inline-comment";

export interface OpenInlineCommentDetail {
  nodeId: number;
  commentId?: string;
  quote?: string;
}

export interface PageCommentReply {
  id: string;
  author: string;
  text: string;
  createdAt: string;
}

export interface PageComment {
  id: string;
  author: string;
  text: string;
  createdAt: string;
  resolved?: boolean;
  /** Optional selected text excerpt this comment is anchored to (Notion-style inline comment). */
  quote?: string;
  replies?: PageCommentReply[];
}

export function parsePageComments(raw: PropValue | undefined): PageComment[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: PageComment[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : "";
      const text = typeof rec.text === "string" ? rec.text.trim() : "";
      if (!id || !text) continue;
      const quote = typeof rec.quote === "string" && rec.quote.trim() ? rec.quote.trim() : undefined;
      const replies: PageCommentReply[] = [];
      if (Array.isArray(rec.replies)) {
        for (const r of rec.replies) {
          if (!r || typeof r !== "object") continue;
          const rr = r as Record<string, unknown>;
          const rid = typeof rr.id === "string" && rr.id.trim() ? rr.id.trim() : "";
          const rtext = typeof rr.text === "string" ? rr.text.trim() : "";
          if (!rid || !rtext) continue;
          replies.push({
            id: rid,
            author: typeof rr.author === "string" && rr.author.trim() ? rr.author.trim() : "You",
            text: rtext,
            createdAt: typeof rr.createdAt === "string" ? rr.createdAt : "",
          });
        }
      }
      out.push({
        id,
        author: typeof rec.author === "string" && rec.author.trim() ? rec.author.trim() : "You",
        text,
        createdAt: typeof rec.createdAt === "string" ? rec.createdAt : "",
        resolved: rec.resolved === true,
        ...(quote ? { quote } : {}),
        ...(replies.length > 0 ? { replies } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function serializePageComments(comments: readonly PageComment[]): string {
  if (comments.length === 0) return "";
  return JSON.stringify(comments);
}

export function addPageComment(
  existing: readonly PageComment[],
  author: string,
  rawText: string,
  nowIso = new Date().toISOString(),
  opts?: { quote?: string },
): PageComment[] {
  const text = rawText.trim();
  if (!text) return [...existing];
  const id = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const quote = opts?.quote?.trim();
  return [
    ...existing,
    {
      id,
      author: author.trim() || "You",
      text,
      createdAt: nowIso,
      resolved: false,
      ...(quote ? { quote: quote.slice(0, 240) } : {}),
    },
  ];
}

export function addPageCommentReply(
  existing: readonly PageComment[],
  parentId: string,
  author: string,
  rawText: string,
  nowIso = new Date().toISOString(),
): PageComment[] {
  const text = rawText.trim();
  if (!text) return [...existing];
  const rid = `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  return existing.map((c) => {
    if (c.id !== parentId) return c;
    return {
      ...c,
      replies: [
        ...(c.replies ?? []),
        { id: rid, author: author.trim() || "You", text, createdAt: nowIso },
      ],
    };
  });
}

export function toggleResolvePageComment(
  existing: readonly PageComment[],
  id: string,
): PageComment[] {
  return existing.map((c) => (c.id === id ? { ...c, resolved: !c.resolved } : c));
}

export function deletePageComment(
  existing: readonly PageComment[],
  id: string,
): PageComment[] {
  return existing.filter((c) => c.id !== id);
}

export function formatCommentTime(iso: string): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 16);
  const diffMin = Math.round((Date.now() - dt.getTime()) / 60_000);
  if (diffMin >= 0 && diffMin < 1) return "just now";
  if (diffMin >= 1 && diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr >= 1 && diffHr < 24) return `${diffHr}h ago`;
  return dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
