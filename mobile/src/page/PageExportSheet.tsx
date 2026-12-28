import * as Clipboard from "expo-clipboard";
import { Directory, File, Paths } from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Share, Text, View } from "react-native";
import { BottomSheet } from "../BottomSheet";
import { stripAllEmbedMarkers } from "../docBlocks";
import { IconCheck, IconCopy, IconFileText, IconShare } from "../Icons";
import { useTheme } from "../theme";
import { escapeHtml, isCollectionPage, isCollectionRow, isInternalPropKey, isTrashedNode, type CollectionFieldSpec, type TrackrNode } from "../types";
import { styles } from "./pageExtrasStyles";

// ============================================================================
// 5. PageExportSheet (Markdown / JSON / CSV)
// ============================================================================

export interface PageExportSheetProps {
  visible: boolean;
  onClose: () => void;
  node: TrackrNode;
  titleOverride?: string;
  bodyOverride?: string;
  allNodes?: TrackrNode[];
  collectionRows?: TrackrNode[];
  collectionFields?: CollectionFieldSpec[];
}

type ExportFormat = "markdown" | "html" | "json" | "csv";

function inlineMdToHtml(raw: string): string {
  let s = escapeHtml(raw);
  s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  s = s.replace(/==([^=]+)==/g, "<mark>$1</mark>");
  s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2">$1</a>');
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, t, a) => `<span class="wikilink">${a || t}</span>`);
  return s;
}

function markdownToSimpleHtml(md: string): string {
  const lines = (md || "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inCode = false;
  let codeBuf: string[] = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      closeList();
      if (!inCode) {
        inCode = true;
        codeBuf = [];
      } else {
        out.push(`<pre><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`);
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }
    if (!trimmed) {
      closeList();
      continue;
    }
    const hm = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (hm) {
      closeList();
      const lvl = hm[1].length;
      out.push(`<h${lvl}>${inlineMdToHtml(hm[2])}</h${lvl}>`);
      continue;
    }
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      closeList();
      out.push("<hr />");
      continue;
    }
    const lm = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (lm) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      const taskM = /^\[([ xX])\]\s+(.*)$/.exec(lm[1]);
      if (taskM) {
        const checked = taskM[1].toLowerCase() === "x";
        out.push(`<li>${checked ? "☑" : "☐"} ${inlineMdToHtml(taskM[2])}</li>`);
      } else {
        out.push(`<li>${inlineMdToHtml(lm[1])}</li>`);
      }
      continue;
    }
    if (trimmed.startsWith(">")) {
      closeList();
      out.push(`<blockquote>${inlineMdToHtml(trimmed.replace(/^>\s?/, ""))}</blockquote>`);
      continue;
    }
    closeList();
    out.push(`<p>${inlineMdToHtml(trimmed)}</p>`);
  }
  closeList();
  if (inCode) {
    out.push(`<pre><code>${escapeHtml(codeBuf.join("\n"))}</code></pre>`);
  }
  return out.join("\n");
}

