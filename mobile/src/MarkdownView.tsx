import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { authenticatedImageSource, openSafeExternalUrl } from "./api";
import {
  fetchMobileUnfurl,
  getCachedUnfurl,
  resolveMobileExternalEmbed,
  type MobileExternalEmbedInfo,
  type UnfurlResult,
} from "./externalEmbeds";
import {
  IconCheck,
  IconCheckSquare,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconExternalLink,
  IconSquare,
  IconX,
} from "./Icons";
import {
  CalloutBlock,
  formatLatexMath,
  MathBlock,
  MermaidBlock,
  TransclusionCard,
} from "./RichMarkdownExtras";
import { useTheme } from "./theme";
import {
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  parseNodeAliases,
  type SavedServer,
  type TrackrNode,
} from "./types";

type ListItem = {
  lineIndex: number;
  depth: number;
  marker: string;
  text: string;
  task?: { checked: boolean };
};

export type MdBlock =
  | { type: "code"; lang?: string; text: string; startLine?: number; endLine?: number }
  | { type: "math"; latex: string; startLine?: number; endLine?: number }
  | { type: "transclusion"; target: string; startLine?: number; endLine?: number }
  | { type: "toggle"; summary: string; body: string; defaultOpen: boolean; startLine?: number; endLine?: number }
  | { type: "toc"; startLine?: number; endLine?: number }
  | { type: "table"; headers: string[]; rows: string[][]; startLine?: number; endLine?: number }
  | { type: "heading"; level: number; text: string; slug: string; startLine?: number; endLine?: number }
  | { type: "callout"; kind: string; title: string; text: string; collapsible: boolean; defaultCollapsed: boolean; startLine?: number; endLine?: number }
  | { type: "quote"; text: string; startLine?: number; endLine?: number }
  | { type: "hr"; startLine?: number; endLine?: number }
  | { type: "list"; items: ListItem[]; startLine?: number; endLine?: number }
  | { type: "externalEmbed"; embed: MobileExternalEmbedInfo; startLine?: number; endLine?: number }
  | { type: "image"; alt: string; url: string; startLine?: number; endLine?: number }
  | { type: "embed"; blockId: number }
  | { type: "paragraph"; text: string; startLine?: number; endLine?: number };

const MOBILE_TEXT_COLORS: Record<string, string> = {
  gray: "#9b9a97",
  brown: "#b58367",
  orange: "#e29248",
  yellow: "#d9b44a",
  green: "#67b279",
  blue: "#6fa3e6",
  purple: "#a78bfa",
  pink: "#e278a8",
  red: "#e06c75",
};

const MOBILE_BG_COLORS: Record<string, string> = {
  gray: "rgba(155, 154, 151, 0.22)",
  brown: "rgba(181, 131, 103, 0.24)",
  orange: "rgba(226, 146, 72, 0.24)",
  yellow: "rgba(217, 180, 74, 0.28)",
  green: "rgba(103, 178, 121, 0.24)",
  blue: "rgba(111, 163, 230, 0.24)",
  purple: "rgba(167, 139, 250, 0.24)",
  pink: "rgba(226, 120, 168, 0.24)",
  red: "rgba(224, 108, 117, 0.24)",
};

const IMG_LINE_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/;
const TRANSCLUSION_LINE_RE = /^!\[\[([^\]]+)\]\]\s*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const EMBED_LINE_RE = /^:::trackr-embed\s+(\d+):::$/;
const ROW_LINE_RE = /^:::trackr-row\s+(.+?)(:::)?$/;
const TASK_RE = /^\[([ xX])\]\s+(.*)$/;
/** Matches all Obsidian callout types & aliases (and custom `[!word]` callouts), plus optional +/- fold marker. */
export const CALLOUT_RE = /^\[!([a-zA-Z0-9_-]+)\]([+-])?(?:\s+(.*))?$/;
const FOOTNOTE_DEF_RE = /^\[\^([^\]]+)\]:\s*(.*)$/;

interface ResolvedLinkCacheEntry {
  ids: number[];
  titles: string[];
  aliasRaw: unknown[];
  excluded: Uint8Array;
  set: Set<string>;
}

const EMPTY_RESOLVED_LINK_SET = new Set<string>();
const resolvedLinkSetByArrayRef = new WeakMap<TrackrNode[], Set<string>>();
let lastResolvedLinkCache: ResolvedLinkCacheEntry | null = null;

function rawAliasProp(n: TrackrNode): unknown {
  const p = n.props;
  if (!p) return undefined;
  return p.aliases ?? p.alias ?? p.Aliases ?? p.Alias;
}

function sameAliasValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }
  return false;
}

function matchesResolvedLinkCache(
  allNodes: TrackrNode[],
  cache: ResolvedLinkCacheEntry,
): boolean {
  const len = allNodes.length;
  if (len !== cache.ids.length) return false;
  for (let i = 0; i < len; i += 1) {
    const n = allNodes[i];
    if (n.id !== cache.ids[i]) return false;
    if ((n.title || "") !== cache.titles[i]) return false;
    const excl = isTrashedNode(n) || isTemplateNode(n) || isBackingList(n) ? 1 : 0;
    if (excl !== cache.excluded[i]) return false;
    if (!sameAliasValue(rawAliasProp(n), cache.aliasRaw[i])) return false;
  }
  return true;
}

/**
 * Builds a lowercase lookup set of all resolvable note titles, IDs, and aliases.
 * Memoized structurally by node IDs, titles, aliases, and exclusion flags (ignoring
 * `body_md` / `updated_at` changes) so body autosaves reuse the exact same Set instance.
 */
export function buildResolvedLinkSet(allNodes?: TrackrNode[]): Set<string> {
  if (!allNodes || allNodes.length === 0) return EMPTY_RESOLVED_LINK_SET;

  const arrayHit = resolvedLinkSetByArrayRef.get(allNodes);
  if (arrayHit) return arrayHit;

  if (lastResolvedLinkCache && matchesResolvedLinkCache(allNodes, lastResolvedLinkCache)) {
    resolvedLinkSetByArrayRef.set(allNodes, lastResolvedLinkCache.set);
    return lastResolvedLinkCache.set;
  }

  const len = allNodes.length;
  const ids = new Array<number>(len);
  const titles = new Array<string>(len);
  const aliasRaw = new Array<unknown>(len);
  const excluded = new Uint8Array(len);
  const set = new Set<string>();

  for (let i = 0; i < len; i += 1) {
    const n = allNodes[i];
    const title = n.title || "";
    const excl = isTrashedNode(n) || isTemplateNode(n) || isBackingList(n);
    ids[i] = n.id;
    titles[i] = title;
    aliasRaw[i] = rawAliasProp(n);
    excluded[i] = excl ? 1 : 0;
    if (excl) continue;
    const t = title.trim().toLowerCase();
    if (t) set.add(t);
    set.add(String(n.id));
    for (const al of parseNodeAliases(n)) {
      const k = al.trim().toLowerCase();
      if (k) set.add(k);
    }
  }

  lastResolvedLinkCache = { ids, titles, aliasRaw, excluded, set };
  resolvedLinkSetByArrayRef.set(allNodes, set);
  return set;
}

/** Checks whether a `[[wikilink]]` target resolves to an existing note (by title, alias, or numeric id). */
export function isWikilinkResolved(target: string, resolvedSet: Set<string>): boolean {
  const trimmed = (target || "").trim();
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("^")) return true;
  const pagePart = trimmed.split("#")[0].split("^")[0].trim().toLowerCase();
  if (!pagePart) return true;
  return resolvedSet.has(pagePart);
}

