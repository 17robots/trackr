import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useMemo, useState } from "react";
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
import { IconCheck, IconCheckSquare, IconCopy, IconSquare, IconX } from "./Icons";
import {
  CalloutBlock,
  formatLatexMath,
  MathBlock,
  MermaidBlock,
  TransclusionCard,
} from "./RichMarkdownExtras";
import { useTheme } from "./theme";
import type { SavedServer, TrackrNode } from "./types";

type ListItem = {
  lineIndex: number;
  depth: number;
  marker: string;
  text: string;
  task?: { checked: boolean };
};

type CalloutKind = "note" | "tip" | "important" | "warning" | "caution" | "info" | "todo" | "quote";

type MdBlock =
  | { type: "code"; lang?: string; text: string }
  | { type: "math"; latex: string }
  | { type: "transclusion"; target: string }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "heading"; level: number; text: string; slug: string }
  | { type: "callout"; kind: CalloutKind; title: string; text: string; collapsible: boolean; defaultCollapsed: boolean }
  | { type: "quote"; text: string }
  | { type: "hr" }
  | { type: "list"; items: ListItem[] }
  | { type: "image"; alt: string; url: string }
  | { type: "embed"; blockId: number }
  | { type: "paragraph"; text: string };

const IMG_LINE_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/;
const TRANSCLUSION_LINE_RE = /^!\[\[([^\]]+)\]\]\s*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const EMBED_LINE_RE = /^:::trackr-embed\s+(\d+):::$/;
const ROW_LINE_RE = /^:::trackr-row\s+(.+?)(:::)?$/;
const TASK_RE = /^\[([ xX])\]\s+(.*)$/;
const CALLOUT_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFO|TODO|QUOTE)\]([+-])?(?:\s+(.*))?$/i;
const FOOTNOTE_DEF_RE = /^\[\^([^\]]+)\]:\s*(.*)$/;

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

function parseBlocksAndFootnotes(raw: string): {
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
      blocks.push({ type: "transclusion", target: transMatch[1].trim() });
      i += 1;
      continue;
    }

    // Standalone image line
    const imgMatch = IMG_LINE_RE.exec(trimmed);
    if (imgMatch) {
      blocks.push({ type: "image", alt: imgMatch[1] || "Image", url: imgMatch[2] });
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
        const kind = cMatch[1].toLowerCase() as CalloutKind;
        const foldFlag = cMatch[2];
        const title = (cMatch[3] || cMatch[1]).trim();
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
      blocks.push({ type: "list", items });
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
    blocks.push({ type: "paragraph", text: pBuf.join("\n") });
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

export interface MarkdownViewProps {
  text: string;
  server?: SavedServer | null;
  allNodes?: TrackrNode[];
  onOpenNode?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string) => void;
  onOpenTag?: (tag: string) => void;
  onJumpToHeading?: (slug: string) => void;
  onHeadingLayout?: (slug: string, y: number) => void;
  onToggleTask?: (lineIndex: number, nextChecked: boolean) => void;
  /** Optional mapping from 0-based line index in `text` to original 0-based line index in `bodyMd` (-1 for synthetic lines). */
  sourceLines?: number[];
  onRenderEmbedBlock?: (blockId: number) => React.ReactNode;
}

export const MarkdownView = memo(function MarkdownView({
  text,
  server,
  allNodes,
  onOpenNode,
  onOpenWikilink,
  onOpenTag,
  onJumpToHeading,
  onHeadingLayout,
  onToggleTask,
  sourceLines,
  onRenderEmbedBlock,
}: MarkdownViewProps) {
  const { theme } = useTheme();
  const { blocks, footnotes } = useMemo(() => parseBlocksAndFootnotes(text || ""), [text]);
  const [zoomImage, setZoomImage] = useState<{
    source: { uri: string; headers?: Record<string, string> };
    alt: string;
  } | null>(null);

  if (blocks.length === 0 && footnotes.length === 0) return null;

  const renderInline = (input: string): React.ReactNode[] => {
    // Splits on [[wikilink]], [label](url), [^footnote], ==highlight==, `code`, $inline math$, **bold**, ~~strike~~, *italic*, #tag
    const parts = input.split(
      /(\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)|\[\^[^\]]+\]|==[^=\n]+==|`[^`]+`|(?<!\\)(?<!\$)\$(?!\$|\s)(?:[^$\n]*?[^\s$\\])\$(?!\d|\$)|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\n]+\*|(?:^|(?<=\s))#[A-Za-z][A-Za-z0-9_/-]*)/g,
    );
    return parts.map((part, idx) => {
      if (!part) return null;

      // [[target]] or [[target|alias]] or [[#heading]]
      const wikiMatch = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(part);
      if (wikiMatch) {
        const target = wikiMatch[1].trim();
        const label = (wikiMatch[2] || wikiMatch[1]).trim();
        return (
          <Text
            key={idx}
            style={[
              styles.wikilink,
              { color: theme.accent },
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
        switch (block.type) {
          case "embed": {
            const rendered = onRenderEmbedBlock?.(block.blockId);
            return rendered ? <View key={bIdx}>{rendered}</View> : null;
          }

          case "heading": {
            const fontSize =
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
            return (
              <View
                key={bIdx}
                onLayout={
                  onHeadingLayout
                    ? (e) => onHeadingLayout(block.slug, e.nativeEvent.layout.y)
                    : undefined
                }
              >
                <Text
                  selectable
                  style={[
                    styles.heading,
                    {
                      fontSize,
                      lineHeight: Math.round(fontSize * 1.35),
                      color: block.level >= 6 ? theme.textMuted : theme.text,
                      marginTop: bIdx === 0 ? 0 : block.level >= 5 ? 8 : 12,
                      letterSpacing: block.level >= 6 ? 0.3 : -0.3,
                      textTransform: block.level >= 6 ? "uppercase" : "none",
                    },
                  ]}
                >
                  {renderInline(block.text)}
                </Text>
              </View>
            );
          }

          case "paragraph":
            return (
              <Text key={bIdx} selectable style={[styles.paragraph, { color: theme.textSoft }]}>
                {renderInline(block.text)}
              </Text>
            );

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
                onOpenNode={onOpenNode}
                onOpenWikilink={onOpenWikilink}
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

          case "image": {
            // MOB-SEC-01: Only attach Bearer auth header on exact same-origin server URLs
            const source = server
              ? authenticatedImageSource(server, block.url)
              : /^https?:\/\//i.test(block.url) || /^data:image\//i.test(block.url)
                ? { uri: block.url }
                : null;
            if (!source) return null;
            return (
              <Pressable
                key={bIdx}
                onPress={() => setZoomImage({ source, alt: block.alt })}
                style={[
                  styles.imageWrap,
                  { borderColor: theme.border, backgroundColor: theme.bgCard },
                ]}
              >
                <Image
                  source={source}
                  style={styles.image}
                  resizeMode="contain"
                />
                {block.alt && block.alt !== "Image" ? (
                  <Text style={[styles.imageCaption, { color: theme.textMuted }]}>
                    {block.alt}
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
