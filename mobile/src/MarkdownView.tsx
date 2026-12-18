import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useMemo, useState } from "react";
import {
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { authHeaders, resolveBlobUrl } from "./api";
import { IconCheck, IconCheckSquare, IconCopy, IconSquare } from "./Icons";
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
  | { type: "heading"; level: number; text: string }
  | { type: "callout"; kind: CalloutKind; title: string; text: string }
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
const CALLOUT_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFO|TODO|QUOTE)\](?:\s+(.*))?$/i;

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((c) => c.trim());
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

function parseBlocks(raw: string): MdBlock[] {
  const blocks: MdBlock[] = [];
  const normalized = (raw || "").replace(/\r\n/g, "\n");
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

    // Headings
    const hMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (hMatch) {
      blocks.push({ type: "heading", level: hMatch[1].length, text: hMatch[2] });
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

    // Blockquote / Callout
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
        const title = (cMatch[2] || cMatch[1]).trim();
        blocks.push({
          type: "callout",
          kind,
          title,
          text: qLines.slice(1).join("\n").trim(),
        });
      } else {
        blocks.push({ type: "quote", text: qLines.join("\n") });
      }
      continue;
    }

    // Bullet / Ordered / Task list
    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const rawItems: Array<{
        lineIndex: number;
        indentCols: number;
        rawMarker: string;
        text: string;
        task?: { checked: boolean };
      }> = [];
      while (
        i < lines.length &&
        (/^\s*[-*+]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i]))
      ) {
        const m = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(lines[i]);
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
        const isOrdered = /^\d+\.$/.test(it.rawMarker);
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

    // Paragraph
    const pBuf: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const ct = cur.trim();
      if (!ct) break;
      if (ct.startsWith("```")) break;
      if (EMBED_LINE_RE.test(ct) || ROW_LINE_RE.test(ct) || ct === ":::trackr-text:::" || ct === ":::") break;
      if (IMG_LINE_RE.test(ct)) break;
      if (/^#{1,4}\s+/.test(ct)) break;
      if (/^([-*_])\1{2,}$/.test(ct)) break;
      if (ct.startsWith(">")) break;
      if (/^\s*[-*+]\s+/.test(cur) || /^\s*\d+\.\s+/.test(cur)) break;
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

  return blocks;
}

/** Toggle a markdown task checkbox on a given 0-based line index. */
export function toggleTaskCheckboxInMarkdown(bodyMd: string, lineIndex: number): string {
  const lines = (bodyMd || "").replace(/\r\n/g, "\n").split("\n");
  if (lineIndex < 0 || lineIndex >= lines.length) return bodyMd;
  const line = lines[lineIndex];
  const updated = line.replace(/^(\s*[-*+]\s+\[)([ xX])(\]\s+)/, (_m, pre, mark, post) => {
    const next = mark.toLowerCase() === "x" ? " " : "x";
    return `${pre}${next}${post}`;
  });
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
  onToggleTask?: (lineIndex: number, nextChecked: boolean) => void;
  onRenderEmbedBlock?: (blockId: number) => React.ReactNode;
}

export const MarkdownView = memo(function MarkdownView({
  text,
  server,
  allNodes,
  onOpenNode,
  onOpenWikilink,
  onToggleTask,
  onRenderEmbedBlock,
}: MarkdownViewProps) {
  const { theme } = useTheme();
  const blocks = useMemo(() => parseBlocks(text || ""), [text]);

  if (blocks.length === 0) return null;

  const renderInline = (input: string): React.ReactNode[] => {
    // Splits on [[wikilink]], [label](url), `code`, $inline math$, **bold**, ~~strike~~, *italic*
    const parts = input.split(
      /(\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)|`[^`]+`|\$[^$\n]+\$|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\n]+\*)/g,
    );
    return parts.map((part, idx) => {
      if (!part) return null;

      // [[target]] or [[target|alias]]
      const wikiMatch = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(part);
      if (wikiMatch) {
        const target = wikiMatch[1].trim();
        const label = (wikiMatch[2] || wikiMatch[1]).trim();
        return (
          <Text
            key={idx}
            style={[
              styles.wikilink,
              { color: theme.accent, backgroundColor: theme.accentBg },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenWikilink?.(target);
            }}
          >
            {` ${label} `}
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
              if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) {
                void Linking.openURL(href).catch(() => {});
              } else {
                onOpenWikilink?.(href);
              }
            }}
          >
            {label}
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

  const calloutAccent = (kind: CalloutKind): { border: string; bg: string; fg: string } => {
    switch (kind) {
      case "tip":
        return { border: theme.ok, bg: theme.okBg, fg: theme.ok };
      case "warning":
        return { border: theme.warn, bg: theme.warnBg, fg: theme.warn };
      case "caution":
        return { border: theme.err, bg: theme.errBg, fg: theme.err };
      case "important":
        return { border: theme.accent, bg: theme.accentBg, fg: theme.accent };
      default:
        return { border: theme.borderStrong, bg: theme.bgCard, fg: theme.textSoft };
    }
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
              block.level === 1 ? 22 : block.level === 2 ? 18.5 : block.level === 3 ? 16 : 14.5;
            return (
              <Text
                key={bIdx}
                selectable
                style={[
                  styles.heading,
                  {
                    fontSize,
                    lineHeight: Math.round(fontSize * 1.35),
                    color: theme.text,
                    marginTop: bIdx === 0 ? 0 : 12,
                  },
                ]}
              >
                {renderInline(block.text)}
              </Text>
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
              <CalloutBlock key={bIdx} kind={block.kind} title={block.title}>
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
                      <Pressable
                        hitSlop={8}
                        style={styles.taskBox}
                        onPress={() => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          onToggleTask?.(item.lineIndex, !item.task!.checked);
                        }}
                      >
                        {item.task.checked ? (
                          <IconCheckSquare size={17} color={theme.ok} />
                        ) : (
                          <IconSquare size={17} color={theme.textMuted} />
                        )}
                      </Pressable>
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
                        style={[styles.tableCell, styles.tableHeadCell, { color: theme.text }]}
                      >
                        {h}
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
                          style={[styles.tableCell, { color: theme.textSoft }]}
                        >
                          {row[ci] ?? ""}
                        </Text>
                      ))}
                    </View>
                  ))}
                </View>
              </ScrollView>
            );

          case "image": {
            const uri = server ? resolveBlobUrl(server, block.url) : block.url;
            if (!uri) return null;
            return (
              <View
                key={bIdx}
                style={[
                  styles.imageWrap,
                  { borderColor: theme.border, backgroundColor: theme.bgCard },
                ]}
              >
                <Image
                  source={{
                    uri,
                    headers: server?.token ? authHeaders(server.token) : undefined,
                  }}
                  style={styles.image}
                  resizeMode="contain"
                />
                {block.alt && block.alt !== "Image" ? (
                  <Text style={[styles.imageCaption, { color: theme.textMuted }]}>
                    {block.alt}
                  </Text>
                ) : null}
              </View>
            );
          }

          default:
            return null;
        }
      })}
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
  wikilink: {
    fontWeight: "600",
    borderRadius: 5,
    overflow: "hidden",
  },
  inlineCode: {
    fontFamily: "monospace",
    fontSize: 13,
    paddingHorizontal: 5,
    borderRadius: 4,
  },
  codeBox: {
    borderRadius: 11,
    borderWidth: 1,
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
  callout: {
    borderLeftWidth: 3,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    gap: 4,
  },
  calloutTitle: { fontSize: 12.5, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.4 },
  quoteText: { fontSize: 14.5, lineHeight: 21 },
  list: { gap: 6 },
  listRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  taskBox: { paddingTop: 2 },
  listMarker: { width: 18, fontSize: 14.5, lineHeight: 22, textAlign: "center" },
  listText: { flex: 1, fontSize: 15, lineHeight: 22 },
  tableWrap: {
    borderWidth: 1,
    borderRadius: 10,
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
  tableHeadCell: { fontWeight: "700" },
  imageWrap: {
    borderWidth: 1,
    borderRadius: 11,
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
});
