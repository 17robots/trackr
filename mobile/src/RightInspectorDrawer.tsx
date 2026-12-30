import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IconChevronDown, IconChevronRight, IconHash, IconSearch, IconX } from "./Icons";
import { slugifyHeading } from "./MarkdownView";
import { LocalGraphCanvas } from "./PageExtrasModals";
import {
  getNodeBodyStoreVersion,
  resolveEffectiveNodeBody,
  resolveNodeBodyState,
  useNodeBody,
} from "./nodeBodyStore";
import { useActiveHeadingSlug } from "./pageScrollStore";
import { useTheme } from "./theme";
import {
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  makeSnippet,
  parseMobilePageComments,
  parseNodeAliases,
  type AiCitation,
  type AiProviderConnection,
  type AiProvidersResponse,
  type AiResponse,
  type MobilePageComment,
  type TrackrNode,
  type VaultMetaIndex,
} from "./types";

export interface AskVaultChatTurn {
  id: number;
  role: "user" | "assistant";
  text: string;
  citations?: AiCitation[];
  model?: string;
  connection?: string;
  error?: string;
}

export interface AskVaultRequestInput {
  connection?: string;
  model?: string;
  question: string;
  active_node_id?: number;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
}

/**
 * Builds clean alternating user/assistant history for Ask Vault requests.
 * Drops failed assistant turns AND their preceding orphaned user turns so providers
 * with strict role alternation (Anthropic, Gemini) never wedge after an error.
 */
export function buildAskVaultHistory(
  turns: ReadonlyArray<Pick<AskVaultChatTurn, "role" | "text" | "error">>,
  maxMessages = 8,
): Array<{ role: "user" | "assistant"; content: string }> {
  const clean: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    const content = (t.text || "").trim();
    if (t.role === "user") {
      if (t.error || !content) continue;
      // If previous entry was also a user turn without an assistant reply, replace it
      if (clean.length > 0 && clean[clean.length - 1].role === "user") {
        clean.pop();
      }
      clean.push({ role: "user", content });
    } else {
      if (t.error || !content) {
        // Drop the orphaned user turn that triggered this failed assistant turn
        if (clean.length > 0 && clean[clean.length - 1].role === "user") {
          clean.pop();
        }
        continue;
      }
      if (clean.length === 0 || clean[clean.length - 1].role !== "user") {
        // Ignore stray assistant message without a preceding user turn
        continue;
      }
      clean.push({ role: "assistant", content });
    }
  }
  // Never end history on an unanswered user turn (the caller appends the new user question)
  while (clean.length > 0 && clean[clean.length - 1].role === "user") {
    clean.pop();
  }
  const sliced = clean.slice(-maxMessages);
  // Ensure the sliced window starts on a user turn
  while (sliced.length > 0 && sliced[0].role !== "user") {
    sliced.shift();
  }
  return sliced;
}

/** Splits Ask Vault answer text into plain segments and clickable [[Page Title|Alias]] wikilinks. */
export function splitAskVaultWikilinks(
  text: string,
): Array<{ kind: "text" | "link"; value: string; target?: string }> {
  const out: Array<{ kind: "text" | "link"; value: string; target?: string }> = [];
  const re = /\[\[([^\[\]|]+)(?:\|([^\[\]]+))?\]\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push({ kind: "text", value: text.slice(last, m.index) });
    const target = (m[1] ?? "").trim();
    const label = (m[2] ?? target).trim();
    out.push({ kind: "link", value: label, target });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", value: text.slice(last) });
  return out;
}

export type MobileRightTab =
  | "outline"
  | "backlinks"
  | "links"
  | "tags"
  | "graph"
  | "ai"
  | "comments"
  | "props";

export interface DrawerHeadingTarget {
  text: string;
  level: number;
  slug: string;
  line?: number;
}

export interface LinkedMentionGroup {
  sourceNode: TrackrNode;
  snippets: string[];
}

export interface IncomingUnlinkedMention {
  sourceNode: TrackrNode;
  matchedText: string;
  snippet: string;
}

export interface OutgoingUnlinkedMention {
  targetNode: TrackrNode;
  matchedText: string;
  snippet: string;
}

export interface NestedTagNode {
  name: string;
  fullPath: string;
  directCount: number;
  totalCount: number;
  children: NestedTagNode[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Masks fenced code blocks, inline code, wikilinks, markdown links, and URLs with spaces (preserving indices). */
function maskNonProseRanges(body: string): string {
  if (!body) return "";
  const blank = (m: string) => " ".repeat(m.length);
  return body
    .replace(/```[\s\S]*?```/g, blank)
    .replace(/`[^`\n]+`/g, blank)
    .replace(/!?\[\[[^\]]+\]\]/g, blank)
    .replace(/!\[[^\]]*\]\([^)]+\)/g, blank)
    .replace(/\[[^\]]+\]\([^)]+\)/g, blank)
    .replace(/https?:\/\/\S+/gi, blank);
}

function buildWordMatchRegex(term: string): RegExp {
  const esc = escapeRegExp(term.trim());
  const startsWord = /^[A-Za-z0-9_]/.test(term.trim());
  const endsWord = /[A-Za-z0-9_]$/.test(term.trim());
  const pre = startsWord ? "(?<![A-Za-z0-9_])" : "";
  const post = endsWord ? "(?![A-Za-z0-9_])" : "";
  return new RegExp(`${pre}${esc}${post}`, "i");
}

const WIKILINK_EXTRACT_RE = /!?\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]\n]+)?\]\]/g;
const INLINE_TAG_RE = /(?:^|(?<=\s))#([A-Za-z][A-Za-z0-9_/-]*)/g;

function isInspectorWordCode(c: number): boolean {
  return (
    (c >= 97 && c <= 122) || // a-z
    (c >= 65 && c <= 90) || // A-Z
    (c >= 48 && c <= 57) || // 0-9
    c === 95 // _
  );
}

function extractInspectorWordTokens(text: string, minLen = 2): string[] {
  const len = text.length;
  const set = new Set<string>();
  let i = 0;
  while (i < len) {
    while (i < len && !isInspectorWordCode(text.charCodeAt(i))) i += 1;
    const start = i;
    let hasUpper = false;
    while (i < len) {
      const c = text.charCodeAt(i);
      if (!isInspectorWordCode(c)) break;
      if (c >= 65 && c <= 90) hasUpper = true;
      i += 1;
    }
    if (i - start >= minLen) {
      const raw = text.slice(start, i);
      set.add(hasUpper ? raw.toLowerCase() : raw);
    }
  }
  return Array.from(set);
}

function intersectSortedNums(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const av = a[i];
    const bv = b[j];
    if (av === bv) {
      out.push(av);
      i += 1;
      j += 1;
    } else if (av < bv) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return out;
}

// --- Per-node & per-vault WeakMap caches for inspector backlinks, mentions, and tags ---

const nodeBacklinkTargetsCache = new WeakMap<
  TrackrNode,
  { body: string; props: TrackrNode["props"]; targets: string[] }
>();
const vaultBacklinkIndexCache = new WeakMap<
  TrackrNode[],
  { bodyRev: number; byTarget: Map<string, number[]> }
>();

function getNodeWikilinkTargets(node: TrackrNode, body: string): string[] {
  const hit = nodeBacklinkTargetsCache.get(node);
  if (hit && hit.body === body && hit.props === node.props) return hit.targets;

  const set = new Set<string>();
  if (body.includes("[[")) {
    WIKILINK_EXTRACT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = WIKILINK_EXTRACT_RE.exec(body)) !== null) {
      const target = m[1].split("^")[0].trim().toLowerCase();
      if (target) set.add(target);
    }
  }
  if (node.props) {
    for (const [k, v] of Object.entries(node.props)) {
      if (k.startsWith("_") || typeof v !== "string" || !v.includes("[[")) continue;
      WIKILINK_EXTRACT_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = WIKILINK_EXTRACT_RE.exec(v)) !== null) {
        const target = m[1].split("^")[0].trim().toLowerCase();
        if (target) set.add(target);
      }
    }
  }
  const targets = Array.from(set);
  nodeBacklinkTargetsCache.set(node, { body, props: node.props, targets });
  return targets;
}

function getVaultBacklinkIndex(allNodes: TrackrNode[]): Map<string, number[]> {
  const bodyRev = getNodeBodyStoreVersion();
  const cached = vaultBacklinkIndexCache.get(allNodes);
  if (cached && cached.bodyRev === bodyRev) return cached.byTarget;

  const byTarget = new Map<string, number[]>();
  for (let i = 0; i < allNodes.length; i += 1) {
    const n = allNodes[i];
    if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
    const body = resolveEffectiveNodeBody(n);
    const targets = getNodeWikilinkTargets(n, body);
    for (let t = 0; t < targets.length; t += 1) {
      const key = targets[t];
      let list = byTarget.get(key);
      if (!list) {
        list = [];
        byTarget.set(key, list);
      }
      list.push(i);
    }
  }
  vaultBacklinkIndexCache.set(allNodes, { bodyRev, byTarget });
  return byTarget;
}

const nodeIncomingTokensCache = new WeakMap<TrackrNode, { body: string; tokens: string[] }>();
const vaultIncomingPostingsCache = new WeakMap<
  TrackrNode[],
  { bodyRev: number; postings: Map<string, number[]> }
>();

function getNodeIncomingTokens(node: TrackrNode, body: string): string[] {
  const hit = nodeIncomingTokensCache.get(node);
  if (hit && hit.body === body) return hit.tokens;
  const tokens = extractInspectorWordTokens(body, 2);
  nodeIncomingTokensCache.set(node, { body, tokens });
  return tokens;
}

function getVaultIncomingPostings(allNodes: TrackrNode[]): Map<string, number[]> {
  const bodyRev = getNodeBodyStoreVersion();
  const cached = vaultIncomingPostingsCache.get(allNodes);
  if (cached && cached.bodyRev === bodyRev) return cached.postings;

  const postings = new Map<string, number[]>();
  for (let i = 0; i < allNodes.length; i += 1) {
    const n = allNodes[i];
    if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
    const body = resolveEffectiveNodeBody(n);
    if (!body) continue;
    const tokens = getNodeIncomingTokens(n, body);
    for (let t = 0; t < tokens.length; t += 1) {
      const tok = tokens[t];
      let list = postings.get(tok);
      if (!list) {
        list = [];
        postings.set(tok, list);
      }
      list.push(i);
    }
  }
  vaultIncomingPostingsCache.set(allNodes, { bodyRev, postings });
  return postings;
}

interface OutgoingNodeEntry {
  nodeIdx: number;
  node: TrackrNode;
  candidates: Array<{ raw: string; lower: string; re: RegExp | null }>;
}

interface VaultOutgoingMentionIndex {
  entries: OutgoingNodeEntry[];
  byFirstWord: Map<string, number[]>;
  nonWordEntryIndices: number[];
}

const vaultOutgoingMentionIndexCache = new WeakMap<TrackrNode[], VaultOutgoingMentionIndex>();

function getVaultOutgoingMentionIndex(allNodes: TrackrNode[]): VaultOutgoingMentionIndex {
  const cached = vaultOutgoingMentionIndexCache.get(allNodes);
  if (cached) return cached;

  const entries: OutgoingNodeEntry[] = [];
  const byFirstWord = new Map<string, number[]>();
  const nonWordEntryIndices: number[] = [];

  for (let i = 0; i < allNodes.length; i += 1) {
    const other = allNodes[i];
    if (isTrashedNode(other) || isTemplateNode(other) || isBackingList(other)) continue;
    const rawCands = [other.title, ...parseNodeAliases(other)]
      .map((s) => s.trim())
      .filter((s) => s.length >= 3);
    if (rawCands.length === 0) continue;

    const entryIdx = entries.length;
    const candidates = rawCands.map((raw) => ({
      raw,
      lower: raw.toLowerCase(),
      re: null as RegExp | null,
    }));
    entries.push({ nodeIdx: i, node: other, candidates });

    const seenWords = new Set<string>();
    let addedNonWord = false;
    for (let c = 0; c < candidates.length; c += 1) {
      const lower = candidates[c].lower;
      let wordEnd = 0;
      while (wordEnd < lower.length && isInspectorWordCode(lower.charCodeAt(wordEnd))) {
        wordEnd += 1;
      }
      if (wordEnd >= 1) {
        const firstWord = lower.slice(0, wordEnd);
        if (!seenWords.has(firstWord)) {
          seenWords.add(firstWord);
          let list = byFirstWord.get(firstWord);
          if (!list) {
            list = [];
            byFirstWord.set(firstWord, list);
          }
          list.push(entryIdx);
        }
      } else if (!addedNonWord) {
        addedNonWord = true;
        nonWordEntryIndices.push(entryIdx);
      }
    }
  }

  const built: VaultOutgoingMentionIndex = { entries, byFirstWord, nonWordEntryIndices };
  vaultOutgoingMentionIndexCache.set(allNodes, built);
  return built;
}

const nodeTagsCache = new WeakMap<
  TrackrNode,
  { body: string; props: TrackrNode["props"]; tags: string[] }
>();
const vaultTagTreeCache = new WeakMap<TrackrNode[], { bodyRev: number; tree: NestedTagNode[] }>();

function getNodeExtractedTags(node: TrackrNode, body: string): string[] {
  const hit = nodeTagsCache.get(node);
  if (hit && hit.body === body && hit.props === node.props) return hit.tags;

  const tags: string[] = [];
  if (body.includes("#")) {
    const stripped = body.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]+`/g, " ");
    INLINE_TAG_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = INLINE_TAG_RE.exec(stripped)) !== null) {
      tags.push(m[1]);
    }
  }
  const rawProp = node.props?.tags ?? node.props?.Tags;
  if (typeof rawProp === "string" && rawProp.trim()) {
    for (const tok of rawProp.split(/[,\s]+/)) {
      const cleaned = tok.replace(/^#+/, "").trim();
      if (cleaned && /^[A-Za-z][A-Za-z0-9_/-]*$/.test(cleaned)) {
        tags.push(cleaned);
      }
    }
  }
  nodeTagsCache.set(node, { body, props: node.props, tags });
  return tags;
}

