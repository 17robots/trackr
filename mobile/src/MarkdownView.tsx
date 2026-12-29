import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Image,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { authenticatedImageSource, openSafeExternalUrl } from "./api";
import {
  cacheImageLocally,
  getCachedImageUri,
  getCachedImageUriSync,
  getOfflineAttachmentLocalUri,
} from "./cache";
import type { PageFlowSegment } from "./docBlocks";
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
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconExternalLink,
  IconImage,
  IconShare,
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
import {
  getEditorFontFamily,
  MONO_FONT_FAMILY,
  scaledFont,
  useTheme,
} from "./theme";
import {
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  parseNodeAliases,
  slugifyHeading,
  type SavedServer,
  type TrackrNode,
} from "./types";

export { slugifyHeading } from "./types";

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
  | { type: "callout"; kind: string; title: string; text: string; collapsible: boolean; defaultCollapsed: boolean; startLine?: number; endLine?: number; bodyStartLine?: number }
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
/** Matches all callout types & aliases (and custom `[!word]` callouts), plus optional +/- fold marker. */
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

function stripMarkdownComments(raw: string): string {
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
  const normalized = stripMarkdownComments(raw || "");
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
      const endLine = Math.min(lines.length - 1, i);
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", lang, text: buf.join("\n"), startLine: startI, endLine });
      continue;
    }

    // Display math block: $$...$$
    if (trimmed.startsWith("$$")) {
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        blocks.push({ type: "math", latex: trimmed.slice(2, -2).trim(), startLine: startI, endLine: startI });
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
      const endLine = Math.min(lines.length - 1, i);
      if (i < lines.length) {
        const lastRest = lines[i].trim().slice(0, -2).trim();
        if (lastRest) buf.push(lastRest);
        i += 1;
      }
      blocks.push({ type: "math", latex: buf.join("\n").trim(), startLine: startI, endLine });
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

    // Lightweight Toggle (`<details [open]><summary>...</summary>...</details>`)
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
      blocks.push({ type: "hr", startLine: startI, endLine: startI });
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
      blocks.push({ type: "table", headers, rows, startLine: startI, endLine: Math.max(startI, i - 1) });
      continue;
    }

    // Blockquote / Callout (supports [!note]- collapsed and [!note]+ expanded)
    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const endLine = Math.max(startI, i - 1);
      const first = qLines[0] ?? "";
      const cMatch = CALLOUT_RE.exec(first.trim());
      if (cMatch) {
        const kind = cMatch[1].toLowerCase();
        const foldFlag = cMatch[2];
        const title = (cMatch[3] || "").trim();
        const bodyLines = qLines.slice(1);
        let firstNonEmpty = 0;
        while (firstNonEmpty < bodyLines.length && !bodyLines[firstNonEmpty].trim()) {
          firstNonEmpty += 1;
        }
        blocks.push({
          type: "callout",
          kind,
          title,
          text: bodyLines.join("\n").trim(),
          collapsible: foldFlag === "-" || foldFlag === "+" || true,
          defaultCollapsed: foldFlag === "-",
          startLine: startI,
          endLine,
          bodyStartLine: startI + 1 + firstNonEmpty,
        });
      } else {
        blocks.push({ type: "quote", text: qLines.join("\n"), startLine: startI, endLine });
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
  const { theme, scaleFactor } = useTheme();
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
        <Text style={[styles.codeLang, { color: theme.textMuted, fontSize: scaledFont(11.5, scaleFactor) }]}>
          {lang || "code"}
        </Text>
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
        <Text
          selectable
          style={[
            styles.codeText,
            {
              color: theme.text,
              fontSize: scaledFont(12.5, scaleFactor),
              lineHeight: Math.round(scaledFont(12.5, scaleFactor) * 1.52),
            },
          ]}
        >
          {code}
        </Text>
      </ScrollView>
    </View>
  );
});

export interface LightboxImageItem {
  source: { uri: string; headers?: Record<string, string> };
  alt: string;
  rawUrl?: string;
}

export function resolveMarkdownImageSource(
  rawUrl: string,
  server?: SavedServer | null,
): { uri: string; headers?: Record<string, string> } | null {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("trackr-offline://")) {
    const localUri = getOfflineAttachmentLocalUri(trimmed);
    return localUri ? { uri: localUri } : null;
  }
  if (server) {
    return authenticatedImageSource(server, trimmed);
  }
  if (/^https?:\/\//i.test(trimmed) || /^data:image\//i.test(trimmed) || /^file:\/\//i.test(trimmed)) {
    return { uri: trimmed };
  }
  return null;
}

type ImageSourceObj = { uri: string; headers?: Record<string, string> };

function computeInitialCachedImageState(src: ImageSourceObj): {
  resolved: ImageSourceObj | null;
  needsCacheFetch: boolean;
  cachedHitUri: string | null;
} {
  const uri = src.uri || "";
  if (!uri || /^file:\/\//i.test(uri) || /^data:image\//i.test(uri)) {
    return { resolved: src, needsCacheFetch: false, cachedHitUri: null };
  }
  const syncCached = getCachedImageUriSync(uri);
  if (syncCached) {
    return { resolved: { uri: syncCached }, needsCacheFetch: false, cachedHitUri: syncCached };
  }
  return { resolved: null, needsCacheFetch: true, cachedHitUri: null };
}

export const CachedAuthImage = memo(
  function CachedAuthImage({
    source,
    alt,
    style,
    resizeMode = "contain",
    resizeMethod = "resize",
    onResolvedUri,
  }: {
    source: ImageSourceObj;
    alt?: string;
    style: object;
    resizeMode?: "contain" | "cover";
    resizeMethod?: "auto" | "resize" | "scale";
    onResolvedUri?: (localUri: string) => void;
  }) {
    const { theme } = useTheme();
    const [resolvedSource, setResolvedSource] = useState<ImageSourceObj | null>(
      () => computeInitialCachedImageState(source).resolved,
    );
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const onResolvedUriRef = useRef(onResolvedUri);
    onResolvedUriRef.current = onResolvedUri;
    const authHeader = source.headers?.Authorization || source.headers?.authorization || "";

    useEffect(() => {
      const next = computeInitialCachedImageState(source);
      setFailed(false);
      if (!next.needsCacheFetch) {
        setResolvedSource(next.resolved);
        if (next.cachedHitUri) {
          onResolvedUriRef.current?.(next.cachedHitUri);
        }
        return;
      }
      setResolvedSource(null);
      setLoading(true);
      const uri = source.uri || "";
      let alive = true;
      const token = authHeader.replace(/^Bearer\s+/i, "").trim() || undefined;
      void (async () => {
        const downloaded = await cacheImageLocally(uri, token).catch(() => null);
        if (!alive) return;
        if (downloaded) {
          setResolvedSource({ uri: downloaded });
          onResolvedUriRef.current?.(downloaded);
        } else {
          // Cache download failed or exceeded size cap: fall back directly to remote Image source
          setResolvedSource(source);
        }
      })();
      return () => {
        alive = false;
      };
    }, [source.uri, authHeader]);

    if (failed) {
      return (
        <View
          style={[
            style,
            styles.imageFallback,
            { backgroundColor: theme.bgElevated },
          ]}
        >
          <IconImage size={22} color={theme.textDim} />
          <Text style={{ fontSize: 12, color: theme.textMuted }} numberOfLines={2}>
            {alt && alt !== "Image" ? `Image unavailable: ${alt}` : "Image unavailable"}
          </Text>
        </View>
      );
    }

    return (
      <View style={[style, styles.imageLoaderHost]}>
        {(loading || !resolvedSource) && (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              styles.imageLoadingOverlay,
              { backgroundColor: theme.bgElevated },
            ]}
          >
            <ActivityIndicator size="small" color={theme.textMuted} />
          </View>
        )}
        {resolvedSource ? (
          <Image
            source={resolvedSource}
            style={StyleSheet.absoluteFill}
            resizeMode={resizeMode}
            resizeMethod={resizeMethod}
            onLoadStart={() => setLoading(true)}
            onLoadEnd={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setFailed(true);
            }}
          />
        ) : null}
      </View>
    );
  },
  (prev, next) =>
    prev.source.uri === next.source.uri &&
    (prev.source.headers?.Authorization ?? prev.source.headers?.authorization ?? "") ===
      (next.source.headers?.Authorization ?? next.source.headers?.authorization ?? "") &&
    prev.alt === next.alt &&
    prev.resizeMode === next.resizeMode &&
    prev.style === next.style,
);