/** Computes visible block indices and which heading indices own collapsible following blocks. */
export function computeHeadingFoldState(
  blocks: MdBlock[],
  collapsedHeadings: Record<number, boolean>,
): { visibleIndices: Set<number>; foldableHeadings: Set<number> } {
  const visibleIndices = new Set<number>();
  const foldableHeadings = new Set<number>();

  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    if (b.type === "heading") {
      const next = blocks[i + 1];
      if (next && !(next.type === "heading" && next.level <= b.level)) {
        foldableHeadings.add(i);
      }
    }
  }

  let hiddenUntilLevel: number | null = null;
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    if (b.type === "heading") {
      if (hiddenUntilLevel !== null && b.level <= hiddenUntilLevel) {
        hiddenUntilLevel = null;
      }
      if (hiddenUntilLevel !== null) continue;
      visibleIndices.add(i);
      if (collapsedHeadings[i]) {
        hiddenUntilLevel = b.level;
      }
    } else if (hiddenUntilLevel === null) {
      visibleIndices.add(i);
    }
  }

  return { visibleIndices, foldableHeadings };
}

export function slugifyHeading(text: string): string {
  return (text || "")
    .toLowerCase()
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => (a || t).trim())
    .replace(/[*_~`]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

function stripObsidianComments(raw: string): string {
  // Strip %% ... %% comments outside fenced code blocks
  const lines = (raw || "").replace(/\r\n/g, "\n").split("\n");
  let inFence = false;
  let inBlockComment = false;
  const out: string[] = [];
  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    let cur = line;
    if (inBlockComment) {
      const endIdx = cur.indexOf("%%");
      if (endIdx < 0) {
        out.push("");
        continue;
      }
      inBlockComment = false;
      cur = cur.slice(endIdx + 2);
    }
    // Remove inline %%...%% pairs on the same line
    cur = cur.replace(/%%[^%\n]*%%/g, "");
    const openIdx = cur.indexOf("%%");
    if (openIdx >= 0) {
      cur = cur.slice(0, openIdx);
      inBlockComment = true;
    }
    out.push(cur);
  }
  return out.join("\n");
}

function parseTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) {
    let bs = 0;
    for (let j = s.length - 2; j >= 0 && s[j] === "\\"; j -= 1) bs += 1;
    if (bs % 2 === 0) s = s.slice(0, -1);
  }
  const cells: string[] = [];
  let cur = "";
  let inWikilink = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length && s[i + 1] === "|") {
      cur += "|";
      i += 1;
      continue;
    }
    if (!inWikilink && ch === "[" && s[i + 1] === "[" && s.indexOf("]]", i + 2) !== -1) {
      inWikilink = true;
      cur += "[[";
      i += 1;
      continue;
    }
    if (inWikilink && ch === "]" && s[i + 1] === "]") {
      inWikilink = false;
      cur += "]]";
      i += 1;
      continue;
    }
    if (ch === "|" && !inWikilink) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function extractRowBlockIds(spec: string): number[] {
  const ids: number[] = [];
  for (const col of spec.trim().split(/\s+/)) {
    const colon = col.indexOf(":");
    const itemsPart = colon >= 0 ? col.slice(colon + 1) : col;
    for (const token of itemsPart.split(",")) {
      const n = Number(token.trim());
      if (Number.isInteger(n) && n > 0) ids.push(n);
    }
  }
  return ids;
}

export function parseBlocksAndFootnotes(raw: string): {
  blocks: MdBlock[];
  footnotes: { id: string; text: string }[];
} {
  const blocks: MdBlock[] = [];
  const footnotes: { id: string; text: string }[] = [];
  const normalized = stripObsidianComments(raw || "");
  const lines = normalized.split("\n");
  let i = 0;

  while (i < lines.length) {
    const startI = i;
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Footnote definition: [^1]: Footnote text
    const fnMatch = FOOTNOTE_DEF_RE.exec(trimmed);
    if (fnMatch) {
      footnotes.push({ id: fnMatch[1].trim(), text: fnMatch[2].trim() });
      i += 1;
      continue;
    }

    // Trackr single embed directive: :::trackr-embed 12:::
    const embedMatch = EMBED_LINE_RE.exec(trimmed);
    if (embedMatch) {
      blocks.push({ type: "embed", blockId: Number(embedMatch[1]) });
      i += 1;
      continue;
    }

    // Trackr row directive: :::trackr-row 6:12 6:text::: or open multi-line row
    const rowMatch = ROW_LINE_RE.exec(trimmed);
    if (rowMatch) {
      for (const bid of extractRowBlockIds(rowMatch[1])) {
        blocks.push({ type: "embed", blockId: bid });
      }
      i += 1;
      continue;
    }

    // Ignore row separator / close lines inside open Trackr rows
    if (trimmed === ":::trackr-text:::" || trimmed === ":::") {
      i += 1;
      continue;
    }

    // Fenced code blocks
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim().toLowerCase();
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", lang, text: buf.join("\n") });
      continue;
    }

    // Display math block: $$...$$
    if (trimmed.startsWith("$$")) {
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        blocks.push({ type: "math", latex: trimmed.slice(2, -2).trim() });
        i += 1;
        continue;
      }
      const buf: string[] = [];
      const firstRest = trimmed.slice(2).trim();
      if (firstRest) buf.push(firstRest);
      i += 1;
      while (i < lines.length && !lines[i].trim().endsWith("$$")) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        const lastRest = lines[i].trim().slice(0, -2).trim();
        if (lastRest) buf.push(lastRest);
        i += 1;
      }
      blocks.push({ type: "math", latex: buf.join("\n").trim() });
      continue;
    }

    // Standalone ![[Page]] transclusion line
    const transMatch = TRANSCLUSION_LINE_RE.exec(trimmed);
    if (transMatch) {
      blocks.push({ type: "transclusion", target: transMatch[1].trim(), startLine: startI, endLine: startI });
      i += 1;
      continue;
    }

    // Inline Table of Contents (`[[_TOC_]]` or `[TOC]`)
    if (/^(?:\[\[_TOC_\]\]|\[TOC\])$/i.test(trimmed)) {
      blocks.push({ type: "toc", startLine: startI, endLine: startI });
      i += 1;
      continue;
    }

    // Lightweight Notion-style Toggle (`<details [open]><summary>...</summary>...</details>`)
    if (/^<details(?:\s+open)?>/i.test(trimmed)) {
      const defaultOpen = /\bopen\b/i.test(trimmed);
      let summary = "Toggle";
      const bodyLines: string[] = [];
      const inlineSum = trimmed.match(/<summary>([\s\S]*?)<\/summary>/i);
      if (inlineSum) summary = inlineSum[1].trim() || "Toggle";
      if (/<\/details>\s*$/i.test(trimmed)) {
        const inner = trimmed
          .replace(/^<details[^>]*>/i, "")
          .replace(/<summary>[\s\S]*?<\/summary>/i, "")
          .replace(/<\/details>\s*$/i, "")
          .trim();
        if (inner) bodyLines.push(inner);
        blocks.push({
          type: "toggle",
          summary,
          body: bodyLines.join("\n"),
          defaultOpen,
          startLine: startI,
          endLine: startI,
        });
        i += 1;
        continue;
      }
      i += 1;
      let toggleDepth = 1;
      let bodyStartLine = i;
      while (i < lines.length && toggleDepth > 0) {
        const cur = lines[i].trim();
        if (/^<details(?:\s+open)?\s*>/i.test(cur) && !/<\/details>\s*$/i.test(cur)) {
          toggleDepth += 1;
          bodyLines.push(lines[i]);
          i += 1;
          continue;
        }
        if (/^<\/details>\s*$/i.test(cur)) {
          toggleDepth -= 1;
          if (toggleDepth === 0) break;
          bodyLines.push(lines[i]);
          i += 1;
          continue;
        }
        const sm = toggleDepth === 1 ? cur.match(/^<summary>([\s\S]*?)<\/summary>$/i) : null;
        if (sm && bodyLines.length === 0) {
          summary = sm[1].trim() || "Toggle";
          bodyStartLine = i + 1;
        } else {
          bodyLines.push(lines[i]);
        }
        i += 1;
      }
      const endLine = Math.min(lines.length - 1, i);
      if (i < lines.length) i += 1;
      let firstNonEmptyOffset = 0;
      while (firstNonEmptyOffset < bodyLines.length && !bodyLines[firstNonEmptyOffset].trim()) {
        firstNonEmptyOffset += 1;
      }
      blocks.push({
        type: "toggle",
        summary,
        body: bodyLines.join("\n").trim(),
        defaultOpen,
        startLine: startI,
        endLine,
        bodyStartLine: bodyStartLine + firstNonEmptyOffset,
      } as MdBlock);
      continue;
    }

    // Standalone image or external embed / bookmark line
    const imgMatch = IMG_LINE_RE.exec(trimmed);
    if (imgMatch) {
      const alt = imgMatch[1] || "";
      const url = imgMatch[2];
      const ext = resolveMobileExternalEmbed(url, alt);
      if (ext) {
        blocks.push({ type: "externalEmbed", embed: ext, startLine: startI, endLine: startI });
      } else {
        blocks.push({ type: "image", alt: alt || "Image", url, startLine: startI, endLine: startI });
      }
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // Headings (H1–H6)
    const hMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (hMatch) {
      blocks.push({
        type: "heading",
        level: hMatch[1].length,
        text: hMatch[2],
        slug: slugifyHeading(hMatch[2]),
        startLine: startI,
        endLine: startI,
      });
      i += 1;
      continue;
    }

    // GFM Table
    if (trimmed.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const headers = parseTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (
        i < lines.length &&
        lines[i].trim().includes("|") &&
        !lines[i].trimStart().startsWith("```")
      ) {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Blockquote / Callout (supports [!note]- collapsed and [!note]+ expanded)
    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const first = qLines[0] ?? "";
      const cMatch = CALLOUT_RE.exec(first.trim());
      if (cMatch) {
        const kind = cMatch[1].toLowerCase();
        const foldFlag = cMatch[2];
        const title = (cMatch[3] || "").trim();
        blocks.push({
          type: "callout",
          kind,
          title,
          text: qLines.slice(1).join("\n").trim(),
          collapsible: foldFlag === "-" || foldFlag === "+" || true,
          defaultCollapsed: foldFlag === "-",
        });
      } else {
        blocks.push({ type: "quote", text: qLines.join("\n") });
      }
      continue;
    }

    // Bullet / Ordered / Task list
    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const rawItems: Array<{
        lineIndex: number;
        indentCols: number;
        rawMarker: string;
        text: string;
        task?: { checked: boolean };
      }> = [];
      while (
        i < lines.length &&
        (/^\s*[-*+]\s+/.test(lines[i]) || /^\s*\d+[.)]\s+/.test(lines[i]))
      ) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (m) {
          const indentCols = m[1].replace(/\t/g, "  ").length;
          let itemText = m[3];
          let task: { checked: boolean } | undefined;
          const tm = TASK_RE.exec(itemText);
          if (tm) {
            task = { checked: tm[1].toLowerCase() === "x" };
            itemText = tm[2];
          }
          rawItems.push({
            lineIndex: i,
            indentCols,
            rawMarker: m[2],
            text: itemText,
            task,
          });
        }
        i += 1;
      }
      const baseIndent = rawItems.reduce(
        (min, it) => Math.min(min, it.indentCols),
        rawItems[0]?.indentCols ?? 0,
      );
      const items: ListItem[] = rawItems.map((it) => {
        const relCols = Math.max(0, it.indentCols - baseIndent);
        const depth = Math.min(4, Math.floor(relCols / 2));
        const isOrdered = /^\d+[.)]$/.test(it.rawMarker);
        const marker = isOrdered ? it.rawMarker : depth === 0 ? "•" : depth === 1 ? "◦" : "▪";
        return {
          lineIndex: it.lineIndex,
          depth,
          marker,
          text: it.text,
          task: it.task,
        };
      });
      blocks.push({ type: "list", items, startLine: startI, endLine: Math.max(startI, i - 1) });
      continue;
    }

    // Paragraph (MOB-BUG-10: break on $$ math blocks, ![[Transclusions]], and [^footnotes])
    const pBuf: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const ct = cur.trim();
      if (!ct) break;
      if (ct.startsWith("```")) break;
      if (ct.startsWith("$$") || TRANSCLUSION_LINE_RE.test(ct)) break;
      if (/^(?:\[\[_TOC_\]\]|\[TOC\])$/i.test(ct) || /^<details(?:\s+open)?>/i.test(ct)) break;
      if (FOOTNOTE_DEF_RE.test(ct)) break;
      if (EMBED_LINE_RE.test(ct) || ROW_LINE_RE.test(ct) || ct === ":::trackr-text:::" || ct === ":::") break;
      if (IMG_LINE_RE.test(ct)) break;
      if (/^#{1,6}\s+/.test(ct)) break;
      if (/^([-*_])\1{2,}$/.test(ct)) break;
      if (ct.startsWith(">")) break;
      if (/^\s*[-*+]\s+/.test(cur) || /^\s*\d+[.)]\s+/.test(cur)) break;
      if (ct.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) break;
      pBuf.push(cur);
      i += 1;
    }
    if (i === startI) {
      pBuf.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: pBuf.join("\n"), startLine: startI, endLine: Math.max(startI, i - 1) });
  }

  return { blocks, footnotes };
}