function markdownToPlainText(title: string, body: string): string {
  const cleanBody = stripAllEmbedMarkers(body || "")
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/^```[^\n]*\n?|\n?```$/g, ""))
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, t, a) => (a || t).trim())
    .replace(/(\*\*|__|~~|==|`)/g, "")
    .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|$|[.,!?;:])/g, "$1$2")
    .trim();
  return [title.trim(), cleanBody].filter(Boolean).join("\n\n");
}

function csvEscape(value: unknown): string {
  let s = value === undefined || value === null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function PageExportSheet({
  visible,
  onClose,
  node,
  titleOverride,
  bodyOverride,
  allNodes,
  collectionRows,
  collectionFields,
}: PageExportSheetProps) {
  const { theme } = useTheme();
  const [format, setFormat] = useState<ExportFormat>("markdown");
  const [copied, setCopied] = useState<"export" | "plain" | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const effectiveTitle = titleOverride !== undefined ? titleOverride : node.title;
  const effectiveBody = bodyOverride !== undefined ? bodyOverride : node.body_md || "";

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  const rows = useMemo<TrackrNode[]>(() => {
    if (!visible) return [];
    if (collectionRows && collectionRows.length > 0) return collectionRows;
    if (isCollectionPage(node) && allNodes) {
      return allNodes.filter(
        (n) => !isTrashedNode(n) && n.parent_id === node.id && isCollectionRow(n),
      );
    }
    return [];
  }, [visible, allNodes, collectionRows, node]);

  const fieldNames = useMemo<string[]>(() => {
    if (!visible) return [];
    const set = new Set<string>();
    for (const f of collectionFields ?? []) {
      if (!isInternalPropKey(f.name)) set.add(f.name);
    }
    for (const r of rows) {
      for (const k of Object.keys(r.props || {})) {
        if (!isInternalPropKey(k)) set.add(k);
      }
    }
    return Array.from(set);
  }, [visible, collectionFields, rows]);

  const exportedText = useMemo(() => {
    if (!visible) return "";
    const userProps = Object.entries(node.props || {}).filter(([k]) => !isInternalPropKey(k));
    const cleanBody = stripAllEmbedMarkers(effectiveBody).trim();

    if (format === "markdown") {
      const parts: string[] = [`# ${effectiveTitle || "Untitled"}`];
      if (userProps.length > 0) {
        parts.push(userProps.map(([k, v]) => `- **${k}**: ${String(v)}`).join("\n"));
      }
      if (cleanBody) {
        parts.push(cleanBody);
      }
      if (rows.length > 0) {
        const cols = ["Title", ...fieldNames];
        const header = `| ${cols.join(" | ")} |`;
        const sep = `| ${cols.map(() => "---").join(" | ")} |`;
        const bodyRows = rows.map((r) => {
          const vals = [
            (r.title || "").replace(/\|/g, "\\|"),
            ...fieldNames.map((fn) =>
              String(r.props?.[fn] ?? "")
                .replace(/\r?\n/g, " ")
                .replace(/\|/g, "\\|"),
            ),
          ];
          return `| ${vals.join(" | ")} |`;
        });
        parts.push([header, sep, ...bodyRows].join("\n"));
      }
      return parts.join("\n\n");
    }

    if (format === "html") {
      const safeTitle = escapeHtml(effectiveTitle || "Untitled");
      const sections: string[] = [`<h1>${safeTitle}</h1>`];
      if (userProps.length > 0) {
        sections.push(
          `<dl class="props">${userProps
            .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v))}</dd>`)
            .join("")}</dl>`,
        );
      }
      if (cleanBody) {
        sections.push(markdownToSimpleHtml(cleanBody));
      }
      if (rows.length > 0) {
        const cols = ["Title", ...fieldNames];
        const thead = `<tr>${cols.map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr>`;
        const tbody = rows
          .map((r) => {
            const vals = [r.title || "", ...fieldNames.map((fn) => String(r.props?.[fn] ?? ""))];
            return `<tr>${vals.map((v) => `<td>${escapeHtml(v)}</td>`).join("")}</tr>`;
          })
          .join("\n");
        sections.push(`<table><thead>${thead}</thead><tbody>${tbody}</tbody></table>`);
      }
      return [
        "<!doctype html>",
        '<html lang="en">',
        "<head>",
        '<meta charset="utf-8" />',
        `<title>${safeTitle}</title>`,
        "<style>body{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;max-width:740px;margin:2rem auto;padding:0 1rem;line-height:1.6;color:#222}pre,code{font-family:ui-monospace,Menlo,monospace;background:#f4f4f5;border-radius:4px}pre{padding:12px;overflow:auto}code{padding:2px 4px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:6px 10px;text-align:left}blockquote{border-left:3px solid #ccc;margin:0;padding:4px 12px;color:#555}</style>",
        "</head>",
        `<body>\n${sections.join("\n")}\n</body>`,
        "</html>",
      ].join("\n");
    }

    if (format === "json") {
      const payload: Record<string, unknown> = {
        id: node.id,
        title: effectiveTitle,
        view_mode: node.view_mode,
        updated_at: node.updated_at,
        models: node.models,
        props: Object.fromEntries(userProps),
        body_md: effectiveBody,
      };
      if (rows.length > 0) {
        payload.rows = rows.map((r) => ({
          id: r.id,
          title: r.title,
          updated_at: r.updated_at,
          props: Object.fromEntries(
            Object.entries(r.props || {}).filter(([k]) => !isInternalPropKey(k)),
          ),
          body_md: r.body_md,
        }));
      }
      return JSON.stringify(payload, null, 2);
    }

    // CSV
    if (rows.length > 0) {
      const headers = ["id", "title", ...fieldNames, "updated_at"];
      const lines = [
        headers.map(csvEscape).join(","),
        ...rows.map((r) =>
          [
            r.id,
            r.title,
            ...fieldNames.map((fn) => r.props?.[fn] ?? ""),
            r.updated_at,
          ]
            .map(csvEscape)
            .join(","),
        ),
      ];
      return lines.join("\n");
    }

    const kvLines = [
      "property,value",
      `title,${csvEscape(effectiveTitle)}`,
      `updated_at,${csvEscape(node.updated_at)}`,
      ...userProps.map(([k, v]) => `${csvEscape(k)},${csvEscape(v)}`),
      `body_md,${csvEscape(cleanBody)}`,
    ];
    return kvLines.join("\n");
  }, [visible, effectiveBody, effectiveTitle, fieldNames, format, node, rows]);

  const triggerCopiedBadge = (kind: "export" | "plain") => {
    setCopied(kind);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      setCopied(null);
    }, 1600);
  };

  const handleCopy = async () => {
    await Clipboard.setStringAsync(exportedText);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    triggerCopiedBadge("export");
  };

  const handleCopyPlainText = async () => {
    const plain = markdownToPlainText(effectiveTitle || "Untitled", effectiveBody);
    await Clipboard.setStringAsync(plain);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    triggerCopiedBadge("plain");
  };

  const handleShare = async () => {
    const ext = format === "markdown" ? "md" : format;
    const mimeType =
      format === "markdown"
        ? "text/markdown"
        : format === "html"
          ? "text/html"
          : format === "json"
            ? "application/json"
            : "text/csv";
    const safeBase =
      (effectiveTitle || "Trackr Page")
        .replace(/[^A-Za-z0-9._ -]/g, "_")
        .trim()
        .slice(0, 64) || "Trackr_Page";
    const filename = `${safeBase}.${ext}`;

    try {
      const canShareFile = await Sharing.isAvailableAsync().catch(() => false);
      if (canShareFile) {
        const exportDir = new Directory(Paths.cache, "trackr-exports");
        if (!exportDir.exists) {
          exportDir.create({ intermediates: true, idempotent: true });
        }
        const outFile = new File(exportDir, filename);
        await outFile.write(exportedText);
        await Sharing.shareAsync(outFile.uri, {
          mimeType,
          dialogTitle: filename,
        });
        return;
      }
    } catch {
      // Fall through to React Native text share
    }

    try {
      await Share.share({
        title: filename,
        message: exportedText,
      });
    } catch {
      // user cancelled share
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Export Page"
      maxHeightFraction={0.85}
    >
      <View style={styles.sheetScroll}>
        {/* Format Selector */}
        <View style={styles.formatRow}>
          {(
            [
              { id: "markdown", label: "Markdown" },
              { id: "html", label: "HTML" },
              { id: "json", label: "JSON" },
              { id: "csv", label: "CSV" },
            ] as Array<{ id: ExportFormat; label: string }>
          ).map((f) => {
            const active = format === f.id;
            return (
              <Pressable
                key={f.id}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setFormat(f.id);
                }}
                style={[
                  styles.formatTab,
                  {
                    backgroundColor: active ? theme.accentBg : theme.bgCard,
                    borderColor: active ? theme.accentBorder : theme.border,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: "600",
                    color: active ? theme.accent : theme.textSoft,
                  }}
                >
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={{ fontSize: 12, color: theme.textMuted }}>
          {rows.length > 0
            ? `Includes ${rows.length} collection ${rows.length === 1 ? "row" : "rows"} · `
            : ""}
          {exportedText.length.toLocaleString()} characters
        </Text>

        {/* Export preview */}
        <ScrollView
          style={[
            styles.exportPreview,
            { backgroundColor: theme.bgCode, borderColor: theme.border },
          ]}
          contentContainerStyle={{ padding: 12 }}
        >
          <Text selectable style={[styles.rawMonoText, { color: theme.textSoft }]}>
            {exportedText.slice(0, 8000)}
            {exportedText.length > 8000 ? "\n... (preview truncated; full text will be copied/shared)" : ""}
          </Text>
        </ScrollView>

        {/* Actions */}
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pressable
            onPress={() => void handleCopy()}
            style={[
              styles.exportActionBtn,
              {
                backgroundColor: copied === "export" ? theme.okBg : theme.bgCard,
                borderColor: copied === "export" ? theme.ok : theme.borderStrong,
              },
            ]}
          >
            {copied === "export" ? (
              <IconCheck size={15} color={theme.ok} />
            ) : (
              <IconCopy size={15} color={theme.text} />
            )}
            <Text style={{ fontSize: 13, fontWeight: "600", color: copied === "export" ? theme.ok : theme.text }}>
              {copied === "export" ? "Copied" : "Copy"}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void handleCopyPlainText()}
            style={[
              styles.exportActionBtn,
              {
                backgroundColor: copied === "plain" ? theme.okBg : theme.bgCard,
                borderColor: copied === "plain" ? theme.ok : theme.borderStrong,
              },
            ]}
          >
            {copied === "plain" ? (
              <IconCheck size={15} color={theme.ok} />
            ) : (
              <IconFileText size={15} color={theme.text} />
            )}
            <Text style={{ fontSize: 13, fontWeight: "600", color: copied === "plain" ? theme.ok : theme.text }}>
              {copied === "plain" ? "Copied" : "Copy plain text"}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void handleShare()}
            style={[
              styles.exportActionBtn,
              { backgroundColor: theme.accent, borderColor: theme.accent },
            ]}
          >
            <IconShare size={15} color={theme.accentText} />
            <Text style={{ fontSize: 13, fontWeight: "700", color: theme.accentText }}>
              Share
            </Text>
          </Pressable>
        </View>
      </View>
    </BottomSheet>
  );
}