export const ImageLightboxModal = memo(function ImageLightboxModal({
  items,
  initialIndex,
  onClose,
}: {
  items: LightboxImageItem[];
  initialIndex: number;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(Math.max(0, Math.min(items.length - 1, initialIndex)));
  const [sharing, setSharing] = useState(false);

  const scaleAnim = useRef(new Animated.Value(1)).current;
  const panXAnim = useRef(new Animated.Value(0)).current;
  const panYAnim = useRef(new Animated.Value(0)).current;

  const scaleRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef(1);
  const panStartRef = useRef({ x: 0, y: 0 });
  const lastTapRef = useRef(0);
  const movedRef = useRef(false);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const item = items[index] ?? items[0];
  const hasMultiple = items.length > 1;
  const win = Dimensions.get("window");

  const resetZoom = useCallback(
    (animated = true) => {
      scaleRef.current = 1;
      panRef.current = { x: 0, y: 0 };
      if (animated) {
        Animated.parallel([
          Animated.spring(scaleAnim, { toValue: 1, useNativeDriver: true }),
          Animated.spring(panXAnim, { toValue: 0, useNativeDriver: true }),
          Animated.spring(panYAnim, { toValue: 0, useNativeDriver: true }),
        ]).start();
      } else {
        scaleAnim.setValue(1);
        panXAnim.setValue(0);
        panYAnim.setValue(0);
      }
    },
    [scaleAnim, panXAnim, panYAnim],
  );

  useEffect(() => {
    setIndex(Math.max(0, Math.min(items.length - 1, initialIndex)));
    resetZoom(false);
  }, [initialIndex, items.length, resetZoom]);

  useEffect(
    () => () => {
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
    },
    [],
  );

  const goPrev = useCallback(() => {
    if (items.length <= 1) return;
    void Haptics.selectionAsync();
    resetZoom(false);
    setIndex((cur) => (cur - 1 + items.length) % items.length);
  }, [items.length, resetZoom]);

  const goNext = useCallback(() => {
    if (items.length <= 1) return;
    void Haptics.selectionAsync();
    resetZoom(false);
    setIndex((cur) => (cur + 1) % items.length);
  }, [items.length, resetZoom]);

  const goPrevRef = useRef(goPrev);
  goPrevRef.current = goPrev;
  const goNextRef = useRef(goNext);
  goNextRef.current = goNext;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_evt, g) =>
          Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4,
        onPanResponderGrant: (evt) => {
          movedRef.current = false;
          panStartRef.current = { ...panRef.current };
          const touches = evt.nativeEvent.touches;
          if (touches && touches.length >= 2) {
            const dx = touches[0].pageX - touches[1].pageX;
            const dy = touches[0].pageY - touches[1].pageY;
            pinchStartDistRef.current = Math.hypot(dx, dy) || 1;
            pinchStartScaleRef.current = scaleRef.current;
          } else {
            pinchStartDistRef.current = null;
          }
        },
        onPanResponderMove: (evt, g) => {
          const touches = evt.nativeEvent.touches;
          if (touches && touches.length >= 2) {
            movedRef.current = true;
            const dx = touches[0].pageX - touches[1].pageX;
            const dy = touches[0].pageY - touches[1].pageY;
            const dist = Math.hypot(dx, dy) || 1;
            if (pinchStartDistRef.current === null) {
              pinchStartDistRef.current = dist;
              pinchStartScaleRef.current = scaleRef.current;
            }
            const nextScale = Math.max(
              1,
              Math.min(4.5, pinchStartScaleRef.current * (dist / pinchStartDistRef.current)),
            );
            scaleRef.current = nextScale;
            scaleAnim.setValue(nextScale);
            if (nextScale <= 1.02) {
              panRef.current = { x: 0, y: 0 };
              panXAnim.setValue(0);
              panYAnim.setValue(0);
            }
            return;
          }

          if (Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6) {
            movedRef.current = true;
          }

          if (scaleRef.current > 1.02) {
            const maxX = ((scaleRef.current - 1) * win.width) / 2;
            const maxY = ((scaleRef.current - 1) * win.height) / 3;
            const nx = Math.max(-maxX, Math.min(maxX, panStartRef.current.x + g.dx));
            const ny = Math.max(-maxY, Math.min(maxY, panStartRef.current.y + g.dy));
            panRef.current = { x: nx, y: ny };
            panXAnim.setValue(nx);
            panYAnim.setValue(ny);
          } else {
            panXAnim.setValue(g.dx * 0.45);
          }
        },
        onPanResponderRelease: (_evt, g) => {
          pinchStartDistRef.current = null;
          if (!movedRef.current) {
            const now = Date.now();
            if (now - lastTapRef.current < 280) {
              if (singleTapTimerRef.current) {
                clearTimeout(singleTapTimerRef.current);
                singleTapTimerRef.current = null;
              }
              lastTapRef.current = 0;
              if (scaleRef.current > 1.05) {
                resetZoom(true);
              } else {
                scaleRef.current = 2.4;
                Animated.spring(scaleAnim, { toValue: 2.4, useNativeDriver: true }).start();
              }
              return;
            }
            lastTapRef.current = now;
            if (scaleRef.current <= 1.05) {
              if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = setTimeout(() => {
                singleTapTimerRef.current = null;
                onCloseRef.current();
              }, 290);
            }
            return;
          }

          if (scaleRef.current <= 1.02) {
            if (items.length > 1 && Math.abs(g.dx) > 60) {
              if (g.dx < 0) goNextRef.current();
              else goPrevRef.current();
            } else if (Math.abs(g.dy) > 120) {
              onCloseRef.current();
            } else {
              Animated.spring(panXAnim, { toValue: 0, useNativeDriver: true }).start();
            }
          }
        },
      }),
    [items.length, panXAnim, panYAnim, resetZoom, scaleAnim, win.height, win.width],
  );

  const handleShareImage = async () => {
    if (!item || sharing) return;
    setSharing(true);
    try {
      let localUri: string | null = null;
      const uri = item.source.uri || "";
      if (/^file:\/\//i.test(uri)) {
        localUri = uri;
      } else if (item.rawUrl?.startsWith("trackr-offline://")) {
        localUri = getOfflineAttachmentLocalUri(item.rawUrl);
      } else if (uri) {
        const authHeader = item.source.headers?.Authorization || item.source.headers?.authorization || "";
        const token = authHeader.replace(/^Bearer\s+/i, "").trim() || undefined;
        localUri =
          (await getCachedImageUri(uri).catch(() => null)) ||
          (await cacheImageLocally(uri, token).catch(() => null));
      }

      const canShare = await Sharing.isAvailableAsync().catch(() => false);
      if (localUri && canShare) {
        await Sharing.shareAsync(localUri, {
          dialogTitle: item.alt || "Share image",
        });
        return;
      }
      await Share.share({
        title: item.alt || "Image",
        message: item.alt ? `${item.alt}\n${uri}` : uri,
        url: localUri || uri,
      });
    } catch {
      // user cancelled
    } finally {
      setSharing(false);
    }
  };

  if (!item) return null;

  return (
    <Modal visible transparent statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      <View style={styles.lightboxBackdrop}>
        {/* Safe-area Top Bar */}
        <View
          style={[
            styles.lightboxTopBar,
            {
              paddingTop: Math.max(16, insets.top + 8),
              paddingLeft: Math.max(16, insets.left + 12),
              paddingRight: Math.max(16, insets.right + 12),
            },
          ]}
        >
          <View style={styles.lightboxCounterPill}>
            <Text style={styles.lightboxCounterTxt}>
              {hasMultiple ? `${index + 1} / ${items.length}` : "1 / 1"}
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Pressable
              style={styles.lightboxIconBtn}
              onPress={() => void handleShareImage()}
              disabled={sharing}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Share or save image"
            >
              {sharing ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <IconShare size={18} color="#ffffff" />
              )}
            </Pressable>
            <Pressable
              style={styles.lightboxIconBtn}
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close image viewer"
            >
              <IconX size={20} color="#ffffff" />
            </Pressable>
          </View>
        </View>

        {/* Cross-platform Zoomable & Swipeable Stage */}
        <View style={styles.lightboxStage} {...panResponder.panHandlers}>
          <Animated.View
            style={[
              styles.lightboxImgWrap,
              {
                transform: [
                  { translateX: panXAnim },
                  { translateY: panYAnim },
                  { scale: scaleAnim },
                ],
              },
            ]}
          >
            <CachedAuthImage
              source={item.source}
              alt={item.alt}
              style={{ width: win.width * 0.96, height: win.height * 0.68 }}
              resizeMode="contain"
            />
          </Animated.View>
        </View>

        {/* Prev / Next Controls for Multi-Image Galleries */}
        {hasMultiple && (
          <>
            <Pressable
              style={[styles.lightboxNavBtn, styles.lightboxNavLeft]}
              onPress={goPrev}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Previous image"
            >
              <IconChevronLeft size={22} color="#ffffff" />
            </Pressable>
            <Pressable
              style={[styles.lightboxNavBtn, styles.lightboxNavRight]}
              onPress={goNext}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Next image"
            >
              <IconChevronRight size={22} color="#ffffff" />
            </Pressable>
          </>
        )}

        {/* Caption & Gesture Hint */}
        <View style={{ paddingBottom: Math.max(22, insets.bottom + 12), paddingHorizontal: 20, alignItems: "center", gap: 4 }}>
          {item.alt && item.alt !== "Image" ? (
            <Text style={styles.lightboxCaption}>{item.alt}</Text>
          ) : null}
          <Text style={styles.lightboxHint}>
            Double-tap or pinch to zoom · Tap backdrop to close
          </Text>
        </View>
      </View>
    </Modal>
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
  /** Currently active inline block edit range (in real bodyMd line numbers). */
  editingBlockRange?: { startLine: number; endLine: number } | null;
  /** Renders the inline block editor directly in place of the tapped block. */
  renderInlineBlockEditor?: () => React.ReactNode;
  pageFont?: "sans" | "serif" | "mono";
  smallText?: boolean;
  /** Increment to immediately flush progressive block rendering (e.g. jump-to-heading). */
  flushRenderNonce?: number;
  /** Internal recursion guard for nested toggle/callout blocks. */
  _nestDepth?: number;
  /** Internal pre-built wikilink resolution set passed from parent MarkdownView to nested views. */
  _resolvedLinkSet?: Set<string>;
}