/** Toggle a markdown task checkbox on a given 0-based line index (unordered or ordered list). */
export function toggleTaskCheckboxInMarkdown(bodyMd: string, lineIndex: number): string {
  if (!Number.isInteger(lineIndex) || lineIndex < 0) return bodyMd;
  const lines = (bodyMd || "").replace(/\r\n/g, "\n").split("\n");
  if (lineIndex >= lines.length) return bodyMd;
  const line = lines[lineIndex];
  const updated = line.replace(
    /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)/,
    (_m, pre, mark, post) => {
      const next = mark.toLowerCase() === "x" ? " " : "x";
      return `${pre}${next}${post}`;
    },
  );
  if (updated === line) return bodyMd;
  lines[lineIndex] = updated;
  return lines.join("\n");
}

const CodeBlock = memo(function CodeBlock({ lang, code }: { lang?: string; code: string }) {
  const { theme } = useTheme();
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    await Clipboard.setStringAsync(code);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <View style={[styles.codeBox, { borderColor: theme.border, backgroundColor: theme.bgCode }]}>
      <View style={[styles.codeHeader, { borderBottomColor: theme.border }]}>
        <Text style={[styles.codeLang, { color: theme.textMuted }]}>{lang || "code"}</Text>
        <Pressable
          onPress={() => void onCopy()}
          hitSlop={8}
          style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
        >
          {copied ? (
            <IconCheck size={12} color={theme.ok} />
          ) : (
            <IconCopy size={12} color={theme.textSoft} />
          )}
          <Text style={[styles.codeCopy, { color: copied ? theme.ok : theme.textSoft }]}>
            {copied ? "Copied" : "Copy"}
          </Text>
        </Pressable>
      </View>
      <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false}>
        <Text selectable style={[styles.codeText, { color: theme.text }]}>
          {code}
        </Text>
      </ScrollView>
    </View>
  );
});