/** Finds all notes linking to `currentNode` (matching title, aliases, or numeric ID) with context snippets per occurrence. */
export function collectLinkedMentionGroups(
  currentNode: TrackrNode,
  allNodes: TrackrNode[],
): LinkedMentionGroup[] {
  const names = new Set<string>(
    [currentNode.title, String(currentNode.id), ...parseNodeAliases(currentNode)]
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  if (names.size === 0) return [];

  const byTarget = getVaultBacklinkIndex(allNodes);
  const matchedIndexSet = new Set<number>();
  for (const name of names) {
    const list = byTarget.get(name);
    if (!list) continue;
    for (let i = 0; i < list.length; i += 1) {
      matchedIndexSet.add(list[i]);
    }
  }
  if (matchedIndexSet.size === 0) return [];

  const sortedIndices = Array.from(matchedIndexSet).sort((a, b) => a - b);
  const groups: LinkedMentionGroup[] = [];

  for (let idx = 0; idx < sortedIndices.length; idx += 1) {
    const n = allNodes[sortedIndices[idx]];
    if (n.id === currentNode.id || isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) {
      continue;
    }
    const snippets: string[] = [];
    const body = resolveEffectiveNodeBody(n);
    if (body.includes("[[")) {
      WIKILINK_EXTRACT_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = WIKILINK_EXTRACT_RE.exec(body)) !== null) {
        const target = m[1].split("^")[0].trim().toLowerCase();
        if (names.has(target)) {
          if (snippets.length < 6) {
            snippets.push(makeSnippet(body, m.index, m[0].length));
          }
        }
      }
    }
    if (n.props) {
      for (const [k, v] of Object.entries(n.props)) {
        if (k.startsWith("_") || typeof v !== "string") continue;
        if (v.includes("[[")) {
          WIKILINK_EXTRACT_RE.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = WIKILINK_EXTRACT_RE.exec(v)) !== null) {
            const target = m[1].split("^")[0].trim().toLowerCase();
            if (names.has(target)) {
              if (snippets.length < 6) {
                snippets.push(`${k}: ${v.trim()}`);
              }
              break;
            }
          }
        }
      }
    }
    if (snippets.length > 0) {
      groups.push({ sourceNode: n, snippets });
    }
  }
  return groups;
}

/** Finds incoming notes mentioning `currentNode`'s title or aliases in plain text outside `[[...]]`. */
export function collectIncomingUnlinkedMentions(
  currentNode: TrackrNode,
  allNodes: TrackrNode[],
): IncomingUnlinkedMention[] {
  const candidates = [currentNode.title, ...parseNodeAliases(currentNode)]
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);
  if (candidates.length === 0) return [];
  const candidatePairs = candidates.map((c) => ({
    needleLower: c.toLowerCase(),
    re: buildWordMatchRegex(c),
    tokens: extractInspectorWordTokens(c, 2),
  }));

  let candidateIndices: number[] | null = null;
  if (candidatePairs.every((p) => p.tokens.length > 0)) {
    const postings = getVaultIncomingPostings(allNodes);
    const perCandIndices: number[][] = [];
    for (let c = 0; c < candidatePairs.length; c += 1) {
      const toks = candidatePairs[c].tokens;
      const lists: number[][] = [];
      let missing = false;
      for (let t = 0; t < toks.length; t += 1) {
        const list = postings.get(toks[t]);
        if (!list || list.length === 0) {
          missing = true;
          break;
        }
        lists.push(list);
      }
      if (missing) continue;
      if (lists.length === 1) {
        perCandIndices.push(lists[0]);
      } else {
        lists.sort((a, b) => a.length - b.length);
        let acc = lists[0];
        for (let k = 1; k < lists.length && acc.length > 0; k += 1) {
          acc = intersectSortedNums(acc, lists[k]);
        }
        if (acc.length > 0) perCandIndices.push(acc);
      }
    }
    if (perCandIndices.length === 0) return [];
    if (perCandIndices.length === 1) {
      candidateIndices = perCandIndices[0];
    } else {
      const merged = new Set<number>();
      for (let i = 0; i < perCandIndices.length; i += 1) {
        const arr = perCandIndices[i];
        for (let j = 0; j < arr.length; j += 1) merged.add(arr[j]);
      }
      candidateIndices = Array.from(merged).sort((a, b) => a - b);
    }
  }

  const out: IncomingUnlinkedMention[] = [];
  const scanCount = candidateIndices !== null ? candidateIndices.length : allNodes.length;
  for (let i = 0; i < scanCount; i += 1) {
    const n = candidateIndices !== null ? allNodes[candidateIndices[i]] : allNodes[i];
    if (n.id === currentNode.id || isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) {
      continue;
    }
    const body = resolveEffectiveNodeBody(n);
    if (!body) continue;
    const bodyLower = body.toLowerCase();
    let matchedCandidates: Array<{ needleLower: string; re: RegExp }> | null = null;
    for (const pair of candidatePairs) {
      if (bodyLower.includes(pair.needleLower)) {
        if (!matchedCandidates) matchedCandidates = [];
        matchedCandidates.push(pair);
      }
    }
    if (!matchedCandidates) continue;

    const masked = maskNonProseRanges(body);
    for (const pair of matchedCandidates) {
      const m = pair.re.exec(masked);
      if (m && m.index >= 0) {
        const matchedText = body.slice(m.index, m.index + m[0].length);
        out.push({
          sourceNode: n,
          matchedText,
          snippet: makeSnippet(body, m.index, m[0].length),
        });
        break;
      }
    }
    if (out.length >= 40) break;
  }
  return out;
}