export const INLINE_MD_SPLIT_RE =
  /(\{c:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\}[^\n{}]+\{\/c\}|\{bg:(?:gray|brown|orange|yellow|green|blue|purple|pink|red)\}[^\n{}]+\{\/bg\}|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)|\[\^[^\]]+\]|`[^`\n]+`|(?<!\\)(?<!\$)\$(?!\$|\s)(?:[^$\n]*?[^\s$\\])\$(?!\d|\$)|\*\*\*(?!\s)(?:(?!\*\*\*).)+?(?<!\s)\*\*\*|\*\*(?!\s)(?:(?!\*\*(?!\*)).)+?(?<!\s)\*\*(?!\*)|(?<![A-Za-z0-9_])__(?!\s)(?:(?!__(?!_)).)+?(?<!\s)__(?!_)(?![A-Za-z0-9_])|==(?!=)[^=\n]+==|~~(?!~)[^~\n]+~~|\*(?!\s|\*)[^*\n]+?(?<!\s)\*(?!\*)|(?<![A-Za-z0-9_])_(?!\s|_)[^_\n]+?(?<!\s)_(?![A-Za-z0-9_])|(?:^|(?<=\s))@\d{4}-\d{2}-\d{2}\b|(?:^|(?<=\s))#[A-Za-z][A-Za-z0-9_/-]*)/g;

// Every branch of INLINE_MD_SPLIT_RE begins with one of these trigger characters.
const INLINE_MD_FAST_CHECK_RE = /[*_`[\]#$@={~<\\]/;

const INLINE_SPLIT_CACHE_MAX = 512;
const inlineSplitLru = new Map<string, string[]>();

export function splitInlineMarkdownCached(input: string): string[] {
  if (!INLINE_MD_FAST_CHECK_RE.test(input)) {
    return [input];
  }
  const hit = inlineSplitLru.get(input);
  if (hit) {
    inlineSplitLru.delete(input);
    inlineSplitLru.set(input, hit);
    return hit;
  }
  const parts = input.split(INLINE_MD_SPLIT_RE);
  if (inlineSplitLru.size >= INLINE_SPLIT_CACHE_MAX) {
    const oldest = inlineSplitLru.keys().next().value;
    if (oldest !== undefined) inlineSplitLru.delete(oldest);
  }
  inlineSplitLru.set(input, parts);
  return parts;
}

export const EMPTY_MD_BLOCKS: MdBlock[] = [];
const EMPTY_BLOCKS = EMPTY_MD_BLOCKS;
export const EMPTY_LIGHTBOX_IMAGES: LightboxImageItem[] = [];
const EMPTY_GALLERY_IMAGES = EMPTY_LIGHTBOX_IMAGES;
const GFM_TABLE_INITIAL_ROWS = 35;
const GFM_TABLE_PAGE_STEP = 50;