const ExternalEmbedCard = memo(function ExternalEmbedCard({
  embed,
  server,
}: {
  embed: MobileExternalEmbedInfo;
  server?: SavedServer | null;
}) {
  const { theme } = useTheme();
  const [meta, setMeta] = useState<UnfurlResult | null>(() =>
    embed.kind === "bookmark" ? (getCachedUnfurl(embed.sourceUrl) ?? null) : null,
  );
  const [thumbFailed, setThumbFailed] = useState(false);

  useEffect(() => {
    if (embed.kind !== "bookmark" || !server) return;
    const cached = getCachedUnfurl(embed.sourceUrl);
    if (cached !== undefined) {
      setMeta(cached);
      return;
    }
    let alive = true;
    void fetchMobileUnfurl(server, embed.sourceUrl).then((res) => {
      if (alive && res) setMeta(res);
    });
    return () => {
      alive = false;
    };
  }, [embed.kind, embed.sourceUrl, server]);

  const handleOpen = () => {
    void Haptics.selectionAsync();
    void openSafeExternalUrl(embed.sourceUrl);
  };

  if (embed.kind === "video" && embed.thumbnailUrl && !thumbFailed) {
    return (
      <Pressable
        onPress={handleOpen}
        style={[
          styles.embedVideoCard,
          { borderColor: theme.border, backgroundColor: theme.bgCard },
        ]}
      >
        <View style={styles.embedVideoThumbWrap}>
          <Image
            source={{ uri: embed.thumbnailUrl }}
            style={styles.embedVideoThumb}
            resizeMode="cover"
            onError={() => setThumbFailed(true)}
          />
          <View style={styles.embedVideoScrim}>
            <View style={[styles.embedPlayPill, { backgroundColor: embed.accentColor }]}>
              <Text style={styles.embedPlayTriangle}>▶</Text>
            </View>
          </View>
        </View>
        <View style={styles.embedFooterRow}>
          <View style={[styles.embedProviderBadge, { backgroundColor: `${embed.accentColor}22` }]}>
            <Text style={[styles.embedProviderTxt, { color: embed.accentColor }]}>
              {embed.providerLabel}
            </Text>
          </View>
          <Text style={[styles.embedTitle, { color: theme.text }]} numberOfLines={1}>
            {embed.title}
          </Text>
          <IconExternalLink size={13} color={theme.textMuted} />
        </View>
      </Pressable>
    );
  }

  if (embed.kind === "bookmark") {
    const resolvedTitle =
      embed.hasCustomTitle || !meta?.title ? embed.title : meta.title;
    const resolvedDesc = meta?.description || "";
    const resolvedSite = meta?.site_name || embed.hostname;
    const resolvedImage = meta?.image && !thumbFailed ? meta.image : "";
    return (
      <Pressable
        onPress={handleOpen}
        style={[
          styles.bookmarkCard,
          { borderColor: theme.border, backgroundColor: theme.bgCard },
        ]}
      >
        <View style={styles.bookmarkMain}>
          <Text style={[styles.bookmarkTitle, { color: theme.text }]} numberOfLines={2}>
            {resolvedTitle}
          </Text>
          {resolvedDesc ? (
            <Text style={[styles.bookmarkDesc, { color: theme.textSoft }]} numberOfLines={2}>
              {resolvedDesc}
            </Text>
          ) : null}
          <View style={styles.bookmarkMetaRow}>
            {meta?.favicon ? (
              <Image source={{ uri: meta.favicon }} style={styles.bookmarkFavicon} />
            ) : null}
            <Text style={[styles.bookmarkHost, { color: theme.textMuted }]} numberOfLines={1}>
              {resolvedSite}
            </Text>
          </View>
        </View>
        {resolvedImage ? (
          <Image
            source={{ uri: resolvedImage }}
            style={[styles.bookmarkThumb, { borderLeftColor: theme.border }]}
            resizeMode="cover"
            onError={() => setThumbFailed(true)}
          />
        ) : (
          <View style={styles.bookmarkLinkIcon}>
            <IconExternalLink size={14} color={theme.textMuted} />
          </View>
        )}
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={handleOpen}
      style={[
        styles.providerCard,
        { borderColor: theme.border, backgroundColor: theme.bgCard },
      ]}
    >
      <View style={[styles.embedProviderBadge, { backgroundColor: `${embed.accentColor}22` }]}>
        <Text style={[styles.embedProviderTxt, { color: embed.accentColor }]}>
          {embed.providerLabel}
        </Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.embedTitle, { color: theme.text }]} numberOfLines={1}>
          {embed.title}
        </Text>
        <Text style={[styles.bookmarkHost, { color: theme.textMuted }]} numberOfLines={1}>
          {embed.hostname}
        </Text>
      </View>
      <IconExternalLink size={14} color={theme.textMuted} />
    </Pressable>
  );
});

export interface MarkdownViewProps {
  text: string;
  server?: SavedServer | null;
  allNodes?: TrackrNode[];
  currentNode?: TrackrNode | null;
  onOpenNode?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string) => void;
  onOpenTag?: (tag: string) => void;
  onJumpToHeading?: (slug: string) => void;
  onHeadingLayout?: (slug: string, y: number) => void;
  onHeadingsMeasured?: (positions: Record<string, number>) => void;
  onHydrateNode?: (nodeId: number) => Promise<TrackrNode | null>;
  onSaveSyncedBody?: (nodeId: number, nextBody: string) => Promise<void>;
  onToggleTask?: (lineIndex: number, nextChecked: boolean) => void;
  /** Optional mapping from 0-based line index in `text` to original 0-based line index in `bodyMd` (-1 for synthetic lines). */
  sourceLines?: number[];
  onRenderEmbedBlock?: (blockId: number) => React.ReactNode;
  /** Tap-in-place block editing callback (maps block start/end lines to real bodyMd lines). */
  onTapBlock?: (realStartLine: number, realEndLine: number) => void;
  pageFont?: "sans" | "serif" | "mono";
  smallText?: boolean;
  /** Internal recursion guard for nested toggle blocks. */
  _nestDepth?: number;
}