/** Finds other notes whose title or aliases appear unlinked inside `currentNode`'s body. */
export function collectOutgoingUnlinkedMentions(
  currentNode: TrackrNode,
  allNodes: TrackrNode[],
  alreadyLinkedIds: Set<number>,
): OutgoingUnlinkedMention[] {
  const body = resolveEffectiveNodeBody(currentNode);
  if (!body) return [];
  const masked = maskNonProseRanges(body);
  const maskedLower = masked.toLowerCase();

  const index = getVaultOutgoingMentionIndex(allNodes);
  const bodyWords = extractInspectorWordTokens(masked, 1);
  const hitEntryIndices = new Set<number>(index.nonWordEntryIndices);
  for (let w = 0; w < bodyWords.length; w += 1) {
    const list = index.byFirstWord.get(bodyWords[w]);
    if (!list) continue;
    for (let j = 0; j < list.length; j += 1) {
      hitEntryIndices.add(list[j]);
    }
  }
  if (hitEntryIndices.size === 0) return [];

  const sortedEntryIndices = Array.from(hitEntryIndices).sort((a, b) => a - b);
  const out: OutgoingUnlinkedMention[] = [];

  for (let idx = 0; idx < sortedEntryIndices.length; idx += 1) {
    const entry = index.entries[sortedEntryIndices[idx]];
    const other = entry.node;
    if (other.id === currentNode.id || alreadyLinkedIds.has(other.id)) continue;
    for (let c = 0; c < entry.candidates.length; c += 1) {
      const cand = entry.candidates[c];
      if (!maskedLower.includes(cand.lower)) continue;
      if (cand.re === null) cand.re = buildWordMatchRegex(cand.raw);
      const m = cand.re.exec(masked);
      if (m && m.index >= 0) {
        const matchedText = body.slice(m.index, m.index + m[0].length);
        out.push({
          targetNode: other,
          matchedText,
          snippet: makeSnippet(body, m.index, m[0].length),
        });
        break;
      }
    }
    if (out.length >= 40) break;
  }
  return out;
}

/** Extracts nested `#parent/child` tags across all active notes and builds a collapsible tag tree with note counts. */
export function buildNestedTagTree(allNodes: TrackrNode[]): NestedTagNode[] {
  const bodyRev = getNodeBodyStoreVersion();
  const cachedTree = vaultTagTreeCache.get(allNodes);
  if (cachedTree && cachedTree.bodyRev === bodyRev) return cachedTree.tree;

  interface MutableNode {
    name: string;
    fullPath: string;
    directIds: Set<number>;
    allIds: Set<number>;
    children: Map<string, MutableNode>;
  }

  const root = new Map<string, MutableNode>();

  const recordTag = (nodeId: number, rawTag: string) => {
    const clean = rawTag.replace(/^#+/, "").replace(/\/+$/, "").trim();
    if (!clean) return;
    const segments = clean.split("/").filter(Boolean);
    if (segments.length === 0) return;

    let map = root;
    let pathAcc = "";
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      const key = seg.toLowerCase();
      pathAcc = pathAcc ? `${pathAcc}/${seg}` : seg;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          name: seg,
          fullPath: pathAcc,
          directIds: new Set<number>(),
          allIds: new Set<number>(),
          children: new Map<string, MutableNode>(),
        };
        map.set(key, entry);
      }
      entry.allIds.add(nodeId);
      if (i === segments.length - 1) {
        entry.directIds.add(nodeId);
      }
      map = entry.children;
    }
  };

  for (let i = 0; i < allNodes.length; i += 1) {
    const n = allNodes[i];
    if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
    const body = resolveEffectiveNodeBody(n);
    const tags = getNodeExtractedTags(n, body);
    for (let t = 0; t < tags.length; t += 1) {
      recordTag(n.id, tags[t]);
    }
  }

  const freeze = (map: Map<string, MutableNode>): NestedTagNode[] =>
    Array.from(map.values())
      .map((m) => ({
        name: m.name,
        fullPath: m.fullPath,
        directCount: m.directIds.size,
        totalCount: m.allIds.size,
        children: freeze(m.children),
      }))
      .sort((a, b) => b.totalCount - a.totalCount || a.name.localeCompare(b.name));

  const tree = freeze(root);
  vaultTagTreeCache.set(allNodes, { bodyRev, tree });
  return tree;
}

export interface RightInspectorDrawerProps {
  visible: boolean;
  anim: Animated.Value; // 0 = closed (off right edge), 1 = fully open
  currentNode: TrackrNode | null;
  allNodes: TrackrNode[];
  vaultMetaIndex?: VaultMetaIndex;
  username?: string;
  activeHeading?: string;
  onClose: () => void;
  onSnapOpen: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenWikilink: (target: string) => void;
  onJumpToHeading?: (heading: DrawerHeadingTarget) => void;
  onSaveComments?: (node: TrackrNode, nextJson: string) => void;
  onLoadAiProviders?: () => Promise<AiProvidersResponse>;
  onAskVault?: (input: AskVaultRequestInput, opts?: { signal?: AbortSignal }) => Promise<AiResponse>;
  onInsertIntoNote?: (markdown: string) => void | Promise<void>;
  onCreateNoteFromAnswer?: (title: string, markdown: string) => void | Promise<void>;
  onOpenAiSettings?: () => void;
  onNotify?: (msg: string) => void;
  onLinkMention?: (
    sourceNode: TrackrNode,
    matchedText: string,
    targetTitle: string,
  ) => void | Promise<void>;
  onLinkAllMentions?: (
    mentions: Array<{ sourceNode: TrackrNode; matchedText: string }>,
    targetTitle: string,
  ) => void | Promise<void>;
  onLinkOutgoingMention?: (
    targetTitle: string,
    matchedText: string,
  ) => void | Promise<void>;
  onSelectTag?: (tag: string) => void;
  connected?: boolean;
  scopeKey?: string;
}