const PaginatedMarkdownTable = memo(function PaginatedMarkdownTable({
  headers,
  rows,
  smallText,
  scaleFactor,
  lineHeightMult,
  fontFamilyStyle,
  renderInline,
}: {
  headers: string[];
  rows: string[][];
  smallText: boolean;
  scaleFactor: number;
  lineHeightMult: number;
  fontFamilyStyle?: { fontFamily: string };
  renderInline: (input: string, depth?: number) => React.ReactNode[];
}) {
  const { theme } = useTheme();
  const [visibleCount, setVisibleCount] = useState(GFM_TABLE_INITIAL_ROWS);
  const tableFontSize = scaledFont(smallText ? 12 : 13, scaleFactor);
  const tableLineHeight = Math.round(tableFontSize * lineHeightMult);

  const displayedRows = rows.length > visibleCount ? rows.slice(0, visibleCount) : rows;
  const remaining = rows.length - displayedRows.length;

  const colWidths = useMemo(() => {
    const sampleCount = Math.min(rows.length, Math.max(visibleCount, 60));
    return headers.map((h, ci) => {
      let maxLen = h.length;
      for (let ri = 0; ri < sampleCount; ri++) {
        const cellLen = (rows[ri]?.[ci] ?? "").length;
        if (cellLen > maxLen) maxLen = cellLen;
      }
      return Math.max(100, Math.min(220, Math.round((maxLen * 7.8 + 24) * scaleFactor)));
    });
  }, [headers, rows, visibleCount, scaleFactor]);

  return (
    <View>
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator
        style={[styles.tableWrap, { borderColor: theme.border }]}
      >
        <View>
          <View
            style={[
              styles.tableRow,
              { backgroundColor: theme.bgElevated, borderBottomColor: theme.border },
            ]}
          >
            {headers.map((h, ci) => (
              <Text
                key={ci}
                selectable
                style={[
                  styles.tableCell,
                  styles.tableHeadCell,
                  fontFamilyStyle,
                  {
                    width: colWidths[ci],
                    fontSize: tableFontSize,
                    lineHeight: tableLineHeight,
                    color: theme.text,
                  },
                ]}
              >
                {renderInline(h)}
              </Text>
            ))}
          </View>
          {displayedRows.map((row, ri) => (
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
              {headers.map((_, ci) => (
                <Text
                  key={ci}
                  selectable
                  style={[
                    styles.tableCell,
                    fontFamilyStyle,
                    {
                      width: colWidths[ci],
                      fontSize: tableFontSize,
                      lineHeight: tableLineHeight,
                      color: theme.textSoft,
                    },
                  ]}
                >
                  {renderInline(row[ci] ?? "")}
                </Text>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
      {remaining > 0 && (
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setVisibleCount((prev) => prev + GFM_TABLE_PAGE_STEP);
          }}
          style={{
            marginTop: 6,
            paddingVertical: 8,
            paddingHorizontal: 12,
            borderRadius: 8,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.border,
            backgroundColor: theme.bgElevated,
            alignItems: "center",
          }}
        >
          <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accent }}>
            Show more rows ({remaining} remaining)
          </Text>
        </Pressable>
      )}
    </View>
  );
});

export function mdBlocksShallowEqual(a: MdBlock, b: MdBlock): boolean {
  if (a === b) return true;
  if (a.type !== b.type) return false;
  switch (a.type) {
    case "hr":
    case "toc":
      return true;
    case "embed":
      return b.type === "embed" && a.blockId === b.blockId;
    case "math":
      return b.type === "math" && a.latex === b.latex && a.startLine === b.startLine && a.endLine === b.endLine;
    case "code":
      return b.type === "code" && a.lang === b.lang && a.text === b.text && a.startLine === b.startLine && a.endLine === b.endLine;
    case "heading":
      return b.type === "heading" && a.level === b.level && a.text === b.text && a.slug === b.slug && a.startLine === b.startLine && a.endLine === b.endLine;
    case "paragraph":
    case "quote":
      return b.type === a.type && a.text === b.text && a.startLine === b.startLine && a.endLine === b.endLine;
    case "image":
      return b.type === "image" && a.url === b.url && a.alt === b.alt;
    case "transclusion":
      return b.type === "transclusion" && a.target === b.target && a.startLine === b.startLine && a.endLine === b.endLine;
    case "callout":
      return (
        b.type === "callout" &&
        a.kind === b.kind &&
        a.title === b.title &&
        a.text === b.text &&
        a.collapsible === b.collapsible &&
        a.defaultCollapsed === b.defaultCollapsed &&
        a.startLine === b.startLine &&
        a.endLine === b.endLine
      );
    case "toggle":
      return (
        b.type === "toggle" &&
        a.summary === b.summary &&
        a.body === b.body &&
        a.defaultOpen === b.defaultOpen &&
        a.startLine === b.startLine &&
        a.endLine === b.endLine
      );
    case "list":
      if (b.type !== "list" || a.items.length !== b.items.length) {
        return false;
      }
      for (let i = 0; i < a.items.length; i++) {
        const ai = a.items[i];
        const bi = b.items[i];
        if (
          ai.text !== bi.text ||
          ai.depth !== bi.depth ||
          ai.marker !== bi.marker ||
          ai.lineIndex !== bi.lineIndex ||
          ai.task?.checked !== bi.task?.checked
        ) {
          return false;
        }
      }
      return a.startLine === b.startLine && a.endLine === b.endLine;
    case "table":
      if (
        b.type !== "table" ||
        a.headers.length !== b.headers.length ||
        a.rows.length !== b.rows.length ||
        a.startLine !== b.startLine ||
        a.endLine !== b.endLine
      ) {
        return false;
      }
      for (let i = 0; i < a.headers.length; i++) {
        if (a.headers[i] !== b.headers[i]) return false;
      }
      for (let ri = 0; ri < a.rows.length; ri++) {
        const ar = a.rows[ri];
        const br = b.rows[ri];
        if (ar.length !== br.length) return false;
        for (let ci = 0; ci < ar.length; ci++) {
          if (ar[ci] !== br[ci]) return false;
        }
      }
      return true;
    default:
      return false;
  }
}

const PROGRESSIVE_BLOCK_THRESHOLD = 60;
export const VIRTUALIZED_DOC_BLOCK_THRESHOLD = PROGRESSIVE_BLOCK_THRESHOLD;
const PROGRESSIVE_INITIAL_BATCH = 50;
const PROGRESSIVE_CHUNK_SIZE = 40;

export type VirtualizedDocItem =
  | {
      kind: "md-block";
      key: string;
      segIdx: number;
      bIdx: number;
      block: MdBlock;
      segText: string;
      sourceLines?: number[];
      segBlocks: MdBlock[];
      isHeadingFoldable: boolean;
      isHeadingCollapsed: boolean;
    }
  | {
      kind: "md-footnotes";
      key: string;
      segIdx: number;
      footnotes: Array<{ id: string; text: string }>;
    }
  | {
      kind: "embed-row";
      key: string;
      segIdx: number;
      segment: Extract<PageFlowSegment, { kind: "row" }>;
    };

export interface FlattenedDocResult {
  items: VirtualizedDocItem[];
  totalBlocks: number;
  headingIndexBySlug: Map<string, number>;
  headingEntries: Array<{ slug: string; text: string; index: number }>;
  galleryImages: LightboxImageItem[];
}

export const EMPTY_FLATTENED_DOC: FlattenedDocResult = {
  items: [],
  totalBlocks: 0,
  headingIndexBySlug: new Map(),
  headingEntries: [],
  galleryImages: EMPTY_GALLERY_IMAGES,
};

/**
 * Flattens a PageScreen flow (interleaved Markdown prose segments & embedded block rows)
 * into a single FlatList-ready array of MdBlock items, footnote blocks, and embedded rows,
 * while computing exact heading -> FlatList item index mappings for instantaneous outline
 * navigation (`scrollToIndex`) on long notes (>60 blocks).
 */
export function flattenPageSegmentsForFlatList(
  segments: readonly PageFlowSegment[],
  opts?: {
    collapsedHeadings?: Record<string, boolean>;
    server?: SavedServer | null;
  },
): FlattenedDocResult {
  if (segments.length === 0) return EMPTY_FLATTENED_DOC;

  const collapsedMap = opts?.collapsedHeadings;
  const hasCollapsed = Boolean(collapsedMap && Object.keys(collapsedMap).length > 0);
  const items: VirtualizedDocItem[] = [];
  const headingIndexBySlug = new Map<string, number>();
  const headingEntries: Array<{ slug: string; text: string; index: number }> = [];
  const galleryImages: LightboxImageItem[] = [];
  let totalBlocks = 0;

  for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
    const seg = segments[segIdx];
    if (seg.kind === "row") {
      totalBlocks += 1;
      items.push({
        kind: "embed-row",
        key: `row-${segIdx}`,
        segIdx,
        segment: seg,
      });
      continue;
    }

    const { blocks, footnotes } = parseBlocksAndFootnotes(seg.text || "");
    totalBlocks += blocks.length;

    const segCollapsed: Record<number, boolean> = {};
    if (hasCollapsed && collapsedMap) {
      const prefix = `${segIdx}:`;
      for (const [k, v] of Object.entries(collapsedMap)) {
        if (v && k.startsWith(prefix)) {
          const bIdx = Number(k.slice(prefix.length));
          if (Number.isFinite(bIdx)) segCollapsed[bIdx] = true;
        }
      }
    }

    const { visibleIndices, foldableHeadings } = computeHeadingFoldState(blocks, segCollapsed);

    for (let bIdx = 0; bIdx < blocks.length; bIdx += 1) {
      const block = blocks[bIdx];
      if (block.type === "image") {
        const src = resolveMarkdownImageSource(block.url, opts?.server);
        if (src) {
          const widthMatch = /^(.*?)\|(\d{2,4})(?:x\d{2,4})?$/.exec(block.alt || "");
          const cleanAlt = widthMatch ? widthMatch[1].trim() : block.alt;
          galleryImages.push({ source: src, alt: cleanAlt, rawUrl: block.url });
        }
      }
      if (!visibleIndices.has(bIdx)) continue;
      const itemIndex = items.length;
      if (block.type === "heading") {
        if (!headingIndexBySlug.has(block.slug)) {
          headingIndexBySlug.set(block.slug, itemIndex);
        }
        headingEntries.push({
          slug: block.slug,
          text: block.text,
          index: itemIndex,
        });
      }
      items.push({
        kind: "md-block",
        key: `md-${segIdx}-${bIdx}`,
        segIdx,
        bIdx,
        block,
        segText: seg.text,
        sourceLines: seg.sourceLines,
        segBlocks: blocks,
        isHeadingFoldable: block.type === "heading" ? foldableHeadings.has(bIdx) : false,
        isHeadingCollapsed: block.type === "heading" ? Boolean(segCollapsed[bIdx]) : false,
      });
    }

    if (footnotes.length > 0) {
      items.push({
        kind: "md-footnotes",
        key: `fn-${segIdx}`,
        segIdx,
        footnotes,
      });
    }
  }

  return {
    items,
    totalBlocks,
    headingIndexBySlug,
    headingEntries,
    galleryImages: galleryImages.length > 0 ? galleryImages : EMPTY_GALLERY_IMAGES,
  };
}

/**
 * Resolves a heading navigation request to the exact FlatList item index in `headingEntries`.
 */
export function findHeadingFlatListIndex(
  headingEntries: ReadonlyArray<{ slug: string; text: string; index: number }>,
  req: { slug: string; text: string },
): { slug: string; text: string; index: number } | null {
  if (headingEntries.length === 0) return null;
  const candidates = [
    req.slug,
    slugifyHeading(req.text),
    req.text.replace(/^#/, "").trim().toLowerCase(),
  ].filter(Boolean);
  let match = headingEntries.find((e) => candidates.includes(e.slug));
  if (!match) {
    match = headingEntries.find((e) =>
      candidates.some((c) => e.slug.includes(c) || c.includes(e.slug)),
    );
  }
  return match ?? null;
}

export interface MarkdownBlockRowProps {
  block: MdBlock;
  bIdx: number;
  allBlocks: MdBlock[];
  text: string;
  server?: SavedServer | null;
  allNodes?: TrackrNode[];
  currentNode?: TrackrNode | null;
  sourceLines?: number[];
  resolvedLinkSet: Set<string>;
  galleryImages: LightboxImageItem[];
  pageFont?: "sans" | "serif" | "mono";
  smallText: boolean;
  _nestDepth: number;
  fontFamilyStyle?: { fontFamily: string };
  bodyTextStyle: { fontSize: number; lineHeight: number };
  bodyLineHeight: number;
  quoteTextStyle: { fontSize: number; lineHeight: number };
  scaleFactor: number;
  lineHeightMult: number;
  isEditing: boolean;
  isHeadingFoldable: boolean;
  isHeadingCollapsed: boolean;
  isToggleOpen: boolean;
  rangeStart: number | null;
  rangeEnd: number | null;
  editingBlockRange?: { startLine: number; endLine: number } | null;
  renderInlineBlockEditor?: () => React.ReactNode;
  renderInline: (input: string, depth?: number) => React.ReactNode[];
  onToggleHeadingFold: (bIdx: number) => void;
  onToggleDetails: (bIdx: number, nextOpen: boolean) => void;
  onHeadingMeasured: (slug: string, y: number) => void;
  hasHeadingMeasureListener: boolean;
  onOpenLightbox: (state: { items: LightboxImageItem[]; index: number }) => void;
  onOpenNode?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string) => void;
  onOpenTag?: (tag: string) => void;
  onJumpToHeading?: (slug: string) => void;
  onHydrateNode?: (nodeId: number) => Promise<TrackrNode | null>;
  onSaveSyncedBody?: (nodeId: number, nextBody: string) => Promise<void>;
  onToggleTask?: (lineIndex: number, nextChecked: boolean) => void;
  onRenderEmbedBlock?: (blockId: number) => React.ReactNode;
  onTapBlock?: (realStartLine: number, realEndLine: number) => void;
}

export const MarkdownBlockRow = memo(function MarkdownBlockRow({
  block,
  bIdx,
  allBlocks,
  text,
  server,
  allNodes,
  currentNode,
  sourceLines,
  resolvedLinkSet,
  galleryImages,
  pageFont,
  smallText,
  _nestDepth,
  fontFamilyStyle,
  bodyTextStyle,
  bodyLineHeight,
  quoteTextStyle,
  scaleFactor,
  lineHeightMult,
  isEditing,
  isHeadingFoldable,
  isHeadingCollapsed,
  isToggleOpen,
  rangeStart,
  rangeEnd,
  editingBlockRange,
  renderInlineBlockEditor,
  renderInline,
  onToggleHeadingFold,
  onToggleDetails,
  onHeadingMeasured,
  hasHeadingMeasureListener,
  onOpenLightbox,
  onOpenNode,
  onOpenWikilink,
  onOpenTag,
  onJumpToHeading,
  onHydrateNode,
  onSaveSyncedBody,
  onToggleTask,
  onRenderEmbedBlock,
  onTapBlock,
}: MarkdownBlockRowProps) {
  const { theme } = useTheme();
  const hasRange = rangeStart !== null && rangeEnd !== null;

  if (isEditing && renderInlineBlockEditor) {
    return <View>{renderInlineBlockEditor()}</View>;
  }

  switch (block.type) {
    case "embed": {
      const rendered = onRenderEmbedBlock?.(block.blockId);
      return rendered ? <View>{rendered}</View> : null;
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
      const fontSize = scaledFont(
        smallText ? Math.max(12, baseFontSize - 2) : baseFontSize,
        scaleFactor,
      );
      const toggleFold = () => {
        void Haptics.selectionAsync();
        onToggleHeadingFold(bIdx);
      };
      return (
        <View
          style={[
            styles.headingRow,
            { marginTop: bIdx === 0 ? 0 : block.level >= 5 ? 8 : 12 },
          ]}
          onLayout={
            hasHeadingMeasureListener
              ? (e) => onHeadingMeasured(block.slug, e.nativeEvent.layout.y)
              : undefined
          }
        >
          <Pressable
            onPress={toggleFold}
            hitSlop={8}
            disabled={!isHeadingFoldable}
            accessibilityRole="button"
            accessibilityLabel={isHeadingCollapsed ? `Expand ${block.text}` : `Collapse ${block.text}`}
            style={[
              styles.headingFoldBtn,
              { opacity: isHeadingFoldable ? 0.72 : 0.16 },
            ]}
          >
            {isHeadingCollapsed ? (
              <IconChevronRight size={14} color={theme.textMuted} />
            ) : (
              <IconChevronDown size={14} color={theme.textMuted} />
            )}
          </Pressable>
          <Pressable
            style={{ flex: 1, minWidth: 0 }}
            disabled={!onTapBlock || !hasRange}
            onPress={() => {
              if (onTapBlock && rangeStart !== null && rangeEnd !== null) {
                onTapBlock(rangeStart, rangeEnd);
              }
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
          {isHeadingCollapsed ? (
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
      return (
        <Pressable
          disabled={!onTapBlock || !hasRange}
          onPress={() => {
            if (onTapBlock && rangeStart !== null && rangeEnd !== null) {
              onTapBlock(rangeStart, rangeEnd);
            }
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
      const summaryFontSize = scaledFont(
        smallText ? Math.max(12.5, summaryBaseSize - 1.5) : summaryBaseSize,
        scaleFactor,
      );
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
              onToggleDetails(bIdx, !isToggleOpen);
            }}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 }}
          >
            <Text
              style={{
                color: theme.textMuted,
                fontSize: toggleHeadingLevel > 0 ? 15 : 13,
              }}
            >
              {isToggleOpen ? "▾" : "▸"}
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
          {isToggleOpen && block.body ? (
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
                  onTapBlock={onTapBlock}
                  editingBlockRange={editingBlockRange}
                  renderInlineBlockEditor={renderInlineBlockEditor}
                  pageFont={pageFont}
                  smallText={smallText}
                  _nestDepth={_nestDepth + 1}
                  _resolvedLinkSet={resolvedLinkSet}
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
      const docHeadings = allBlocks.filter(
        (b): b is Extract<MdBlock, { type: "heading" }> => b.type === "heading",
      );
      const minLvl = docHeadings.length > 0 ? Math.min(...docHeadings.map((h) => h.level)) : 1;
      return (
        <View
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
        return <MermaidBlock code={block.text} />;
      }
      if (block.lang === "math" || block.lang === "latex" || block.lang === "katex") {
        return <MathBlock latex={block.text} />;
      }
      return <CodeBlock lang={block.lang} code={block.text} />;

    case "math":
      return <MathBlock latex={block.latex} />;

    case "transclusion":
      return (
        <TransclusionCard
          target={block.target}
          allNodes={allNodes ?? []}
          currentNode={currentNode}
          currentBodyMd={text}
          server={server}
          onOpenNode={onOpenNode}
          onOpenWikilink={onOpenWikilink}
          onHydrateNode={onHydrateNode}
          onSaveSyncedBody={onSaveSyncedBody}
          onZoomImage={(source, alt) =>
            onOpenLightbox({ items: [{ source, alt }], index: 0 })
          }
        />
      );

    case "hr":
      return <View style={[styles.hr, { backgroundColor: theme.border }]} />;

    case "quote": {
      return (
        <Pressable
          disabled={!onTapBlock || !hasRange}
          onPress={() => {
            if (onTapBlock && rangeStart !== null && rangeEnd !== null) {
              onTapBlock(rangeStart, rangeEnd);
            }
          }}
          style={[
            styles.quote,
            { borderLeftColor: theme.borderStrong, backgroundColor: theme.bgCard },
          ]}
        >
          <Text
            selectable={!onTapBlock}
            style={[styles.quoteText, fontFamilyStyle, quoteTextStyle, { color: theme.textSoft }]}
          >
            {renderInline(block.text)}
          </Text>
        </Pressable>
      );
    }

    case "callout": {
      const calloutBodyStart = block.bodyStartLine;
      const calloutSourceLines =
        calloutBodyStart !== undefined && block.text
          ? block.text.split("\n").map((_, idx) => {
              const localIdx = calloutBodyStart + idx;
              if (!sourceLines) return localIdx;
              return localIdx < sourceLines.length ? sourceLines[localIdx] : -1;
            })
          : undefined;
      return (
        <CalloutBlock
          kind={block.kind}
          title={block.title}
          collapsible={block.collapsible}
          defaultCollapsed={block.defaultCollapsed}
        >
          {block.text ? (
            _nestDepth < 6 ? (
              <MarkdownView
                text={block.text}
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
                sourceLines={calloutSourceLines}
                onRenderEmbedBlock={onRenderEmbedBlock}
                pageFont={pageFont}
                smallText={smallText}
                _nestDepth={_nestDepth + 1}
                _resolvedLinkSet={resolvedLinkSet}
              />
            ) : (
              <Text
                selectable
                style={[styles.quoteText, fontFamilyStyle, quoteTextStyle, { color: theme.textSoft }]}
              >
                {renderInline(block.text)}
              </Text>
            )
          ) : null}
        </CalloutBlock>
      );
    }

    case "list":
      return (
        <View style={styles.list}>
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
                <Text
                  style={[
                    styles.listMarker,
                    {
                      color: theme.textMuted,
                      fontSize: scaledFont(14.5, scaleFactor),
                      lineHeight: bodyLineHeight,
                    },
                  ]}
                >
                  {item.marker}
                </Text>
              )}
              <Text
                selectable
                style={[
                  styles.listText,
                  fontFamilyStyle,
                  bodyTextStyle,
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
        <PaginatedMarkdownTable
          headers={block.headers}
          rows={block.rows}
          smallText={smallText}
          scaleFactor={scaleFactor}
          lineHeightMult={lineHeightMult}
          fontFamilyStyle={fontFamilyStyle}
          renderInline={renderInline}
        />
      );

    case "externalEmbed":
      return <ExternalEmbedCard embed={block.embed} server={server} />;

    case "image": {
      // MOB-SEC-01: Only attach Bearer auth header on exact same-origin server URLs
      const source = resolveMarkdownImageSource(block.url, server);
      if (!source) return null;
      const widthMatch = /^(.*?)\|(\d{2,4})(?:x\d{2,4})?$/.exec(block.alt || "");
      const cleanAlt = widthMatch ? widthMatch[1].trim() : block.alt;
      const customWidth = widthMatch ? Math.max(80, Math.min(360, Number(widthMatch[2]))) : undefined;
      const galleryIdx = galleryImages.findIndex(
        (g) => g.rawUrl === block.url && g.alt === cleanAlt,
      );
      return (
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenLightbox({
              items:
                galleryImages.length > 0
                  ? galleryImages
                  : [{ source, alt: cleanAlt, rawUrl: block.url }],
              index: galleryIdx >= 0 ? galleryIdx : 0,
            });
          }}
          style={[
            styles.imageWrap,
            { borderColor: theme.border, backgroundColor: theme.bgCard },
            customWidth ? { maxWidth: customWidth, alignSelf: "flex-start" as const } : null,
          ]}
        >
          <CachedAuthImage
            source={source}
            alt={cleanAlt}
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
});

export interface MarkdownRenderContext {
  resolvedLinkSet: Set<string>;
  fontFamilyStyle?: { fontFamily: string };
  bodyTextStyle: { fontSize: number; lineHeight: number };
  bodyLineHeight: number;
  quoteTextStyle: { fontSize: number; lineHeight: number };
  scaleFactor: number;
  lineHeightMult: number;
  renderInline: (input: string, depth?: number) => React.ReactNode[];
}

export function useMarkdownRenderContext({
  allNodes,
  resolvedLinkSet: passedResolvedLinkSet,
  pageFont,
  smallText = false,
  onJumpToHeading,
  onOpenWikilink,
  onOpenTag,
}: {
  allNodes?: TrackrNode[];
  resolvedLinkSet?: Set<string>;
  pageFont?: "sans" | "serif" | "mono";
  smallText?: boolean;
  onJumpToHeading?: (slug: string) => void;
  onOpenWikilink?: (target: string) => void;
  onOpenTag?: (tag: string) => void;
}): MarkdownRenderContext {
  const { theme, editorFont, lineHeightMult, scaleFactor } = useTheme();
  const effectiveFont = pageFont ?? editorFont;

  const builtLinkSet = useMemo(
    () => (passedResolvedLinkSet ? null : buildResolvedLinkSet(allNodes)),
    [passedResolvedLinkSet, allNodes],
  );
  const resolvedLinkSet = passedResolvedLinkSet ?? builtLinkSet!;
  const hasNodeIndex = Boolean(
    passedResolvedLinkSet || (allNodes && allNodes.length > 0),
  );

  const resolvedFontFamily = getEditorFontFamily(effectiveFont);
  const fontFamilyStyle = useMemo(
    () => (resolvedFontFamily ? { fontFamily: resolvedFontFamily } : undefined),
    [resolvedFontFamily],
  );
  const bodyFontSize = scaledFont(smallText ? 13.5 : 15, scaleFactor);
  const bodyLineHeight = Math.round(bodyFontSize * lineHeightMult);
  const bodyTextStyle = useMemo(
    () => ({ fontSize: bodyFontSize, lineHeight: bodyLineHeight }),
    [bodyFontSize, bodyLineHeight],
  );
  const quoteFontSize = scaledFont(smallText ? 13 : 14.5, scaleFactor);
  const quoteLineHeight = Math.round(quoteFontSize * lineHeightMult);
  const quoteTextStyle = useMemo(
    () => ({ fontSize: quoteFontSize, lineHeight: quoteLineHeight }),
    [quoteFontSize, quoteLineHeight],
  );

  const inlineThemeStyles = useMemo(() => {
    const inlineSize = scaledFont(13, scaleFactor);
    const textColors: Record<string, { color: string }> = {};
    for (const [k, v] of Object.entries(MOBILE_TEXT_COLORS)) {
      textColors[k] = { color: v };
    }
    const bgColors: Record<string, object[]> = {};
    for (const [k, v] of Object.entries(MOBILE_BG_COLORS)) {
      bgColors[k] = [styles.highlight, { backgroundColor: v, color: theme.text }];
    }
    return {
      dateChipSoft: {
        color: theme.textSoft,
        backgroundColor: theme.bgElevated,
        fontWeight: "600" as const,
        fontSize: inlineSize,
      },
      dateChipAccent: {
        color: theme.accent,
        backgroundColor: theme.bgElevated,
        fontWeight: "600" as const,
        fontSize: inlineSize,
      },
      dateChipWarn: {
        color: theme.warn,
        backgroundColor: theme.bgElevated,
        fontWeight: "600" as const,
        fontSize: inlineSize,
      },
      dateChipErr: {
        color: theme.err,
        backgroundColor: theme.bgElevated,
        fontWeight: "600" as const,
        fontSize: inlineSize,
      },
      textColors,
      fallbackTextColor: { color: theme.text },
      bgColors,
      fallbackBgColor: [
        styles.highlight,
        { backgroundColor: theme.accentBg, color: theme.text },
      ],
      wikilinkResolved: [styles.wikilink, { color: theme.accent }],
      wikilinkUnresolved: [styles.wikilink, styles.unresolvedWikilink, { color: theme.textMuted }],
      footnoteBadge: [
        styles.footnoteBadge,
        { color: theme.accent, backgroundColor: theme.accentBg },
      ],
      link: [styles.link, { color: theme.accent }],
      highlight: [
        styles.highlight,
        {
          backgroundColor:
            theme.mode === "light" ? "rgba(250, 204, 21, 0.35)" : "rgba(234, 179, 8, 0.28)",
          color: theme.text,
        },
      ],
      tagPill: [
        styles.tagPill,
        { color: theme.accent, backgroundColor: theme.accentBg, fontSize: inlineSize },
      ],
      inlineMath: [
        styles.inlineCode,
        { backgroundColor: theme.bgCode, color: theme.accent, fontSize: inlineSize },
      ],
      inlineCode: [
        styles.inlineCode,
        { backgroundColor: theme.bgCode, color: theme.text, fontSize: inlineSize },
      ],
      boldItalic: [styles.bold, styles.italic, { color: theme.text }],
      bold: [styles.bold, { color: theme.text }],
      strike: [styles.strike, { color: theme.textMuted }],
    };
  }, [theme, scaleFactor]);

  const renderInline = useCallback(
    (input: string, depth = 0): React.ReactNode[] => {
      if (!input) return [];
      if (depth > 4) return [<Text key="leaf">{input}</Text>];
      const parts = splitInlineMarkdownCached(input);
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
          let chipStyle = inlineThemeStyles.dateChipSoft;
          if (diffDays === 0) {
            label = "Today";
            chipStyle = inlineThemeStyles.dateChipAccent;
          } else if (diffDays === 1) {
            label = "Tomorrow";
            chipStyle = inlineThemeStyles.dateChipWarn;
          } else if (diffDays === -1) {
            label = "Yesterday";
            chipStyle = inlineThemeStyles.dateChipErr;
          } else if (diffDays > 1 && diffDays <= 7) {
            label = `In ${diffDays}d`;
            chipStyle = inlineThemeStyles.dateChipWarn;
          } else if (diffDays < -1 && diffDays >= -7) {
            label = `${Math.abs(diffDays)}d ago`;
            chipStyle = inlineThemeStyles.dateChipErr;
          } else if (!Number.isNaN(target.getTime())) {
            label = target.toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
              ...(y === today.getFullYear() ? {} : { year: "numeric" }),
            });
            if (diffDays < 0) chipStyle = inlineThemeStyles.dateChipErr;
          }
          return (
            <Text key={idx} style={chipStyle}>
              {` 📅 ${label} `}
            </Text>
          );
        }

        // {c:color}...{/c}
        const colorMatch = /^\{c:(gray|brown|orange|yellow|green|blue|purple|pink|red)\}([\s\S]*)\{\/c\}$/.exec(part);
        if (colorMatch) {
          return (
            <Text key={idx} style={inlineThemeStyles.textColors[colorMatch[1]] ?? inlineThemeStyles.fallbackTextColor}>
              {renderInline(colorMatch[2], depth + 1)}
            </Text>
          );
        }

        // {bg:color}...{/bg}
        const bgMatch = /^\{bg:(gray|brown|orange|yellow|green|blue|purple|pink|red)\}([\s\S]*)\{\/bg\}$/.exec(part);
        if (bgMatch) {
          return (
            <Text
              key={idx}
              style={inlineThemeStyles.bgColors[bgMatch[1]] ?? inlineThemeStyles.fallbackBgColor}
            >
              {renderInline(bgMatch[2], depth + 1)}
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
              style={resolved ? inlineThemeStyles.wikilinkResolved : inlineThemeStyles.wikilinkUnresolved}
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
            <Text key={idx} style={inlineThemeStyles.footnoteBadge}>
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
              style={inlineThemeStyles.link}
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
              {renderInline(label, depth + 1)}
            </Text>
          );
        }

        // ==highlight==
        if (part.startsWith("==") && part.endsWith("==") && part.length >= 5) {
          return (
            <Text key={idx} style={inlineThemeStyles.highlight}>
              {renderInline(part.slice(2, -2), depth + 1)}
            </Text>
          );
        }

        // #tag
        if (/^#[A-Za-z][A-Za-z0-9_/-]*$/.test(part)) {
          return (
            <Text
              key={idx}
              style={inlineThemeStyles.tagPill}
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
            <Text key={idx} style={inlineThemeStyles.inlineMath}>
              {formatLatexMath(part.slice(1, -1))}
            </Text>
          );
        }

        // `inline code`
        if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
          return (
            <Text key={idx} style={inlineThemeStyles.inlineCode}>
              {part.slice(1, -1)}
            </Text>
          );
        }

        // ***bold italic***
        if (part.startsWith("***") && part.endsWith("***") && part.length >= 7) {
          return (
            <Text key={idx} style={inlineThemeStyles.boldItalic}>
              {renderInline(part.slice(3, -3), depth + 1)}
            </Text>
          );
        }

        // **bold** or __bold__
        if (
          ((part.startsWith("**") && part.endsWith("**")) ||
            (part.startsWith("__") && part.endsWith("__"))) &&
          part.length >= 5
        ) {
          return (
            <Text key={idx} style={inlineThemeStyles.bold}>
              {renderInline(part.slice(2, -2), depth + 1)}
            </Text>
          );
        }

        // ~~strike~~
        if (part.startsWith("~~") && part.endsWith("~~") && part.length >= 5) {
          return (
            <Text key={idx} style={inlineThemeStyles.strike}>
              {renderInline(part.slice(2, -2), depth + 1)}
            </Text>
          );
        }

        // *italic* or _italic_
        if (
          ((part.startsWith("*") && part.endsWith("*")) ||
            (part.startsWith("_") && part.endsWith("_"))) &&
          part.length >= 3
        ) {
          return (
            <Text key={idx} style={styles.italic}>
              {renderInline(part.slice(1, -1), depth + 1)}
            </Text>
          );
        }

        return <Text key={idx}>{part}</Text>;
      });
    },
    [
      inlineThemeStyles,
      hasNodeIndex,
      resolvedLinkSet,
      onJumpToHeading,
      onOpenWikilink,
      onOpenTag,
    ],
  );

  return {
    resolvedLinkSet,
    fontFamilyStyle,
    bodyTextStyle,
    bodyLineHeight,
    quoteTextStyle,
    scaleFactor,
    lineHeightMult,
    renderInline,
  };
}

export const MarkdownFootnotesSection = memo(function MarkdownFootnotesSection({
  footnotes,
  fontFamilyStyle,
  scaleFactor,
  renderInline,
}: {
  footnotes: Array<{ id: string; text: string }>;
  fontFamilyStyle?: { fontFamily: string };
  scaleFactor: number;
  renderInline: (input: string, depth?: number) => React.ReactNode[];
}) {
  const { theme } = useTheme();
  if (footnotes.length === 0) return null;
  return (
    <View style={[styles.footnotesWrap, { borderTopColor: theme.border }]}>
      {footnotes.map((fn) => (
        <View key={fn.id} style={styles.footnoteRow}>
          <Text style={[styles.footnoteKey, { color: theme.accent }]}>[{fn.id}]</Text>
          <Text
            selectable
            style={[
              styles.footnoteText,
              fontFamilyStyle,
              {
                color: theme.textMuted,
                fontSize: scaledFont(13, scaleFactor),
                lineHeight: Math.round(scaledFont(13, scaleFactor) * 1.46),
              },
            ]}
          >
            {renderInline(fn.text)}
          </Text>
        </View>
      ))}
    </View>
  );
});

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
  editingBlockRange,
  renderInlineBlockEditor,
  pageFont,
  smallText = false,
  flushRenderNonce = 0,
  _nestDepth = 0,
  _resolvedLinkSet,
}: MarkdownViewProps) {
  const { theme, editorFont, lineHeightMult, scaleFactor } = useTheme();
  const effectiveFont = pageFont ?? editorFont;
  const prevBlocksRef = useRef<MdBlock[]>([]);
  const { blocks, footnotes } = useMemo(() => {
    const parsed = parseBlocksAndFootnotes(text || "");
    const prev = prevBlocksRef.current;
    const stabilized = parsed.blocks.map((blk, idx) => {
      const old = prev[idx];
      return old && mdBlocksShallowEqual(old, blk) ? old : blk;
    });
    prevBlocksRef.current = stabilized;
    return { blocks: stabilized, footnotes: parsed.footnotes };
  }, [text]);
  const [toggleOpenMap, setToggleOpenMap] = useState<Record<number, boolean>>({});
  const [collapsedHeadings, setCollapsedHeadings] = useState<Record<number, boolean>>({});
  const headingPositionsRef = useRef<Record<string, number>>({});
  const [lightboxState, setLightboxState] = useState<{
    items: LightboxImageItem[];
    index: number;
  } | null>(null);

  const shouldProgressiveRender =
    _nestDepth === 0 && blocks.length > PROGRESSIVE_BLOCK_THRESHOLD;
  const [renderedBlockLimit, setRenderedBlockLimit] = useState<number>(() =>
    shouldProgressiveRender ? PROGRESSIVE_INITIAL_BATCH : blocks.length,
  );

  useEffect(() => {
    headingPositionsRef.current = {};
  }, [text]);

  useEffect(() => {
    if (!shouldProgressiveRender) {
      setRenderedBlockLimit(blocks.length);
      return;
    }
    setRenderedBlockLimit(PROGRESSIVE_INITIAL_BATCH);
    let rafId: number | null = null;
    let alive = true;
    const step = () => {
      if (!alive) return;
      setRenderedBlockLimit((prev) => {
        const next = Math.min(blocks.length, prev + PROGRESSIVE_CHUNK_SIZE);
        if (next < blocks.length) {
          rafId = requestAnimationFrame(step);
        }
        return next;
      });
    };
    rafId = requestAnimationFrame(step);
    return () => {
      alive = false;
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [text, blocks.length, shouldProgressiveRender]);

  // Immediately flush progressive rendering when jumping to a heading or starting inline edit
  useEffect(() => {
    if (flushRenderNonce > 0 || editingBlockRange) {
      setRenderedBlockLimit(blocks.length);
    }
  }, [flushRenderNonce, editingBlockRange, blocks.length]);

  const handleJumpToHeading = useCallback(
    (slug: string) => {
      setRenderedBlockLimit(blocks.length);
      onJumpToHeading?.(slug);
    },
    [blocks.length, onJumpToHeading],
  );

  const {
    resolvedLinkSet,
    fontFamilyStyle,
    bodyTextStyle,
    bodyLineHeight,
    quoteTextStyle,
    renderInline,
  } = useMarkdownRenderContext({
    allNodes,
    resolvedLinkSet: _resolvedLinkSet,
    pageFont,
    smallText,
    onJumpToHeading: handleJumpToHeading,
    onOpenWikilink,
    onOpenTag,
  });

  const { visibleIndices, foldableHeadings } = useMemo(
    () => computeHeadingFoldState(blocks, collapsedHeadings),
    [blocks, collapsedHeadings],
  );

  // Collect all images in this MarkdownView so tapping any image opens a swipeable gallery
  const galleryImages = useMemo<LightboxImageItem[]>(() => {
    const out: LightboxImageItem[] = [];
    for (const b of blocks) {
      if (b.type !== "image") continue;
      const src = resolveMarkdownImageSource(b.url, server);
      if (!src) continue;
      const widthMatch = /^(.*?)\|(\d{2,4})(?:x\d{2,4})?$/.exec(b.alt || "");
      const cleanAlt = widthMatch ? widthMatch[1].trim() : b.alt;
      out.push({ source: src, alt: cleanAlt, rawUrl: b.url });
    }
    return out;
  }, [blocks, server]);

  const handleToggleHeadingFold = useCallback((bIdx: number) => {
    setCollapsedHeadings((prev) => ({ ...prev, [bIdx]: !prev[bIdx] }));
  }, []);

  const handleToggleDetails = useCallback((bIdx: number, nextOpen: boolean) => {
    setToggleOpenMap((prev) => ({ ...prev, [bIdx]: nextOpen }));
  }, []);

  const onHeadingLayoutRef = useRef(onHeadingLayout);
  onHeadingLayoutRef.current = onHeadingLayout;
  const onHeadingsMeasuredRef = useRef(onHeadingsMeasured);
  onHeadingsMeasuredRef.current = onHeadingsMeasured;

  const handleHeadingMeasured = useCallback((slug: string, y: number) => {
    onHeadingLayoutRef.current?.(slug, y);
    if (onHeadingsMeasuredRef.current) {
      headingPositionsRef.current[slug] = y;
      onHeadingsMeasuredRef.current({ ...headingPositionsRef.current });
    }
  }, []);

  const hasHeadingMeasureListener = Boolean(onHeadingLayout || onHeadingsMeasured);

  if (blocks.length === 0 && footnotes.length === 0) return null;

  const mapBlockRange = (startLine?: number, endLine?: number): [number, number] | null => {
    if (startLine === undefined || endLine === undefined) return null;
    if (!sourceLines) return [startLine, endLine];
    const rs = sourceLines[startLine];
    const re = sourceLines[endLine];
    if (typeof rs !== "number" || rs < 0 || typeof re !== "number" || re < 0) return null;
    return [rs, re];
  };

  const effectiveLimit = Math.min(blocks.length, renderedBlockLimit);
  const visibleBlocks =
    effectiveLimit < blocks.length ? blocks.slice(0, effectiveLimit) : blocks;

  return (
    <View style={styles.root}>
      {visibleBlocks.map((block, bIdx) => {
        if (!visibleIndices.has(bIdx)) return null;
        const range =
          "startLine" in block && "endLine" in block
            ? mapBlockRange(block.startLine, block.endLine)
            : null;
        const isEditing = Boolean(
          editingBlockRange &&
            renderInlineBlockEditor &&
            range &&
            range[0] === editingBlockRange.startLine &&
            range[1] === editingBlockRange.endLine,
        );
        const isToggleOpen =
          block.type === "toggle" ? (toggleOpenMap[bIdx] ?? block.defaultOpen) : false;
        const isHeadingFoldable =
          block.type === "heading" ? foldableHeadings.has(bIdx) : false;
        const isHeadingCollapsed =
          block.type === "heading" ? Boolean(collapsedHeadings[bIdx]) : false;

        return (
          <MarkdownBlockRow
            key={bIdx}
            block={block}
            bIdx={bIdx}
            allBlocks={block.type === "toc" ? blocks : EMPTY_BLOCKS}
            text={block.type === "transclusion" ? text : ""}
            server={server}
            allNodes={allNodes}
            currentNode={currentNode}
            sourceLines={sourceLines}
            resolvedLinkSet={resolvedLinkSet}
            galleryImages={block.type === "image" ? galleryImages : EMPTY_GALLERY_IMAGES}
            pageFont={pageFont}
            smallText={smallText}
            _nestDepth={_nestDepth}
            fontFamilyStyle={fontFamilyStyle}
            bodyTextStyle={bodyTextStyle}
            bodyLineHeight={bodyLineHeight}
            quoteTextStyle={quoteTextStyle}
            scaleFactor={scaleFactor}
            lineHeightMult={lineHeightMult}
            isEditing={isEditing}
            isHeadingFoldable={isHeadingFoldable}
            isHeadingCollapsed={isHeadingCollapsed}
            isToggleOpen={isToggleOpen}
            rangeStart={range ? range[0] : null}
            rangeEnd={range ? range[1] : null}
            editingBlockRange={isEditing || block.type === "toggle" ? editingBlockRange : null}
            renderInlineBlockEditor={
              isEditing || block.type === "toggle" ? renderInlineBlockEditor : undefined
            }
            renderInline={renderInline}
            onToggleHeadingFold={handleToggleHeadingFold}
            onToggleDetails={handleToggleDetails}
            onHeadingMeasured={handleHeadingMeasured}
            hasHeadingMeasureListener={hasHeadingMeasureListener}
            onOpenLightbox={setLightboxState}
            onOpenNode={onOpenNode}
            onOpenWikilink={onOpenWikilink}
            onOpenTag={onOpenTag}
            onJumpToHeading={onJumpToHeading ? handleJumpToHeading : undefined}
            onHydrateNode={onHydrateNode}
            onSaveSyncedBody={onSaveSyncedBody}
            onToggleTask={onToggleTask}
            onRenderEmbedBlock={onRenderEmbedBlock}
            onTapBlock={onTapBlock}
          />
        );
      })}

      {/* Footnotes Section */}
      {footnotes.length > 0 && (
        <MarkdownFootnotesSection
          footnotes={footnotes}
          fontFamilyStyle={fontFamilyStyle}
          scaleFactor={scaleFactor}
          renderInline={renderInline}
        />
      )}

      {/* Cross-Platform Swipeable & Zoomable Image Gallery Lightbox */}
      {lightboxState ? (
        <ImageLightboxModal
          items={lightboxState.items}
          initialIndex={lightboxState.index}
          onClose={() => setLightboxState(null)}
        />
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
    fontFamily: MONO_FONT_FAMILY,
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
  codeLang: { fontSize: 11.5, fontFamily: MONO_FONT_FAMILY, fontWeight: "600" },
  codeCopy: { fontSize: 11.5, fontWeight: "600" },
  codeText: {
    fontFamily: MONO_FONT_FAMILY,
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
  imageLoaderHost: {
    position: "relative",
    overflow: "hidden",
  },
  imageLoadingOverlay: {
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
  },
  imageFallback: {
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 16,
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
    backgroundColor: "rgba(0,0,0,0.94)",
    justifyContent: "space-between",
  },
  lightboxTopBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 10,
    zIndex: 20,
  },
  lightboxCounterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  lightboxCounterTxt: {
    color: "#ffffff",
    fontSize: 12.5,
    fontWeight: "600",
  },
  lightboxIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(255,255,255,0.16)",
    alignItems: "center",
    justifyContent: "center",
  },
  lightboxStage: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  lightboxImgWrap: {
    justifyContent: "center",
    alignItems: "center",
  },
  lightboxNavBtn: {
    position: "absolute",
    top: "50%",
    marginTop: -22,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(255,255,255,0.16)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 20,
  },
  lightboxNavLeft: {
    left: 12,
  },
  lightboxNavRight: {
    right: 12,
  },
  lightboxCaption: {
    color: "rgba(255,255,255,0.88)",
    fontSize: 13.5,
    textAlign: "center",
  },
  lightboxHint: {
    color: "rgba(255,255,255,0.48)",
    fontSize: 11.5,
    textAlign: "center",
  },
});