export const MarkdownView = memo(function MarkdownView({
  text,
  server,
  allNodes,
  currentNode,
  onOpenNode,
  onOpenWikilink,
  onOpenTag,
  onJumpToHeading,
  onHeadingLayout,
  onHeadingsMeasured,
  onHydrateNode,
  onSaveSyncedBody,
  onToggleTask,
  sourceLines,
  onRenderEmbedBlock,
  onTapBlock,
  pageFont,
  smallText = false,
  _nestDepth = 0,
}: MarkdownViewProps) {
  const { theme, editorFont, lineHeightMult } = useTheme();
  const effectiveFont = pageFont ?? editorFont;
  const { blocks, footnotes } = useMemo(() => parseBlocksAndFootnotes(text || ""), [text]);
  const [toggleOpenMap, setToggleOpenMap] = useState<Record<number, boolean>>({});
  const [collapsedHeadings, setCollapsedHeadings] = useState<Record<number, boolean>>({});
  const headingPositionsRef = useRef<Record<string, number>>({});
  const [zoomImage, setZoomImage] = useState<{
    source: { uri: string; headers?: Record<string, string> };
    alt: string;
  } | null>(null);

  useEffect(() => {
    headingPositionsRef.current = {};
  }, [text]);

  const resolvedLinkSet = useMemo(() => buildResolvedLinkSet(allNodes), [allNodes]);
  const hasNodeIndex = Boolean(allNodes && allNodes.length > 0);
  const { visibleIndices, foldableHeadings } = useMemo(
    () => computeHeadingFoldState(blocks, collapsedHeadings),
    [blocks, collapsedHeadings],
  );

  const fontFamilyStyle =
    effectiveFont === "serif"
      ? { fontFamily: "Georgia" as const }
      : effectiveFont === "mono"
        ? { fontFamily: "monospace" as const }
        : undefined;
  const bodyFontSize = smallText ? 13.5 : 15;
  const bodyLineHeight = Math.round(bodyFontSize * lineHeightMult);
  const bodyTextStyle = { fontSize: bodyFontSize, lineHeight: bodyLineHeight };

  const mapBlockRange = (startLine?: number, endLine?: number): [number, number] | null => {
    if (startLine === undefined || endLine === undefined) return null;
    if (!sourceLines) return [startLine, endLine];
    const rs = sourceLines[startLine];
    const re = sourceLines[endLine];
    if (typeof rs !== "number" || rs < 0 || typeof re !== "number" || re < 0) return null;
    return [rs, re];
  };

  if (blocks.length === 0 && footnotes.length === 0) return null;

  const renderInline = (input: string): React.ReactNode[] => {
    // Splits on color/bg, [[wikilink]], [label](url), [^footnote], ==highlight==, `code`, $inline math$, **bold**, ~~strike~~, *italic*, @YYYY-MM-DD, #tag
    const parts = input.split(
      /(\{c:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\}[^\n{}]+\{\/c\}|\{bg:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\}[^\n{}]+\{\/bg\}|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)|\[\^[^\]]+\]|==[^=\n]+==|`[^`]+`|(?<!\\)(?<!\$)\$(?!\$|\s)(?:[^$\n]*?[^\s$\\])\$(?!\d|\$)|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\n]+\*|(?:^|(?<=\s))@\d{4}-\d{2}-\d{2}\b|(?:^|(?<=\s))#[A-Za-z][A-Za-z0-9_/-]*)/g,
    );
    return parts.map((part, idx) => {
      if (!part) return null;

      // Live relative @YYYY-MM-DD date chip
      const dateMatch = /^@(\d{4})-(\d{2})-(\d{2})$/.exec(part);
      if (dateMatch) {
        const y = Number(dateMatch[1]);
        const mo = Number(dateMatch[2]);
        const d = Number(dateMatch[3]);
        const target = new Date(y, mo - 1, d);
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
        let label = part.slice(1);
        let chipColor = theme.textSoft;
        if (diffDays === 0) {
          label = "Today";
          chipColor = theme.accent;
        } else if (diffDays === 1) {
          label = "Tomorrow";
          chipColor = theme.warn;
        } else if (diffDays === -1) {
          label = "Yesterday";
          chipColor = theme.err;
        } else if (diffDays > 1 && diffDays <= 7) {
          label = `In ${diffDays}d`;
          chipColor = theme.warn;
        } else if (diffDays < -1 && diffDays >= -7) {
          label = `${Math.abs(diffDays)}d ago`;
          chipColor = theme.err;
        } else if (!Number.isNaN(target.getTime())) {
          label = target.toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
            ...(y === today.getFullYear() ? {} : { year: "numeric" }),
          });
          if (diffDays < 0) chipColor = theme.err;
        }
        return (
          <Text
            key={idx}
            style={{
              color: chipColor,
              backgroundColor: theme.bgElevated,
              fontWeight: "600",
              fontSize: 13,
            }}
          >
            {` 📅 ${label} `}
          </Text>
        );
      }

      // {c:color}...{/c}
      const colorMatch = /^\{c:(gray|brown|orange|yellow|green|blue|purple|pink|red)\}([\s\S]*)\{\/c\}$/.exec(part);
      if (colorMatch) {
        return (
          <Text key={idx} style={{ color: MOBILE_TEXT_COLORS[colorMatch[1]] ?? theme.text }}>
            {colorMatch[2]}
          </Text>
        );
      }

      // {bg:color}...{/bg}
      const bgMatch = /^\{bg:(gray|brown|orange|yellow|green|blue|purple|pink|red)\}([\s\S]*)\{\/bg\}$/.exec(part);
      if (bgMatch) {
        return (
          <Text
            key={idx}
            style={[
              styles.highlight,
              {
                backgroundColor: MOBILE_BG_COLORS[bgMatch[1]] ?? theme.accentBg,
                color: theme.text,
              },
            ]}
          >
            {bgMatch[2]}
          </Text>
        );
      }

      // [[target]] or [[target|alias]] or [[#heading]]
      const wikiMatch = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(part);
      if (wikiMatch) {
        const target = wikiMatch[1].trim();
        const label = (wikiMatch[2] || wikiMatch[1]).trim();
        const resolved = !hasNodeIndex || isWikilinkResolved(target, resolvedLinkSet);
        return (
          <Text
            key={idx}
            style={[
              styles.wikilink,
              resolved
                ? { color: theme.accent }
                : [styles.unresolvedWikilink, { color: theme.textMuted }],
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              if (target.startsWith("#")) {
                onJumpToHeading?.(slugifyHeading(target.slice(1)));
              } else {
                onOpenWikilink?.(target);
              }
            }}
          >
            {label}
          </Text>
        );
      }

      // [^footnote]
      const fnRefMatch = /^\[\^([^\]]+)\]$/.exec(part);
      if (fnRefMatch) {
        return (
          <Text
            key={idx}
            style={[
              styles.footnoteBadge,
              { color: theme.accent, backgroundColor: theme.accentBg },
            ]}
          >
            {`[${fnRefMatch[1]}]`}
          </Text>
        );
      }

      // [label](url)
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
      if (linkMatch) {
        const label = linkMatch[1];
        const href = linkMatch[2].trim();
        return (
          <Text
            key={idx}
            style={[styles.link, { color: theme.accent }]}
            onPress={() => {
              void Haptics.selectionAsync();
              if (href.startsWith("#")) {
                onJumpToHeading?.(slugifyHeading(href.slice(1)));
              } else if (/^(https?:|mailto:)/i.test(href)) {
                void openSafeExternalUrl(href);
              } else {
                onOpenWikilink?.(href);
              }
            }}
          >
            {label}
          </Text>
        );
      }

      // ==highlight==
      if (part.startsWith("==") && part.endsWith("==") && part.length >= 5) {
        return (
          <Text
            key={idx}
            style={[
              styles.highlight,
              {
                backgroundColor: theme.mode === "light" ? "rgba(250, 204, 21, 0.35)" : "rgba(234, 179, 8, 0.28)",
                color: theme.text,
              },
            ]}
          >
            {part.slice(2, -2)}
          </Text>
        );
      }

      // #tag
      if (/^#[A-Za-z][A-Za-z0-9_/-]*$/.test(part)) {
        return (
          <Text
            key={idx}
            style={[
              styles.tagPill,
              { color: theme.accent, backgroundColor: theme.accentBg },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenTag?.(part);
            }}
          >
            {` ${part} `}
          </Text>
        );
      }

      // $inline math$
      if (part.startsWith("$") && part.endsWith("$") && part.length >= 3) {
        return (
          <Text
            key={idx}
            style={[
              styles.inlineCode,
              { backgroundColor: theme.bgCode, color: theme.accent },
            ]}
          >
            {formatLatexMath(part.slice(1, -1))}
          </Text>
        );
      }

      // `inline code`
      if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
        return (
          <Text
            key={idx}
            style={[
              styles.inlineCode,
              { backgroundColor: theme.bgCode, color: theme.text },
            ]}
          >
            {part.slice(1, -1)}
          </Text>
        );
      }

      // **bold**
      if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
        return (
          <Text key={idx} style={[styles.bold, { color: theme.text }]}>
            {part.slice(2, -2)}
          </Text>
        );
      }

      // ~~strike~~
      if (part.startsWith("~~") && part.endsWith("~~") && part.length >= 4) {
        return (
          <Text key={idx} style={[styles.strike, { color: theme.textMuted }]}>
            {part.slice(2, -2)}
          </Text>
        );
      }

      // *italic*
      if (part.startsWith("*") && part.endsWith("*") && part.length >= 2) {
        return (
          <Text key={idx} style={styles.italic}>
            {part.slice(1, -1)}
          </Text>
        );
      }

      return <Text key={idx}>{part}</Text>;
    });
  };

  return (
    <View style={styles.root}>
      {blocks.map((block, bIdx) => {
        if (!visibleIndices.has(bIdx)) return null;
        switch (block.type) {
          case "embed": {
            const rendered = onRenderEmbedBlock?.(block.blockId);
            return rendered ? <View key={bIdx}>{rendered}</View> : null;
          }

          case "heading": {
            const baseFontSize =
              block.level === 1
                ? 22
                : block.level === 2
                  ? 18.5
                  : block.level === 3
                    ? 16
                    : block.level === 4
                      ? 14.5
                      : block.level === 5
                        ? 13.5
                        : 12.5;
            const fontSize = smallText ? Math.max(12, baseFontSize - 2) : baseFontSize;
            const range = mapBlockRange(block.startLine, block.endLine);
            const isFoldable = foldableHeadings.has(bIdx);
            const isCollapsed = Boolean(collapsedHeadings[bIdx]);
            const toggleFold = () => {
              void Haptics.selectionAsync();
              setCollapsedHeadings((prev) => ({ ...prev, [bIdx]: !prev[bIdx] }));
            };
            return (
              <View
                key={bIdx}
                style={[
                  styles.headingRow,
                  { marginTop: bIdx === 0 ? 0 : block.level >= 5 ? 8 : 12 },
                ]}
                onLayout={
                  onHeadingLayout || onHeadingsMeasured
                    ? (e) => {
                        const y = e.nativeEvent.layout.y;
                        onHeadingLayout?.(block.slug, y);
                        if (onHeadingsMeasured) {
                          headingPositionsRef.current[block.slug] = y;
                          onHeadingsMeasured({ ...headingPositionsRef.current });
                        }
                      }
                    : undefined
                }
              >
                <Pressable
                  onPress={toggleFold}
                  hitSlop={8}
                  disabled={!isFoldable}
                  accessibilityRole="button"
                  accessibilityLabel={isCollapsed ? `Expand ${block.text}` : `Collapse ${block.text}`}
                  style={[
                    styles.headingFoldBtn,
                    { opacity: isFoldable ? 0.72 : 0.16 },
                  ]}
                >
                  {isCollapsed ? (
                    <IconChevronRight size={14} color={theme.textMuted} />
                  ) : (
                    <IconChevronDown size={14} color={theme.textMuted} />
                  )}
                </Pressable>
                <Pressable
                  style={{ flex: 1, minWidth: 0 }}
                  disabled={!onTapBlock || !range}
                  onPress={() => {
                    if (onTapBlock && range) onTapBlock(range[0], range[1]);
                  }}
                >
                  <Text
                    selectable={!onTapBlock}
                    style={[
                      styles.heading,
                      fontFamilyStyle,
                      {
                        fontSize,
                        lineHeight: Math.round(fontSize * 1.35),
                        color: block.level >= 6 ? theme.textMuted : theme.text,
                        letterSpacing: block.level >= 6 ? 0.3 : -0.3,
                        textTransform: block.level >= 6 ? "uppercase" : "none",
                      },
                    ]}
                  >
                    {renderInline(block.text)}
                  </Text>
                </Pressable>
                {isCollapsed ? (
                  <Pressable
                    onPress={toggleFold}
                    hitSlop={6}
                    style={[styles.foldedPill, { backgroundColor: theme.pillBg }]}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                      ⋯
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            );
          }

          case "paragraph": {
            const range = mapBlockRange(block.startLine, block.endLine);
            return (
              <Pressable
                key={bIdx}
                disabled={!onTapBlock || !range}
                onPress={() => {
                  if (onTapBlock && range) onTapBlock(range[0], range[1]);
                }}
              >
                <Text
                  selectable={!onTapBlock}
                  style={[
                    styles.paragraph,
                    fontFamilyStyle,
                    bodyTextStyle,
                    { color: theme.textSoft },
                  ]}
                >
                  {renderInline(block.text)}
                </Text>
              </Pressable>
            );
          }

          case "toggle": {
            const isOpen = toggleOpenMap[bIdx] ?? block.defaultOpen;
            const rawSum = (block.summary || "Toggle").trim();
            const mdHeadingMatch = /^(#{1,3})\s+(.+)$/.exec(rawSum);
            const htmlHeadingMatch = /^<h([1-3])>([\s\S]*?)<\/h\1>$/i.exec(rawSum);
            const toggleHeadingLevel = mdHeadingMatch
              ? mdHeadingMatch[1].length
              : htmlHeadingMatch
                ? Number(htmlHeadingMatch[1])
                : 0;
            const summaryDisplay = mdHeadingMatch
              ? mdHeadingMatch[2].trim()
              : htmlHeadingMatch
                ? htmlHeadingMatch[2].trim()
                : rawSum;
            const summaryBaseSize =
              toggleHeadingLevel === 1
                ? 21
                : toggleHeadingLevel === 2
                  ? 18
                  : toggleHeadingLevel === 3
                    ? 15.5
                    : 15;
            const summaryFontSize = smallText
              ? Math.max(12.5, summaryBaseSize - 1.5)
              : summaryBaseSize;
            const bodyStart =
              (block as Extract<MdBlock, { type: "toggle" }> & { bodyStartLine?: number })
                .bodyStartLine ?? (block.startLine !== undefined ? block.startLine + 1 : undefined);
            const nestedSourceLines =
              bodyStart !== undefined && block.body
                ? block.body.split("\n").map((_, idx) => {
                    const localIdx = bodyStart + idx;
                    if (!sourceLines) return localIdx;
                    return localIdx < sourceLines.length ? sourceLines[localIdx] : -1;
                  })
                : undefined;

            return (
              <View
                key={bIdx}
                style={{
                  borderLeftWidth: 2,
                  borderLeftColor: theme.border,
                  paddingLeft: 10,
                  paddingVertical: 2,
                }}
              >
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setToggleOpenMap((prev) => ({ ...prev, [bIdx]: !isOpen }));
                  }}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 }}
                >
                  <Text
                    style={{
                      color: theme.textMuted,
                      fontSize: toggleHeadingLevel > 0 ? 15 : 13,
                    }}
                  >
                    {isOpen ? "▾" : "▸"}
                  </Text>
                  <Text
                    style={[
                      {
                        flex: 1,
                        fontSize: summaryFontSize,
                        lineHeight: Math.round(summaryFontSize * 1.35),
                        fontWeight: toggleHeadingLevel > 0 ? "700" : "600",
                        letterSpacing: toggleHeadingLevel > 0 ? -0.3 : 0,
                        color: theme.text,
                      },
                      fontFamilyStyle,
                    ]}
                  >
                    {renderInline(summaryDisplay)}
                  </Text>
                </Pressable>
                {isOpen && block.body ? (
                  <View style={{ paddingLeft: 12, paddingTop: 4 }}>
                    {_nestDepth < 6 ? (
                      <MarkdownView
                        text={block.body}
                        server={server}
                        allNodes={allNodes}
                        currentNode={currentNode}
                        onOpenNode={onOpenNode}
                        onOpenWikilink={onOpenWikilink}
                        onOpenTag={onOpenTag}
                        onJumpToHeading={onJumpToHeading}
                        onHydrateNode={onHydrateNode}
                        onSaveSyncedBody={onSaveSyncedBody}
                        onToggleTask={onToggleTask}
                        sourceLines={nestedSourceLines}
                        onRenderEmbedBlock={onRenderEmbedBlock}
                        pageFont={pageFont}
                        smallText={smallText}
                        _nestDepth={_nestDepth + 1}
                      />
                    ) : (
                      <Text style={[styles.paragraph, fontFamilyStyle, bodyTextStyle, { color: theme.textSoft }]}>
                        {renderInline(block.body)}
                      </Text>
                    )}
                  </View>
                ) : null}
              </View>
            );
          }

          case "toc": {
            const docHeadings = blocks.filter(
              (b): b is Extract<MdBlock, { type: "heading" }> => b.type === "heading",
            );
            const minLvl = docHeadings.length > 0 ? Math.min(...docHeadings.map((h) => h.level)) : 1;
            return (
              <View
                key={bIdx}
                style={{
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: theme.border,
                  backgroundColor: theme.bgElevated,
                  borderRadius: 8,
                  padding: 10,
                  gap: 4,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.5, color: theme.textMuted }}>
                  TABLE OF CONTENTS
                </Text>
                {docHeadings.length === 0 ? (
                  <Text style={{ fontSize: 12.5, color: theme.textMuted }}>No headings yet</Text>
                ) : (
                  docHeadings.map((h, hi) => (
                    <Pressable
                      key={`${h.slug}-${hi}`}
                      onPress={() => onJumpToHeading?.(h.slug)}
                      style={{ paddingVertical: 3, paddingLeft: Math.max(0, h.level - minLvl) * 12 }}
                    >
                      <Text style={{ fontSize: 13.5, color: theme.accent }}>{h.text}</Text>
                    </Pressable>
                  ))
                )}
              </View>
            );
          }

          case "code":
            if (block.lang === "mermaid") {
              return <MermaidBlock key={bIdx} code={block.text} />;
            }
            if (block.lang === "math" || block.lang === "latex" || block.lang === "katex") {
              return <MathBlock key={bIdx} latex={block.text} />;
            }
            return <CodeBlock key={bIdx} lang={block.lang} code={block.text} />;

          case "math":
            return <MathBlock key={bIdx} latex={block.latex} />;

          case "transclusion":
            return (
              <TransclusionCard
                key={bIdx}
                target={block.target}
                allNodes={allNodes ?? []}
                currentNode={currentNode}
                currentBodyMd={text}
                server={server}
                onOpenNode={onOpenNode}
                onOpenWikilink={onOpenWikilink}
                onHydrateNode={onHydrateNode}
                onSaveSyncedBody={onSaveSyncedBody}
                onZoomImage={(source, alt) => setZoomImage({ source, alt })}
              />
            );

          case "hr":
            return <View key={bIdx} style={[styles.hr, { backgroundColor: theme.border }]} />;

          case "quote":
            return (
              <View
                key={bIdx}
                style={[
                  styles.quote,
                  { borderLeftColor: theme.borderStrong, backgroundColor: theme.bgCard },
                ]}
              >
                <Text selectable style={[styles.quoteText, { color: theme.textSoft }]}>
                  {renderInline(block.text)}
                </Text>
              </View>
            );

          case "callout":
            return (
              <CalloutBlock
                key={bIdx}
                kind={block.kind}
                title={block.title}
                collapsible={block.collapsible}
                defaultCollapsed={block.defaultCollapsed}
              >
                {block.text ? (
                  <Text selectable style={[styles.quoteText, { color: theme.textSoft }]}>
                    {renderInline(block.text)}
                  </Text>
                ) : null}
              </CalloutBlock>
            );

          case "list":
            return (
              <View key={bIdx} style={styles.list}>
                {block.items.map((item, idx) => (
                  <View
                    key={idx}
                    style={[styles.listRow, { paddingLeft: item.depth * 18 }]}
                  >
                    {item.task ? (
                      onToggleTask ? (
                        <Pressable
                          hitSlop={8}
                          style={styles.taskBox}
                          onPress={() => {
                            const mappedLine =
                              sourceLines &&
                              item.lineIndex >= 0 &&
                              item.lineIndex < sourceLines.length
                                ? sourceLines[item.lineIndex]
                                : item.lineIndex;
                            if (mappedLine < 0) return;
                            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            onToggleTask(mappedLine, !item.task!.checked);
                          }}
                        >
                          {item.task.checked ? (
                            <IconCheckSquare size={17} color={theme.ok} />
                          ) : (
                            <IconSquare size={17} color={theme.textMuted} />
                          )}
                        </Pressable>
                      ) : (
                        <View style={styles.taskBox}>
                          {item.task.checked ? (
                            <IconCheckSquare size={17} color={theme.ok} />
                          ) : (
                            <IconSquare size={17} color={theme.textMuted} />
                          )}
                        </View>
                      )
                    ) : (
                      <Text style={[styles.listMarker, { color: theme.textMuted }]}>
                        {item.marker}
                      </Text>
                    )}
                    <Text
                      selectable
                      style={[
                        styles.listText,
                        {
                          color: item.task?.checked ? theme.textMuted : theme.textSoft,
                          textDecorationLine: item.task?.checked ? "line-through" : "none",
                        },
                      ]}
                    >
                      {renderInline(item.text)}
                    </Text>
                  </View>
                ))}
              </View>
            );

          case "table":
            return (
              <ScrollView
                key={bIdx}
                horizontal
                showsHorizontalScrollIndicator={false}
                style={[styles.tableWrap, { borderColor: theme.border }]}
              >
                <View>
                  <View
                    style={[
                      styles.tableRow,
                      { backgroundColor: theme.bgElevated, borderBottomColor: theme.border },
                    ]}
                  >
                    {block.headers.map((h, ci) => (
                      <Text
                        key={ci}
                        selectable
                        style={[styles.tableCell, styles.tableHeadCell, { color: theme.text }]}
                      >
                        {renderInline(h)}
                      </Text>
                    ))}
                  </View>
                  {block.rows.map((row, ri) => (
                    <View
                      key={ri}
                      style={[
                        styles.tableRow,
                        {
                          borderBottomColor: theme.border,
                          backgroundColor: ri % 2 === 0 ? theme.bgCard : theme.bg,
                        },
                      ]}
                    >
                      {block.headers.map((_, ci) => (
                        <Text
                          key={ci}
                          selectable
                          style={[styles.tableCell, { color: theme.textSoft }]}
                        >
                          {renderInline(row[ci] ?? "")}
                        </Text>
                      ))}
                    </View>
                  ))}
                </View>
              </ScrollView>
            );

          case "externalEmbed":
            return <ExternalEmbedCard key={bIdx} embed={block.embed} server={server} />;

          case "image": {
            // MOB-SEC-01: Only attach Bearer auth header on exact same-origin server URLs
            const source = server
              ? authenticatedImageSource(server, block.url)
              : /^https?:\/\//i.test(block.url) || /^data:image\//i.test(block.url)
                ? { uri: block.url }
                : null;
            if (!source) return null;
            const widthMatch = /^(.*?)\|(\d{2,4})(?:x\d{2,4})?$/.exec(block.alt || "");
            const cleanAlt = widthMatch ? widthMatch[1].trim() : block.alt;
            const customWidth = widthMatch ? Math.max(80, Math.min(360, Number(widthMatch[2]))) : undefined;
            return (
              <Pressable
                key={bIdx}
                onPress={() => setZoomImage({ source, alt: cleanAlt })}
                style={[
                  styles.imageWrap,
                  { borderColor: theme.border, backgroundColor: theme.bgCard },
                  customWidth ? { maxWidth: customWidth, alignSelf: "flex-start" as const } : null,
                ]}
              >
                <Image
                  source={source}
                  style={styles.image}
                  resizeMode="contain"
                />
                {cleanAlt && cleanAlt !== "Image" ? (
                  <Text style={[styles.imageCaption, { color: theme.textMuted }]}>
                    {cleanAlt}
                  </Text>
                ) : null}
              </Pressable>
            );
          }

          default:
            return null;
        }
      })}

      {/* Footnotes Section */}
      {footnotes.length > 0 && (
        <View style={[styles.footnotesWrap, { borderTopColor: theme.border }]}>
          {footnotes.map((fn) => (
            <View key={fn.id} style={styles.footnoteRow}>
              <Text style={[styles.footnoteKey, { color: theme.accent }]}>[{fn.id}]</Text>
              <Text selectable style={[styles.footnoteText, { color: theme.textMuted }]}>
                {renderInline(fn.text)}
              </Text>
            </View>
          ))}
        </View>
      )}

      {/* Image Tap-to-Zoom Lightbox */}
      {zoomImage ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setZoomImage(null)}
        >
          <View style={styles.lightboxBackdrop}>
            <Pressable
              style={styles.lightboxClose}
              onPress={() => setZoomImage(null)}
              hitSlop={12}
            >
              <IconX size={20} color="#ffffff" />
            </Pressable>
            <ScrollView
              maximumZoomScale={4}
              minimumZoomScale={1}
              contentContainerStyle={styles.lightboxScroll}
              centerContent
            >
              <Image
                source={zoomImage.source}
                style={styles.lightboxImg}
                resizeMode="contain"
              />
            </ScrollView>
            {zoomImage.alt && zoomImage.alt !== "Image" ? (
              <Text style={styles.lightboxCaption}>{zoomImage.alt}</Text>
            ) : null}
          </View>
        </Modal>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  root: { gap: 10 },
  headingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  headingFoldBtn: {
    width: 20,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: -4,
  },
  foldedPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    marginLeft: 4,
  },
  heading: { fontWeight: "700", letterSpacing: -0.3 },
  paragraph: { fontSize: 15, lineHeight: 23 },
  bold: { fontWeight: "700" },
  italic: { fontStyle: "italic" },
  strike: { textDecorationLine: "line-through" },
  link: { textDecorationLine: "underline" },
  highlight: { borderRadius: 3, overflow: "hidden" },
  tagPill: {
    fontWeight: "600",
    fontSize: 13,
    borderRadius: 5,
    overflow: "hidden",
  },
  footnoteBadge: {
    fontSize: 11.5,
    fontWeight: "700",
    borderRadius: 4,
    overflow: "hidden",
  },
  wikilink: {
    fontWeight: "500",
    textDecorationLine: "underline",
  },
  unresolvedWikilink: {
    opacity: 0.68,
    textDecorationStyle: "dashed",
  },
  inlineCode: {
    fontFamily: "monospace",
    fontSize: 13,
    paddingHorizontal: 5,
    borderRadius: 4,
  },
  codeBox: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  codeHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  codeLang: { fontSize: 11.5, fontFamily: "monospace", fontWeight: "600" },
  codeCopy: { fontSize: 11.5, fontWeight: "600" },
  codeText: {
    fontFamily: "monospace",
    fontSize: 12.5,
    lineHeight: 19,
    padding: 12,
  },
  hr: { height: StyleSheet.hairlineWidth, marginVertical: 6 },
  quote: {
    borderLeftWidth: 3,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 6,
  },
  quoteText: { fontSize: 14.5, lineHeight: 21 },
  list: { gap: 6 },
  listRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  taskBox: { paddingTop: 2 },
  listMarker: { width: 18, fontSize: 14.5, lineHeight: 22, textAlign: "center" },
  listText: { flex: 1, fontSize: 15, lineHeight: 22 },
  tableWrap: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 7,
    overflow: "hidden",
  },
  tableRow: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tableCell: {
    minWidth: 110,
    maxWidth: 220,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  tableHeadCell: {
    fontWeight: "700",
  },
  imageWrap: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    overflow: "hidden",
  },
  image: {
    width: "100%",
    height: 220,
  },
  imageCaption: {
    fontSize: 12,
    textAlign: "center",
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  embedVideoCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    overflow: "hidden",
  },
  embedVideoThumbWrap: {
    width: "100%",
    aspectRatio: 16 / 9,
    backgroundColor: "#111",
    position: "relative",
  },
  embedVideoThumb: {
    width: "100%",
    height: "100%",
  },
  embedVideoScrim: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0, 0, 0, 0.24)",
    alignItems: "center",
    justifyContent: "center",
  },
  embedPlayPill: {
    width: 54,
    height: 38,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  embedPlayTriangle: {
    color: "#ffffff",
    fontSize: 16,
    marginLeft: 2,
  },
  embedFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  embedProviderBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 5,
  },
  embedProviderTxt: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  embedTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "600",
  },
  providerCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  bookmarkCard: {
    flexDirection: "row",
    alignItems: "stretch",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    overflow: "hidden",
  },
  bookmarkMain: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  bookmarkTitle: {
    fontSize: 14,
    fontWeight: "600",
    lineHeight: 19,
  },
  bookmarkDesc: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  bookmarkMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 2,
  },
  bookmarkFavicon: {
    width: 14,
    height: 14,
    borderRadius: 3,
  },
  bookmarkHost: {
    fontSize: 11.5,
    flexShrink: 1,
  },
  bookmarkThumb: {
    width: 92,
    minHeight: 74,
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
  bookmarkLinkIcon: {
    paddingHorizontal: 12,
    justifyContent: "center",
    alignItems: "center",
  },
  footnotesWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    marginTop: 6,
    gap: 6,
  },
  footnoteRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
  },
  footnoteKey: {
    fontSize: 12,
    fontWeight: "700",
  },
  footnoteText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
  },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    justifyContent: "center",
    alignItems: "center",
  },
  lightboxClose: {
    position: "absolute",
    top: 48,
    right: 20,
    zIndex: 10,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(255,255,255,0.16)",
    alignItems: "center",
    justifyContent: "center",
  },
  lightboxScroll: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    width: "100%",
  },
  lightboxImg: {
    width: "96%",
    height: 440,
  },
  lightboxCaption: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 13,
    paddingBottom: 34,
    paddingHorizontal: 20,
    textAlign: "center",
  },
});