export const RightInspectorDrawer = memo(function RightInspectorDrawer({
  visible,
  anim,
  currentNode: rawCurrentNode,
  allNodes,
  vaultMetaIndex,
  username,
  activeHeading,
  onClose,
  onSnapOpen,
  onOpenNode,
  onOpenWikilink,
  onJumpToHeading,
  onSaveComments,
  onLoadAiProviders,
  onAskVault,
  onInsertIntoNote,
  onCreateNoteFromAnswer,
  onOpenAiSettings,
  onNotify,
  onLinkMention,
  onLinkAllMentions,
  onLinkOutgoingMention,
  onSelectTag,
  connected = true,
  scopeKey,
}: RightInspectorDrawerProps) {
  const { theme } = useTheme();
  const currentBodyEntry = useNodeBody(visible ? rawCurrentNode?.id : null);
  const currentNode = useMemo(() => {
    if (!rawCurrentNode) return null;
    const { body, bodyOmitted } = resolveNodeBodyState(rawCurrentNode, currentBodyEntry);
    if (body === rawCurrentNode.body_md && bodyOmitted === Boolean(rawCurrentNode.body_omitted)) {
      return rawCurrentNode;
    }
    return { ...rawCurrentNode, body_md: body, body_omitted: bodyOmitted };
  }, [rawCurrentNode, currentBodyEntry]);
  const storeActiveHeading = useActiveHeadingSlug(visible);
  const resolvedActiveHeading = activeHeading !== undefined ? activeHeading : storeActiveHeading;
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();
  const drawerWidth = Math.min(350, Math.round(winWidth * 0.86));
  const drawerWidthRef = useRef(drawerWidth);
  drawerWidthRef.current = drawerWidth;

  const [activeTab, setActiveTab] = useState<MobileRightTab>("outline");
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  const [outlineFilter, setOutlineFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [expandedBacklinkIds, setExpandedBacklinkIds] = useState<Record<number, boolean>>({});
  const [linkedDisplayLimit, setLinkedDisplayLimit] = useState(25);
  const [outgoingDisplayLimit, setOutgoingDisplayLimit] = useState(25);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [expandedTags, setExpandedTags] = useState<Record<string, boolean>>({});
  const [commentDraft, setCommentDraft] = useState("");
  const [expandedPropKey, setExpandedPropKey] = useState<string | null>(null);
  const [aiQuestion, setAiQuestion] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiProviders, setAiProviders] = useState<AiProviderConnection[]>([]);
  const [aiProvidersLoaded, setAiProvidersLoaded] = useState(false);
  const [loadingAiProviders, setLoadingAiProviders] = useState(false);
  const [aiSelectedConn, setAiSelectedConn] = useState("");
  const [aiModelOverride, setAiModelOverride] = useState("");
  const [aiIncludeCurrent, setAiIncludeCurrent] = useState(true);
  const [aiCopiedTurnId, setAiCopiedTurnId] = useState<number | null>(null);
  const [aiTurns, setAiTurns] = useState<AskVaultChatTurn[]>([]);
  const aiTurnSeqRef = useRef(1);
  const aiAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      aiAbortRef.current?.abort();
      aiAbortRef.current = null;
    };
  }, []);

  // Reset Ask Vault conversation & drafts when switching vaults/workspaces so cross-vault context never leaks
  useEffect(() => {
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    setAiTurns([]);
    setAiQuestion("");
    setAiBusy(false);
    setCommentDraft("");
    setOutlineFilter("");
    setMoreMenuOpen(false);
    setTagFilter("");
  }, [scopeKey, currentNode?.workspace_id]);

  useEffect(() => {
    if (!visible || activeTab !== "ai" || !onLoadAiProviders) return;
    let cancelled = false;
    setLoadingAiProviders(true);
    void onLoadAiProviders()
      .then((res) => {
        if (cancelled) return;
        const conns = res.connections ?? [];
        setAiProviders(conns);
        setAiProvidersLoaded(true);
        setAiSelectedConn((prev) => {
          if (prev && conns.some((c) => c.name === prev)) return prev;
          return res.default_connection || conns[0]?.name || "";
        });
      })
      .catch(() => {
        if (!cancelled) {
          setAiProviders([]);
          setAiProvidersLoaded(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingAiProviders(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, activeTab, currentNode?.workspace_id, onLoadAiProviders]);

  const activeAiConn = useMemo(
    () => aiProviders.find((c) => c.name === aiSelectedConn) ?? aiProviders[0] ?? null,
    [aiProviders, aiSelectedConn],
  );

  const aiQuickPrompts = useMemo(() => {
    const cur = currentNode?.title?.trim();
    return [
      cur ? `Summarize "${cur}" and link related vault notes` : "Summarize my recent notes",
      "What open tasks or deadlines are mentioned across my vault?",
      cur ? `What questions or gaps are missing from "${cur}"?` : "Find key decisions across my projects",
    ];
  }, [currentNode?.title]);

  const stopAskVault = () => {
    if (!aiAbortRef.current) return;
    void Haptics.selectionAsync();
    aiAbortRef.current.abort();
    aiAbortRef.current = null;
    setAiBusy(false);
    setAiTurns((prev) => [
      ...prev,
      { id: aiTurnSeqRef.current++, role: "assistant", text: "", error: "Request cancelled." },
    ]);
  };

  const handleAskVault = async (rawPrompt?: string) => {
    const q = (rawPrompt ?? aiQuestion).trim();
    if (!q || aiBusy || !onAskVault) return;
    if (!rawPrompt) setAiQuestion("");
    const priorHistory = buildAskVaultHistory(aiTurns, 8);
    const userTurn: AskVaultChatTurn = { id: aiTurnSeqRef.current++, role: "user", text: q };
    setAiTurns((prev) => [...prev, userTurn]);
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;
    setAiBusy(true);
    try {
      const res = await onAskVault(
        {
          connection: aiSelectedConn || undefined,
          model: aiModelOverride.trim() || undefined,
          question: q,
          active_node_id: aiIncludeCurrent && currentNode ? currentNode.id : undefined,
          history: priorHistory.length > 0 ? priorHistory : undefined,
        },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (!res.ok) {
        setAiTurns((prev) => [
          ...prev,
          { id: aiTurnSeqRef.current++, role: "assistant", text: "", error: res.error || "AI request failed" },
        ]);
      } else {
        setAiTurns((prev) => [
          ...prev,
          {
            id: aiTurnSeqRef.current++,
            role: "assistant",
            text: res.answer || res.text || "",
            citations: res.citations ?? [],
            model: res.model,
            connection: res.connection,
          },
        ]);
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        // stopAskVault already appended the cancelled turn when user tapped Stop
      } else {
        setAiTurns((prev) => [
          ...prev,
          {
            id: aiTurnSeqRef.current++,
            role: "assistant",
            text: "",
            error: err instanceof Error ? err.message : "Could not reach AI provider",
          },
        ]);
      }
    } finally {
      if (aiAbortRef.current === controller) aiAbortRef.current = null;
      setAiBusy(false);
    }
  };

  const openAskVaultTarget = (target: string, id?: number) => {
    void Haptics.selectionAsync();
    if (id && id > 0) {
      const byId = vaultMetaIndex ? vaultMetaIndex.byId.get(id) : allNodes.find((n) => n.id === id);
      if (byId) {
        onClose();
        onOpenNode(byId);
        return;
      }
    }
    const low = target.trim().toLowerCase();
    const byTitle = vaultMetaIndex
      ? vaultMetaIndex.byTitleLower.get(low)
      : allNodes.find((n) => !isTrashedNode(n) && n.title.trim().toLowerCase() === low);
    onClose();
    if (byTitle) onOpenNode(byTitle);
    else onOpenWikilink(target);
  };

  const vaultProps = useMemo(() => {
    if (!visible || activeTab !== "props") return [];
    const skip = new Set(["icon", "cover", "full_width", "editor_mode", "node_view", "open_display"]);
    const map = new Map<string, TrackrNode[]>();
    for (const n of allNodes) {
      if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
      for (const [k, v] of Object.entries(n.props ?? {})) {
        if (k.startsWith("_") || skip.has(k)) continue;
        if (v === undefined || v === null || v === "") continue;
        const arr = map.get(k) ?? [];
        arr.push(n);
        map.set(k, arr);
      }
    }
    return Array.from(map.entries())
      .map(([key, pages]) => ({
        key,
        pages: pages.sort((a, b) => a.title.localeCompare(b.title)),
      }))
      .sort((a, b) => b.pages.length - a.pages.length || a.key.localeCompare(b.key));
  }, [visible, activeTab, allNodes]);

  // Swipe right anywhere on the drawer to dismiss smoothly (disabled over interactive graph gestures)
  const closePanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, g) =>
          activeTabRef.current !== "graph" &&
          g.dx > 8 &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.25,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          anim.stopAnimation();
        },
        onPanResponderMove: (_evt, g) => {
          const w = Math.max(200, drawerWidthRef.current);
          const progress = Math.max(0, Math.min(1, 1 - g.dx / w));
          anim.setValue(progress);
        },
        onPanResponderRelease: (_evt, g) => {
          const w = Math.max(200, drawerWidthRef.current);
          if (g.dx > w * 0.25 || g.vx > 0.35) {
            onClose();
          } else {
            onSnapOpen();
          }
        },
        onPanResponderTerminate: (_evt, g) => {
          const w = Math.max(200, drawerWidthRef.current);
          if (g.dx > w * 0.25 || g.vx > 0.35) {
            onClose();
          } else {
            onSnapOpen();
          }
        },
      }),
    [anim, onClose, onSnapOpen],
  );

  useEffect(() => {
    setLinkedDisplayLimit(25);
    setOutgoingDisplayLimit(25);
  }, [currentNode?.id]);

  const isLinksTab = activeTab === "backlinks" || activeTab === "links";

  const headings = useMemo(() => {
    const body = resolveEffectiveNodeBody(currentNode);
    if (!visible || activeTab !== "outline" || !body) return [];
    const out: DrawerHeadingTarget[] = [];
    let inFence = false;
    const lines = body.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx += 1) {
      const t = lines[idx].trim();
      if (t.startsWith("```")) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = /^(#{1,6})\s+(.+)$/.exec(t);
      if (m) {
        const txt = m[2].trim();
        out.push({ level: m[1].length, text: txt, slug: slugifyHeading(txt), line: idx });
      }
    }
    return out;
  }, [visible, activeTab, currentNode?.body_md]);

  const filteredHeadings = useMemo(() => {
    const q = outlineFilter.trim().toLowerCase();
    if (!q) return headings;
    return headings.filter((h) => h.text.toLowerCase().includes(q));
  }, [headings, outlineFilter]);

  const linkedMentions = useMemo(
    () => (visible && currentNode && isLinksTab ? collectLinkedMentionGroups(currentNode, allNodes) : []),
    [visible, currentNode, allNodes, isLinksTab],
  );

  const incomingUnlinked = useMemo(
    () =>
      visible && currentNode && isLinksTab
        ? collectIncomingUnlinkedMentions(currentNode, allNodes)
        : [],
    [visible, currentNode, allNodes, isLinksTab],
  );

  const outgoing = useMemo(() => {
    if (!visible || !currentNode || !isLinksTab) return [];
    const byKey = new Map<string, TrackrNode>();
    for (const n of allNodes) {
      if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
      const k = n.title.trim().toLowerCase();
      if (k && !byKey.has(k)) byKey.set(k, n);
      for (const al of parseNodeAliases(n)) {
        const ak = al.trim().toLowerCase();
        if (ak && !byKey.has(ak)) byKey.set(ak, n);
      }
    }
    const seen = new Set<string>();
    const out: Array<{ target: string; node?: TrackrNode }> = [];
    const re = /\[\[([^\[\]|#\n]+)/g;
    const body = resolveEffectiveNodeBody(currentNode);
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
      const target = m[1].split("^")[0].trim();
      const key = target.toLowerCase();
      if (!target || seen.has(key)) continue;
      seen.add(key);
      out.push({ target, node: byKey.get(key) });
    }
    return out;
  }, [visible, currentNode, allNodes, isLinksTab]);

  const outgoingUnlinked = useMemo(() => {
    if (!visible || !currentNode || !isLinksTab) {
      return [];
    }
    const linkedIds = new Set<number>(
      outgoing.map((o) => o.node?.id).filter((id): id is number => typeof id === "number"),
    );
    return collectOutgoingUnlinkedMentions(currentNode, allNodes, linkedIds);
  }, [visible, currentNode, allNodes, outgoing, isLinksTab]);

  const tagTree = useMemo(
    () => (visible && activeTab === "tags" ? buildNestedTagTree(allNodes) : []),
    [visible, activeTab, allNodes],
  );

  const toggleSection = (key: string) => {
    void Haptics.selectionAsync();
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const comments = useMemo(
    () => (currentNode ? parseMobilePageComments(currentNode.props?._comments_json) : []),
    [currentNode],
  );

  const openComments = useMemo(() => comments.filter((c) => !c.resolved), [comments]);

  const commitComments = (next: MobilePageComment[]) => {
    if (!currentNode || !onSaveComments) return;
    onSaveComments(currentNode, next.length > 0 ? JSON.stringify(next) : "");
  };

  const handleAddComment = () => {
    const txt = commentDraft.trim();
    if (!txt || !currentNode) return;
    const next: MobilePageComment[] = [
      ...comments,
      {
        id: `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        author: username || "You",
        text: txt,
        createdAt: new Date().toISOString(),
        resolved: false,
      },
    ];
    commitComments(next);
    setCommentDraft("");
    void Haptics.selectionAsync();
  };

  if (!visible) return null;

  const translateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [drawerWidth, 0],
  });
  const backdropOpacity = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.45],
  });

  const minLevel = headings.length > 0 ? Math.min(...headings.map((h) => h.level)) : 1;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: "#000", opacity: backdropOpacity },
        ]}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>

      <Animated.View
        {...closePanResponder.panHandlers}
        style={[
          styles.drawer,
          {
            width: drawerWidth,
            backgroundColor: theme.sidebar,
            borderLeftColor: theme.border,
            paddingTop: Math.max(insets.top, 12),
            paddingBottom: Math.max(insets.bottom, 12),
            paddingRight: insets.right,
            transform: [{ translateX }],
          },
        ]}
      >
        {/* Header: 4 Core Tabs (Outline, Links, Comments, AI) + More switcher */}
        {(() => {
          const primaryTabs: Array<{ id: MobileRightTab; label: string }> = [
            { id: "outline", label: "Outline" },
            { id: "backlinks", label: isLinksTab ? `Links (${linkedMentions.length})` : "Links" },
            {
              id: "comments",
              label: openComments.length > 0 ? `Comments (${openComments.length})` : "Comments",
            },
            ...(onAskVault ? [{ id: "ai" as MobileRightTab, label: "✦ AI" }] : []),
          ];
          const secondaryTabs: Array<{ id: MobileRightTab; label: string }> = [
            { id: "tags", label: "Tags" },
            { id: "graph", label: "Graph" },
            { id: "props", label: "Props" },
          ];
          const activeSecondary = secondaryTabs.find((st) => st.id === activeTab) ?? null;
          return (
            <>
              <View style={[styles.header, { borderBottomColor: theme.border }]}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ flex: 1 }}
                  contentContainerStyle={styles.tabRow}
                >
                  {primaryTabs.map((t) => {
                    const active =
                      activeTab === t.id || (t.id === "backlinks" && activeTab === "links");
                    return (
                      <Pressable
                        key={t.id}
                        accessibilityRole="tab"
                        accessibilityLabel={t.label}
                        accessibilityState={{ selected: active }}
                        hitSlop={4}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setMoreMenuOpen(false);
                          setActiveTab(t.id);
                        }}
                        style={[
                          styles.tabBtn,
                          active && { backgroundColor: theme.accentBg },
                        ]}
                      >
                        <Text
                          style={[
                            styles.tabTxt,
                            { color: active ? theme.accent : theme.textMuted },
                          ]}
                          numberOfLines={1}
                        >
                          {t.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      activeSecondary
                        ? `More inspector tabs (${activeSecondary.label} selected)`
                        : "More inspector tabs"
                    }
                    accessibilityState={{ expanded: moreMenuOpen, selected: Boolean(activeSecondary) }}
                    hitSlop={4}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setMoreMenuOpen((open) => !open);
                    }}
                    style={[
                      styles.tabBtn,
                      styles.moreTabBtn,
                      (activeSecondary || moreMenuOpen) && { backgroundColor: theme.accentBg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.tabTxt,
                        { color: activeSecondary || moreMenuOpen ? theme.accent : theme.textMuted },
                      ]}
                      numberOfLines={1}
                    >
                      {activeSecondary ? activeSecondary.label : "More"}
                    </Text>
                    <IconChevronDown
                      size={11}
                      color={activeSecondary || moreMenuOpen ? theme.accent : theme.textMuted}
                    />
                  </Pressable>
                </ScrollView>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close inspector drawer"
                  onPress={() => {
                    setMoreMenuOpen(false);
                    onClose();
                  }}
                  style={styles.closeBtn}
                  hitSlop={8}
                >
                  <IconX size={16} color={theme.textMuted} />
                </Pressable>
              </View>

              {moreMenuOpen && (
                <View
                  style={[
                    styles.moreSwitcherBar,
                    { backgroundColor: theme.bg, borderBottomColor: theme.border },
                  ]}
                >
                  {secondaryTabs.map((st) => {
                    const active = activeTab === st.id;
                    return (
                      <Pressable
                        key={st.id}
                        accessibilityRole="tab"
                        accessibilityLabel={st.label}
                        accessibilityState={{ selected: active }}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setActiveTab(st.id);
                          setMoreMenuOpen(false);
                        }}
                        style={[
                          styles.moreSwitcherPill,
                          {
                            borderColor: active ? theme.accentBorder : theme.border,
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.tabTxt,
                            { color: active ? theme.accent : theme.textSoft },
                          ]}
                        >
                          {st.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </>
          );
        })()}

        <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
          {activeTab === "outline" && (
            <View style={{ gap: 6 }}>
              {headings.length > 0 && (
                <View
                  style={[
                    styles.filterInputWrap,
                    { backgroundColor: theme.bgInput, borderColor: theme.border },
                  ]}
                >
                  <IconSearch size={13} color={theme.textMuted} />
                  <TextInput
                    value={outlineFilter}
                    onChangeText={setOutlineFilter}
                    placeholder="Filter headings..."
                    placeholderTextColor={theme.textDim}
                    keyboardAppearance={theme.mode}
                    accessibilityLabel="Filter outline headings"
                    style={[styles.filterInput, { color: theme.text }]}
                  />
                  {outlineFilter ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Clear heading filter"
                      onPress={() => setOutlineFilter("")}
                      hitSlop={6}
                    >
                      <IconX size={13} color={theme.textMuted} />
                    </Pressable>
                  ) : null}
                </View>
              )}

              {headings.length === 0 ? (
                <Text style={[styles.empty, { color: theme.textMuted }]}>
                  No headings in this note yet.
                </Text>
              ) : filteredHeadings.length === 0 ? (
                <Text style={[styles.empty, { color: theme.textMuted }]}>
                  No headings matching &ldquo;{outlineFilter}&rdquo;.
                </Text>
              ) : (
                filteredHeadings.map((h, idx) => {
                  const activeNorm = (resolvedActiveHeading || "").trim().toLowerCase();
                  const isActive =
                    Boolean(activeNorm) &&
                    (h.slug === activeNorm ||
                      h.text.toLowerCase() === activeNorm ||
                      h.slug === slugifyHeading(resolvedActiveHeading || ""));
                  return (
                    <Pressable
                      key={`${h.slug}-${idx}`}
                      style={[
                        styles.outlineRow,
                        {
                          paddingLeft: 10 + Math.max(0, h.level - minLevel) * 14,
                          backgroundColor: isActive ? theme.accentBg : "transparent",
                          borderLeftWidth: isActive ? 2.5 : 0,
                          borderLeftColor: isActive ? theme.accent : "transparent",
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onJumpToHeading?.(h);
                        onClose();
                      }}
                    >
                      <Text
                        style={[
                          styles.headingLevelTag,
                          { color: isActive ? theme.accent : theme.textDim },
                        ]}
                      >
                        H{h.level}
                      </Text>
                      <Text
                        style={[
                          styles.outlineTxt,
                          {
                            color: isActive ? theme.accent : theme.text,
                            fontWeight: isActive ? "700" : h.level <= 2 ? "600" : "400",
                          },
                        ]}
                        numberOfLines={2}
                      >
                        {h.text}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </View>
          )}

          {(activeTab === "backlinks" || activeTab === "links") && (
            <View style={{ gap: 12 }}>
              {/* 1. Linked Mentions */}
              <View style={{ gap: 6 }}>
                <Pressable
                  onPress={() => toggleSection("linked")}
                  style={styles.sectionHeaderRow}
                >
                  {collapsedSections.linked ? (
                    <IconChevronRight size={13} color={theme.textMuted} />
                  ) : (
                    <IconChevronDown size={13} color={theme.textMuted} />
                  )}
                  <Text style={[styles.sectionHeaderTxt, { color: theme.textMuted }]}>
                    LINKED MENTIONS ({linkedMentions.length})
                  </Text>
                </Pressable>
                {!collapsedSections.linked &&
                  (linkedMentions.length === 0 ? (
                    <Text style={[styles.emptySmall, { color: theme.textMuted }]}>
                      No notes link to &ldquo;{currentNode?.title ?? "this note"}&rdquo; yet.
                    </Text>
                  ) : (
                    <>
                      {linkedMentions.slice(0, linkedDisplayLimit).map((grp) => {
                        const isExpanded = expandedBacklinkIds[grp.sourceNode.id] ?? true;
                        return (
                          <View
                            key={grp.sourceNode.id}
                            style={[
                              styles.card,
                              { backgroundColor: theme.bgElevated, borderColor: theme.border },
                            ]}
                          >
                            <View style={styles.mentionCardHead}>
                              <Pressable
                                hitSlop={6}
                                onPress={() => {
                                  void Haptics.selectionAsync();
                                  setExpandedBacklinkIds((prev) => ({
                                    ...prev,
                                    [grp.sourceNode.id]: !isExpanded,
                                  }));
                                }}
                                style={{ paddingRight: 2 }}
                              >
                                {isExpanded ? (
                                  <IconChevronDown size={13} color={theme.textMuted} />
                                ) : (
                                  <IconChevronRight size={13} color={theme.textMuted} />
                                )}
                              </Pressable>
                              <Pressable
                                style={{ flex: 1, minWidth: 0 }}
                                onPress={() => {
                                  void Haptics.selectionAsync();
                                  onClose();
                                  onOpenNode(grp.sourceNode);
                                }}
                              >
                                <Text
                                  style={[styles.cardTitle, { color: theme.text }]}
                                  numberOfLines={1}
                                >
                                  {grp.sourceNode.title || "Untitled"}
                                </Text>
                              </Pressable>
                              <View style={[styles.countPill, { backgroundColor: theme.pillBg }]}>
                                <Text style={[styles.countPillTxt, { color: theme.textMuted }]}>
                                  {grp.snippets.length}
                                </Text>
                              </View>
                            </View>
                            {isExpanded && (
                              <View style={{ gap: 5, marginTop: 2 }}>
                                {grp.snippets.map((snip, si) => (
                                  <Pressable
                                    key={si}
                                    onPress={() => {
                                      void Haptics.selectionAsync();
                                      onClose();
                                      onOpenNode(grp.sourceNode);
                                    }}
                                    style={[
                                      styles.snippetBox,
                                      { backgroundColor: theme.bgCard, borderColor: theme.border },
                                    ]}
                                  >
                                    <Text
                                      style={[styles.snippetTxt, { color: theme.textSoft }]}
                                      numberOfLines={3}
                                    >
                                      {snip}
                                    </Text>
                                  </Pressable>
                                ))}
                              </View>
                            )}
                          </View>
                        );
                      })}
                      {linkedMentions.length > linkedDisplayLimit && (
                        <Pressable
                          onPress={() => setLinkedDisplayLimit((n) => n + 25)}
                          style={[
                            styles.card,
                            {
                              backgroundColor: theme.bgCard,
                              borderColor: theme.border,
                              alignItems: "center",
                              paddingVertical: 8,
                            },
                          ]}
                        >
                          <Text style={{ fontSize: 12, fontWeight: "600", color: theme.accent }}>
                            Show {Math.min(25, linkedMentions.length - linkedDisplayLimit)} more ({linkedDisplayLimit} of {linkedMentions.length})
                          </Text>
                        </Pressable>
                      )}
                    </>
                  ))}
              </View>

              {/* 2. Unlinked Mentions (Incoming) */}
              <View style={{ gap: 6 }}>
                <View style={styles.sectionHeaderRow}>
                  <Pressable
                    onPress={() => toggleSection("unlinkedIn")}
                    style={{ flexDirection: "row", alignItems: "center", gap: 5, flex: 1 }}
                  >
                    {collapsedSections.unlinkedIn ? (
                      <IconChevronRight size={13} color={theme.textMuted} />
                    ) : (
                      <IconChevronDown size={13} color={theme.textMuted} />
                    )}
                    <Text style={[styles.sectionHeaderTxt, { color: theme.textMuted }]}>
                      UNLINKED MENTIONS ({incomingUnlinked.length})
                    </Text>
                  </Pressable>
                  {incomingUnlinked.length > 0 &&
                  currentNode &&
                  (onLinkAllMentions || onLinkMention) ? (
                    <Pressable
                      onPress={() => {
                        void Haptics.selectionAsync();
                        if (onLinkAllMentions) {
                          void onLinkAllMentions(
                            incomingUnlinked.map((m) => ({
                              sourceNode: m.sourceNode,
                              matchedText: m.matchedText,
                            })),
                            currentNode.title,
                          );
                        } else if (onLinkMention) {
                          for (const m of incomingUnlinked) {
                            void onLinkMention(m.sourceNode, m.matchedText, currentNode.title);
                          }
                        }
                      }}
                      style={[
                        styles.linkActionBtn,
                        { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                      ]}
                    >
                      <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>
                        Link all
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {!collapsedSections.unlinkedIn &&
                  (incomingUnlinked.length === 0 ? (
                    <Text style={[styles.emptySmall, { color: theme.textMuted }]}>
                      No unlinked mentions found.
                    </Text>
                  ) : (
                    incomingUnlinked.map((m) => (
                      <View
                        key={`in-unlinked-${m.sourceNode.id}`}
                        style={[
                          styles.card,
                          { backgroundColor: theme.bgElevated, borderColor: theme.border },
                        ]}
                      >
                        <View style={styles.mentionCardHead}>
                          <Pressable
                            style={{ flex: 1, minWidth: 0 }}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              onClose();
                              onOpenNode(m.sourceNode);
                            }}
                          >
                            <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                              {m.sourceNode.title || "Untitled"}
                            </Text>
                          </Pressable>
                          {onLinkMention && currentNode ? (
                            <Pressable
                              onPress={() => {
                                void Haptics.selectionAsync();
                                void onLinkMention(m.sourceNode, m.matchedText, currentNode.title);
                              }}
                              style={[
                                styles.linkActionBtn,
                                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                              ]}
                            >
                              <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>
                                Link
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                        <Text style={[styles.snippetTxt, { color: theme.textMuted }]} numberOfLines={2}>
                          {m.snippet}
                        </Text>
                      </View>
                    ))
                  ))}
              </View>

              {/* 3. Outgoing Links */}
              <View style={{ gap: 6 }}>
                <Pressable
                  onPress={() => toggleSection("outgoing")}
                  style={styles.sectionHeaderRow}
                >
                  {collapsedSections.outgoing ? (
                    <IconChevronRight size={13} color={theme.textMuted} />
                  ) : (
                    <IconChevronDown size={13} color={theme.textMuted} />
                  )}
                  <Text style={[styles.sectionHeaderTxt, { color: theme.textMuted }]}>
                    OUTGOING LINKS ({outgoing.length})
                  </Text>
                </Pressable>
                {!collapsedSections.outgoing &&
                  (outgoing.length === 0 ? (
                    <Text style={[styles.emptySmall, { color: theme.textMuted }]}>
                      No outgoing [[wikilinks]] in this note.
                    </Text>
                  ) : (
                    <>
                      {outgoing.slice(0, outgoingDisplayLimit).map((ol) => (
                        <Pressable
                          key={ol.target}
                          style={[
                            styles.card,
                            { backgroundColor: theme.bgElevated, borderColor: theme.border },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            onClose();
                            if (ol.node) onOpenNode(ol.node);
                            else onOpenWikilink(ol.target);
                          }}
                        >
                          <Text
                            style={[
                              styles.cardTitle,
                              { color: ol.node ? theme.text : theme.textMuted },
                            ]}
                            numberOfLines={1}
                          >
                            {ol.node ? ol.node.title : `◌ ${ol.target}`}
                          </Text>
                          {!ol.node && (
                            <Text style={[styles.cardMeta, { color: theme.accent }]}>
                              Tap to create
                            </Text>
                          )}
                        </Pressable>
                      ))}
                      {outgoing.length > outgoingDisplayLimit && (
                        <Pressable
                          onPress={() => setOutgoingDisplayLimit((n) => n + 25)}
                          style={[
                            styles.card,
                            {
                              backgroundColor: theme.bgCard,
                              borderColor: theme.border,
                              alignItems: "center",
                              paddingVertical: 8,
                            },
                          ]}
                        >
                          <Text style={{ fontSize: 12, fontWeight: "600", color: theme.accent }}>
                            Show {Math.min(25, outgoing.length - outgoingDisplayLimit)} more ({outgoingDisplayLimit} of {outgoing.length})
                          </Text>
                        </Pressable>
                      )}
                    </>
                  ))}
              </View>

              {/* 4. Outgoing Unlinked Mentions */}
              <View style={{ gap: 6 }}>
                <Pressable
                  onPress={() => toggleSection("unlinkedOut")}
                  style={styles.sectionHeaderRow}
                >
                  {collapsedSections.unlinkedOut ? (
                    <IconChevronRight size={13} color={theme.textMuted} />
                  ) : (
                    <IconChevronDown size={13} color={theme.textMuted} />
                  )}
                  <Text style={[styles.sectionHeaderTxt, { color: theme.textMuted }]}>
                    OUTGOING UNLINKED ({outgoingUnlinked.length})
                  </Text>
                </Pressable>
                {!collapsedSections.unlinkedOut &&
                  (outgoingUnlinked.length === 0 ? (
                    <Text style={[styles.emptySmall, { color: theme.textMuted }]}>
                      No unlinked references to other notes.
                    </Text>
                  ) : (
                    outgoingUnlinked.map((om) => (
                      <View
                        key={`out-unlinked-${om.targetNode.id}`}
                        style={[
                          styles.card,
                          { backgroundColor: theme.bgElevated, borderColor: theme.border },
                        ]}
                      >
                        <View style={styles.mentionCardHead}>
                          <Pressable
                            style={{ flex: 1, minWidth: 0 }}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              onClose();
                              onOpenNode(om.targetNode);
                            }}
                          >
                            <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                              {om.targetNode.title || "Untitled"}
                            </Text>
                          </Pressable>
                          {onLinkOutgoingMention ? (
                            <Pressable
                              onPress={() => {
                                void Haptics.selectionAsync();
                                void onLinkOutgoingMention(om.targetNode.title, om.matchedText);
                              }}
                              style={[
                                styles.linkActionBtn,
                                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                              ]}
                            >
                              <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>
                                Link
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                        <Text style={[styles.snippetTxt, { color: theme.textMuted }]} numberOfLines={2}>
                          {om.snippet}
                        </Text>
                      </View>
                    ))
                  ))}
              </View>
            </View>
          )}

          {activeTab === "tags" && (
            <View style={{ gap: 8 }}>
              <View
                style={[
                  styles.filterInputWrap,
                  { backgroundColor: theme.bgInput, borderColor: theme.border },
                ]}
              >
                <IconSearch size={13} color={theme.textMuted} />
                <TextInput
                  value={tagFilter}
                  onChangeText={setTagFilter}
                  placeholder="Filter #tags..."
                  placeholderTextColor={theme.textDim}
                  style={[styles.filterInput, { color: theme.text }]}
                  keyboardAppearance={theme.mode}
                />
                {tagFilter ? (
                  <Pressable onPress={() => setTagFilter("")} hitSlop={6}>
                    <IconX size={13} color={theme.textMuted} />
                  </Pressable>
                ) : null}
              </View>

              {tagTree.length === 0 ? (
                <Text style={[styles.empty, { color: theme.textMuted }]}>
                  No #tags found in this workspace yet.
                </Text>
              ) : (
                (() => {
                  const q = tagFilter.trim().replace(/^#+/, "").toLowerCase();
                  const filterBranch = (nodes: NestedTagNode[]): NestedTagNode[] => {
                    if (!q) return nodes;
                    const kept: NestedTagNode[] = [];
                    for (const node of nodes) {
                      const kids = filterBranch(node.children);
                      if (node.fullPath.toLowerCase().includes(q) || kids.length > 0) {
                        kept.push({ ...node, children: kids });
                      }
                    }
                    return kept;
                  };
                  const visibleTree = filterBranch(tagTree);
                  if (visibleTree.length === 0) {
                    return (
                      <Text style={[styles.empty, { color: theme.textMuted }]}>
                        No tags matching &ldquo;{tagFilter}&rdquo;.
                      </Text>
                    );
                  }
                  const renderTagBranch = (node: NestedTagNode, depth: number): React.ReactNode => {
                    const hasKids = node.children.length > 0;
                    const isOpen = q ? true : (expandedTags[node.fullPath] ?? depth === 0);
                    return (
                      <View key={node.fullPath}>
                        <View
                          style={[
                            styles.tagTreeRow,
                            { paddingLeft: 6 + depth * 14 },
                          ]}
                        >
                          {hasKids ? (
                            <Pressable
                              hitSlop={8}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                setExpandedTags((prev) => ({
                                  ...prev,
                                  [node.fullPath]: !isOpen,
                                }));
                              }}
                              style={styles.tagChevronBtn}
                            >
                              {isOpen ? (
                                <IconChevronDown size={13} color={theme.textMuted} />
                              ) : (
                                <IconChevronRight size={13} color={theme.textMuted} />
                              )}
                            </Pressable>
                          ) : (
                            <View style={styles.tagChevronBtn} />
                          )}
                          <Pressable
                            style={styles.tagLabelBtn}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              if (onSelectTag) {
                                onClose();
                                onSelectTag(`#${node.fullPath}`);
                              } else if (hasKids) {
                                setExpandedTags((prev) => ({
                                  ...prev,
                                  [node.fullPath]: !isOpen,
                                }));
                              }
                            }}
                          >
                            <IconHash size={12} color={theme.accent} />
                            <Text
                              style={[styles.tagNameTxt, { color: theme.text }]}
                              numberOfLines={1}
                            >
                              {node.name}
                            </Text>
                            <View style={[styles.countPill, { backgroundColor: theme.pillBg }]}>
                              <Text style={[styles.countPillTxt, { color: theme.textMuted }]}>
                                {node.totalCount}
                              </Text>
                            </View>
                          </Pressable>
                        </View>
                        {hasKids && isOpen
                          ? node.children.map((ch) => renderTagBranch(ch, depth + 1))
                          : null}
                      </View>
                    );
                  };
                  return visibleTree.map((t) => renderTagBranch(t, 0));
                })()
              )}
            </View>
          )}

          {activeTab === "graph" && (
            <LocalGraphCanvas
              allNodes={allNodes}
              currentNodeId={currentNode?.id ?? null}
              compact
              height={360}
              onOpenNode={(n) => {
                onClose();
                onOpenNode(n);
              }}
              onOpenWikilink={(target) => {
                onClose();
                onOpenWikilink(target);
              }}
            />
          )}

          {activeTab === "comments" && (
            <View style={{ gap: 8 }}>
              {openComments.length === 0 ? (
                <Text style={[styles.empty, { color: theme.textMuted }]}>
                  No open comments on this page.
                </Text>
              ) : (
                openComments.map((c) => (
                  <View
                    key={c.id}
                    style={[
                      styles.card,
                      { backgroundColor: theme.bgElevated, borderColor: theme.border },
                    ]}
                  >
                    {c.quote ? (
                      <Text
                        style={[
                          styles.quote,
                          { color: theme.textMuted, borderLeftColor: theme.accent },
                        ]}
                        numberOfLines={2}
                      >
                        “{c.quote}”
                      </Text>
                    ) : null}
                    <View style={styles.commentHead}>
                      <Text style={[styles.commentAuthor, { color: theme.text }]}>
                        {c.author}
                      </Text>
                      {onSaveComments && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Resolve comment by ${c.author}`}
                          hitSlop={10}
                          style={{ paddingVertical: 4, paddingHorizontal: 6 }}
                          onPress={() =>
                            commitComments(
                              comments.map((x) =>
                                x.id === c.id ? { ...x, resolved: true } : x,
                              ),
                            )
                          }
                        >
                          <Text style={{ fontSize: 12, color: theme.accent, fontWeight: "600" }}>✓ Resolve</Text>
                        </Pressable>
                      )}
                    </View>
                    <Text style={[styles.commentBody, { color: theme.text }]}>{c.text}</Text>
                  </View>
                ))
              )}

              {currentNode && onSaveComments && (
                <View style={styles.commentComposer}>
                  <TextInput
                    style={[
                      styles.commentInput,
                      {
                        backgroundColor: theme.bgElevated,
                        borderColor: theme.border,
                        color: theme.text,
                      },
                    ]}
                    placeholder="Add a comment…"
                    placeholderTextColor={theme.textDim}
                    keyboardAppearance={theme.mode}
                    accessibilityLabel="Add a comment"
                    value={commentDraft}
                    onChangeText={setCommentDraft}
                    multiline
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Post comment"
                    onPress={handleAddComment}
                    disabled={!commentDraft.trim()}
                    style={[
                      styles.commentSend,
                      {
                        backgroundColor: commentDraft.trim() ? theme.accent : theme.bgElevated,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: commentDraft.trim() ? theme.accentText : theme.textMuted,
                        fontWeight: "600",
                        fontSize: 13,
                      }}
                    >
                      Post comment
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}

          {activeTab === "props" && (
            vaultProps.length === 0 ? (
              <Text style={[styles.empty, { color: theme.textMuted }]}>
                No properties used in this vault yet.
              </Text>
            ) : (
              vaultProps.map((prop) => {
                const isOpen = expandedPropKey === prop.key;
                return (
                  <View
                    key={prop.key}
                    style={[styles.card, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                  >
                    <Pressable
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setExpandedPropKey((cur) => (cur === prop.key ? null : prop.key));
                      }}
                      style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}
                    >
                      <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                        {`${isOpen ? "▾" : "▸"} ${prop.key}`}
                      </Text>
                      <Text style={{ fontSize: 12, color: theme.textMuted }}>{prop.pages.length}</Text>
                    </Pressable>
                    {isOpen && (
                      <View style={{ marginTop: 8, gap: 6 }}>
                        {prop.pages.slice(0, 30).map((pg) => (
                          <Pressable
                            key={pg.id}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              onClose();
                              onOpenNode(pg);
                            }}
                            style={{ paddingVertical: 4, paddingHorizontal: 6 }}
                          >
                            <Text style={{ fontSize: 13, color: theme.accent }} numberOfLines={1}>
                              {pg.title}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                  </View>
                );
              })
            )
          )}

          {activeTab === "ai" && (
            <View style={{ gap: 10 }}>
              {/* Top Bar: Title + Clear + Providers */}
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: "700", color: theme.textMuted, letterSpacing: 0.4 }}>
                  ASK VAULT
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {aiTurns.length > 0 && (
                    <Pressable
                      onPress={() => {
                        void Haptics.selectionAsync();
                        aiAbortRef.current?.abort();
                        aiAbortRef.current = null;
                        setAiBusy(false);
                        setAiTurns([]);
                      }}
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 6,
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: theme.bgElevated,
                      }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.textSoft }}>Clear</Text>
                    </Pressable>
                  )}
                  {onOpenAiSettings && (
                    <Pressable
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onClose();
                        onOpenAiSettings();
                      }}
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 6,
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: theme.bgElevated,
                      }}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>Providers</Text>
                    </Pressable>
                  )}
                </View>
              </View>

              {/* Provider Selector OR Empty-State CTA */}
              {loadingAiProviders && !aiProvidersLoaded ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <ActivityIndicator size="small" color={theme.accent} />
                  <Text style={{ fontSize: 12, color: theme.textMuted }}>Checking AI providers…</Text>
                </View>
              ) : aiProvidersLoaded && aiProviders.length === 0 ? (
                <View
                  style={{
                    padding: 10,
                    borderRadius: 9,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: theme.bgElevated,
                    gap: 8,
                  }}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: "700", color: theme.text }}>
                    Connect a Local or BYOK AI Provider
                  </Text>
                  <Text style={{ fontSize: 12, color: theme.textMuted, lineHeight: 17 }}>
                    Use Ollama / LM Studio locally (100% private) or bring your own API key for Claude, OpenAI, or Gemini.
                  </Text>
                  {onOpenAiSettings ? (
                    <Pressable
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onClose();
                        onOpenAiSettings();
                      }}
                      style={{
                        alignSelf: "flex-start",
                        backgroundColor: theme.accent,
                        borderRadius: 8,
                        paddingHorizontal: 11,
                        paddingVertical: 7,
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "700", color: theme.accentText }}>
                        Connect AI Provider…
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : aiProviders.length > 0 ? (
                <View style={{ gap: 6 }}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {aiProviders.map((p) => {
                      const active = p.name === aiSelectedConn;
                      return (
                        <Pressable
                          key={p.name}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setAiSelectedConn(p.name);
                            setAiModelOverride("");
                          }}
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 5,
                            borderRadius: 999,
                            borderWidth: 1,
                            borderColor: active ? theme.accentBorder : theme.border,
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 11.5,
                              fontWeight: active ? "700" : "500",
                              color: active ? theme.accent : theme.textSoft,
                            }}
                          >
                            {p.allow_local ? "⌂ " : ""}
                            {p.name}
                            {p.default_model ? ` · ${p.default_model}` : ""}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  <TextInput
                    value={aiModelOverride}
                    onChangeText={setAiModelOverride}
                    placeholder={`Model override (default: ${activeAiConn?.default_model || "auto"})`}
                    placeholderTextColor={theme.textDim}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={{
                      borderWidth: 1,
                      borderColor: theme.border,
                      borderRadius: 8,
                      paddingHorizontal: 9,
                      paddingVertical: 6,
                      color: theme.text,
                      backgroundColor: theme.bgInput,
                      fontSize: 12,
                    }}
                    keyboardAppearance={theme.mode}
                  />

                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <Text style={{ fontSize: 12, color: theme.textMuted, flex: 1 }} numberOfLines={1}>
                      Include current note{currentNode?.title ? `: ${currentNode.title}` : ""}
                    </Text>
                    <Switch
                      value={aiIncludeCurrent}
                      onValueChange={setAiIncludeCurrent}
                      trackColor={{ false: theme.borderStrong, true: theme.accent }}
                    />
                  </View>
                </View>
              ) : null}

              {/* Question Input + Ask / Stop Button */}
              <View style={{ flexDirection: "row", gap: 6 }}>
                <TextInput
                  value={aiQuestion}
                  onChangeText={setAiQuestion}
                  placeholder="Ask your vault…"
                  placeholderTextColor={theme.textMuted}
                  returnKeyType="send"
                  onSubmitEditing={() => void handleAskVault()}
                  style={{
                    flex: 1,
                    borderWidth: 1,
                    borderColor: theme.border,
                    borderRadius: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    color: theme.text,
                    backgroundColor: theme.bgInput,
                    fontSize: 13,
                  }}
                  keyboardAppearance={theme.mode}
                />
                {aiBusy ? (
                  <Pressable
                    onPress={stopAskVault}
                    style={{
                      backgroundColor: theme.errBg,
                      borderWidth: 1,
                      borderColor: theme.err,
                      borderRadius: 8,
                      paddingHorizontal: 11,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                    }}
                  >
                    <ActivityIndicator size="small" color={theme.err} />
                    <Text style={{ color: theme.err, fontSize: 12, fontWeight: "700" }}>Stop</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => void handleAskVault()}
                    disabled={!aiQuestion.trim() || (aiProvidersLoaded && aiProviders.length === 0)}
                    style={{
                      backgroundColor: theme.accent,
                      borderRadius: 8,
                      paddingHorizontal: 12,
                      justifyContent: "center",
                      opacity:
                        !aiQuestion.trim() || (aiProvidersLoaded && aiProviders.length === 0) ? 0.5 : 1,
                    }}
                  >
                    <Text style={{ color: theme.accentText, fontSize: 12.5, fontWeight: "600" }}>
                      Ask
                    </Text>
                  </Pressable>
                )}
              </View>

              {/* Quick Prompt Chips when chat is empty */}
              {aiTurns.length === 0 && (
                <View style={{ gap: 6 }}>
                  <Text style={{ fontSize: 11.5, color: theme.textMuted, lineHeight: 16 }}>
                    Answers include clickable [[Page]] links and source citations.
                  </Text>
                  {aiQuickPrompts.map((qp) => (
                    <Pressable
                      key={qp}
                      disabled={aiBusy || (aiProvidersLoaded && aiProviders.length === 0)}
                      onPress={() => void handleAskVault(qp)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: theme.bgElevated,
                        opacity: aiBusy || (aiProvidersLoaded && aiProviders.length === 0) ? 0.5 : 1,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: theme.text, lineHeight: 17 }}>✦ {qp}</Text>
                    </Pressable>
                  ))}
                </View>
              )}

              {/* Conversation Turns */}
              {aiTurns.map((t, idx) => {
                const prevUserQuestion =
                  t.role === "assistant" && idx > 0 && aiTurns[idx - 1]?.role === "user"
                    ? aiTurns[idx - 1].text
                    : "";
                return (
                  <View
                    key={t.id}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: theme.border,
                      backgroundColor: t.role === "user" ? theme.bgInput : theme.bgCard,
                      gap: 6,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                      {t.role === "user" ? "YOU" : `✦ ASK VAULT${t.model ? ` · ${t.model}` : ""}`}
                    </Text>
                    {t.error ? (
                      <Text style={{ fontSize: 12.5, color: theme.err }}>{t.error}</Text>
                    ) : t.role === "assistant" ? (
                      <Text style={{ fontSize: 13, color: theme.text, lineHeight: 19 }} selectable>
                        {splitAskVaultWikilinks(t.text).map((seg, sIdx) =>
                          seg.kind === "link" ? (
                            <Text
                              key={sIdx}
                              onPress={() => openAskVaultTarget(seg.target || seg.value)}
                              style={{
                                color: theme.accent,
                                fontWeight: "600",
                                textDecorationLine: "underline",
                              }}
                            >
                              [[{seg.value}]]
                            </Text>
                          ) : (
                            <Text key={sIdx}>{seg.value}</Text>
                          ),
                        )}
                      </Text>
                    ) : (
                      <Text style={{ fontSize: 13, color: theme.text, lineHeight: 19 }}>{t.text}</Text>
                    )}

                    {(t.citations?.length ?? 0) > 0 && (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
                        {t.citations!.map((c) => (
                          <Pressable
                            key={c.id}
                            onPress={() => openAskVaultTarget(c.title, c.id)}
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 4,
                              borderRadius: 999,
                              borderWidth: 1,
                              borderColor: theme.border,
                              backgroundColor: theme.accentBg,
                            }}
                          >
                            <Text style={{ fontSize: 11.5, color: theme.accent, fontWeight: "600" }}>
                              ↗ {c.title}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    )}

                    {t.role === "assistant" && !t.error && t.text.trim().length > 0 && (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
                        <Pressable
                          onPress={() => {
                            void Clipboard.setStringAsync(t.text);
                            void Haptics.selectionAsync();
                            setAiCopiedTurnId(t.id);
                            onNotify?.("Copied answer");
                            setTimeout(() => {
                              setAiCopiedTurnId((cur) => (cur === t.id ? null : cur));
                            }, 1500);
                          }}
                          style={{
                            paddingHorizontal: 8,
                            paddingVertical: 5,
                            borderRadius: 6,
                            borderWidth: 1,
                            borderColor: theme.border,
                            backgroundColor: theme.bgElevated,
                          }}
                        >
                          <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.textSoft }}>
                            {aiCopiedTurnId === t.id ? "Copied" : "Copy"}
                          </Text>
                        </Pressable>
                        {currentNode && onInsertIntoNote && (
                          <Pressable
                            onPress={() => {
                              void Haptics.selectionAsync();
                              void onInsertIntoNote(t.text);
                            }}
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 5,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: theme.accentBorder,
                              backgroundColor: theme.accentBg,
                            }}
                          >
                            <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>
                              Insert into note
                            </Text>
                          </Pressable>
                        )}
                        {onCreateNoteFromAnswer && (
                          <Pressable
                            onPress={() => {
                              void Haptics.selectionAsync();
                              const cleanTitle = prevUserQuestion
                                ? prevUserQuestion.replace(/[?\n]+/g, " ").trim().slice(0, 60)
                                : "Ask Vault Answer";
                              void onCreateNoteFromAnswer(cleanTitle || "Ask Vault Answer", t.text);
                            }}
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 5,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: theme.border,
                              backgroundColor: theme.bgElevated,
                            }}
                          >
                            <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.textSoft }}>
                              New note
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  drawer: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    borderLeftWidth: StyleSheet.hairlineWidth,
    elevation: 16,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: -4, height: 0 },
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  tabRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingRight: 4,
  },
  tabBtn: {
    minHeight: 32,
    paddingVertical: 6,
    paddingHorizontal: 9,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  moreTabBtn: {
    flexDirection: "row",
    gap: 3,
  },
  moreSwitcherBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  moreSwitcherPill: {
    flex: 1,
    minHeight: 34,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  tabTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  body: {
    flex: 1,
  },
  bodyContent: {
    padding: 12,
    gap: 6,
  },
  empty: {
    fontSize: 13,
    lineHeight: 19,
    paddingVertical: 12,
  },
  emptySmall: {
    fontSize: 12.5,
    lineHeight: 17,
    paddingVertical: 4,
    paddingLeft: 4,
  },
  filterInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 7,
    paddingHorizontal: 9,
    height: 34,
    marginBottom: 4,
  },
  filterInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
  },
  outlineRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingVertical: 7,
    paddingRight: 8,
    borderRadius: 6,
  },
  headingLevelTag: {
    fontSize: 10,
    fontWeight: "700",
    width: 18,
  },
  outlineTxt: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 2,
  },
  sectionHeaderTxt: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  mentionCardHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  countPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
  },
  countPillTxt: {
    fontSize: 10.5,
    fontWeight: "700",
  },
  snippetBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  snippetTxt: {
    fontSize: 12,
    lineHeight: 17,
  },
  linkActionBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tagTreeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingVertical: 4,
  },
  tagChevronBtn: {
    width: 20,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  tagLabelBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 3,
    paddingHorizontal: 4,
    borderRadius: 6,
    minWidth: 0,
  },
  tagNameTxt: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "500",
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: 10,
    gap: 4,
  },
  cardTitle: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  cardMeta: {
    fontSize: 11.5,
  },
  quote: {
    fontSize: 12,
    fontStyle: "italic",
    borderLeftWidth: 2,
    paddingLeft: 8,
    marginBottom: 4,
  },
  commentHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  commentAuthor: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  commentBody: {
    fontSize: 13,
    lineHeight: 19,
  },
  commentComposer: {
    gap: 6,
    marginTop: 6,
  },
  commentInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    padding: 9,
    minHeight: 56,
    fontSize: 13.5,
    textAlignVertical: "top",
  },
  commentSend: {
    alignSelf: "flex-end",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 7,
  },
});
