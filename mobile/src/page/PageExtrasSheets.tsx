import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { authenticatedImageSource, trackrApi } from "../api";
import { BottomSheet } from "../BottomSheet";
import { IconCheck, IconChevronRight, IconFileText, IconImage, IconLink, IconList, IconUpload } from "../Icons";
import { slugifyHeading } from "../MarkdownView";
import { resolveEffectiveNodeBody } from "../nodeBodyStore";
import { useTheme } from "../theme";
import { isBackingList, isInternalPropKey, isTemplateNode, isTrashedNode, parseNodeAliases, type SavedServer, type TrackrNode } from "../types";
import { styles } from "./pageExtrasStyles";

// ============================================================================
// 1. PageCoverIconSheet (Covers & Icons)
// ============================================================================

export interface CoverGradientPreset {
  id: string;
  label: string;
  stops: [string, string, string];
}

/** Matches desktop `web/src/pageCovers.ts` gradient IDs & palettes. */
export const COVER_GRADIENTS: CoverGradientPreset[] = [
  { id: "gradient:aurora", label: "Aurora", stops: ["#1e3a8a", "#7c3aed", "#0d9488"] },
  { id: "gradient:sunset", label: "Sunset", stops: ["#9a3412", "#db2777", "#7e22ce"] },
  { id: "gradient:ocean", label: "Ocean", stops: ["#0f172a", "#0369a1", "#06b6d4"] },
  { id: "gradient:forest", label: "Forest", stops: ["#14532d", "#0f766e", "#65a30d"] },
  { id: "gradient:ember", label: "Ember", stops: ["#450a0a", "#b91c1c", "#f59e0b"] },
  { id: "gradient:slate", label: "Midnight", stops: ["#0f172a", "#334155", "#475569"] },
];

const CRISP_SYMBOL_PRESETS = [
  "◆",
  "●",
  "▲",
  "■",
  "✦",
  "◈",
  "◎",
  "◇",
  "△",
  "□",
  "§",
  "∞",
  "Δ",
  "Ω",
  "λ",
  "#",
  "@",
  "/",
];

const MONOGRAM_PRESETS = ["DOC", "LOG", "DB", "PRJ", "API", "OPS", "REF", "MAP"];

export function CoverGradientSvg({
  preset,
  height = 88,
  borderRadius = 10,
}: {
  preset: CoverGradientPreset;
  height?: number;
  borderRadius?: number;
}) {
  const gradId = `cov_${preset.id.replace(/[^a-z0-9]/gi, "_")}`;
  return (
    <View style={{ height, borderRadius, overflow: "hidden", width: "100%" }}>
      <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 200 100">
        <Defs>
          <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={preset.stops[0]} />
            <Stop offset="52%" stopColor={preset.stops[1]} />
            <Stop offset="100%" stopColor={preset.stops[2]} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="200" height="100" fill={`url(#${gradId})`} />
      </Svg>
    </View>
  );
}

export interface PageCoverIconSheetProps {
  visible: boolean;
  onClose: () => void;
  node: TrackrNode;
  server: SavedServer;
  wsId: number;
  onSave: (patch: { icon?: string | null; cover?: string | null }) => void | Promise<void>;
}

export function PageCoverIconSheet({
  visible,
  onClose,
  node,
  server,
  wsId,
  onSave,
}: PageCoverIconSheetProps) {
  const { theme } = useTheme();
  const initialIcon = typeof node.props?.icon === "string" ? node.props.icon : "";
  const initialCover = typeof node.props?.cover === "string" ? node.props.cover : "";

  const [iconDraft, setIconDraft] = useState(initialIcon);
  const [coverDraft, setCoverDraft] = useState(initialCover);
  const [customUrl, setCustomUrl] = useState(
    initialCover && !initialCover.startsWith("gradient:") ? initialCover : "",
  );
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const wasVisibleRef = useRef(false);
  const prevNodeIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!visible) {
      wasVisibleRef.current = false;
      return;
    }
    const justOpened = !wasVisibleRef.current;
    const switchedNode = prevNodeIdRef.current !== node.id;
    wasVisibleRef.current = true;
    prevNodeIdRef.current = node.id;
    if (!justOpened && !switchedNode) return;
    const ic = typeof node.props?.icon === "string" ? node.props.icon : "";
    const cv = typeof node.props?.cover === "string" ? node.props.cover : "";
    setIconDraft(ic);
    setCoverDraft(cv);
    setCustomUrl(cv && !cv.startsWith("gradient:") ? cv : "");
  }, [visible, node.id, node.props?.icon, node.props?.cover]);

  const effectiveCoverDraft = customUrl.trim() || coverDraft.trim();

  const activeGradient = useMemo(
    () => (visible ? COVER_GRADIENTS.find((g) => g.id === effectiveCoverDraft) ?? null : null),
    [visible, effectiveCoverDraft],
  );

  const resolvedCoverSource = useMemo(() => {
    if (!visible) return null;
    const c = effectiveCoverDraft;
    if (!c || c.startsWith("gradient:")) return null;
    return authenticatedImageSource(server, c);
  }, [visible, effectiveCoverDraft, server]);

  const handleUploadCover = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Permission needed", "Allow photo library access to upload a cover image.");
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.85,
      exif: false,
    });
    if (picked.canceled || !picked.assets?.length) return;
    const asset = picked.assets[0];
    setUploading(true);
    try {
      const ext = (asset.uri.split(".").pop() || "jpg").replace(/[^a-z0-9]/gi, "").slice(0, 6);
      const filename = asset.fileName || `cover-${Date.now()}.${ext || "jpg"}`;
      const mimeType = asset.mimeType || "image/jpeg";
      const { attachment } = await trackrApi.uploadBlob(
        server,
        wsId,
        asset.uri,
        filename,
        mimeType,
        node.id,
      );
      setCoverDraft(attachment.url);
      setCustomUrl(attachment.url);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Could not upload image.");
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const nextIcon = iconDraft.trim() || null;
      const nextCover = (customUrl.trim() || coverDraft.trim()) || null;
      await onSave({ icon: nextIcon, cover: nextCover });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (err) {
      Alert.alert(
        "Save failed",
        err instanceof Error ? err.message : "Could not update cover & icon.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Page Icon & Cover"
      maxHeightFraction={0.88}
      headerRight={
        <Pressable
          disabled={saving || uploading}
          onPress={() => void handleSave()}
          style={[styles.primaryPillBtn, { backgroundColor: theme.accent, opacity: saving ? 0.6 : 1 }]}
        >
          <Text style={[styles.primaryPillText, { color: theme.accentText }]}>
            {saving ? "Saving..." : "Apply"}
          </Text>
        </Pressable>
      }
    >
      <ScrollView contentContainerStyle={styles.sheetScroll}>
        {/* Live Preview */}
        <View style={[styles.coverPreviewCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
          {activeGradient ? (
            <CoverGradientSvg preset={activeGradient} height={96} borderRadius={0} />
          ) : resolvedCoverSource ? (
            <Image
              source={resolvedCoverSource}
              style={{ width: "100%", height: 96 }}
              resizeMode="cover"
            />
          ) : (
            <View style={[styles.coverEmptyPreview, { backgroundColor: theme.bgElevated }]}>
              <IconImage size={18} color={theme.textDim} />
              <Text style={{ fontSize: 12, color: theme.textMuted }}>No cover banner</Text>
            </View>
          )}
          <View style={styles.previewTitleRow}>
            {iconDraft.trim() ? (
              <View style={[styles.previewIconBadge, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}>
                <Text style={[styles.previewIconText, { color: theme.accent }]}>
                  {iconDraft.trim().slice(0, 4)}
                </Text>
              </View>
            ) : (
              <IconFileText size={16} color={theme.textMuted} />
            )}
            <Text style={[styles.previewTitleText, { color: theme.text }]} numberOfLines={1}>
              {node.title || "Untitled"}
            </Text>
          </View>
        </View>

        {/* Icon Picker */}
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHead}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>PAGE ICON</Text>
            {iconDraft.trim() ? (
              <Pressable onPress={() => setIconDraft("")} hitSlop={8}>
                <Text style={{ fontSize: 12, fontWeight: "600", color: theme.err }}>Clear icon</Text>
              </Pressable>
            ) : null}
          </View>
          <TextInput
            value={iconDraft}
            onChangeText={(t) => setIconDraft(t.slice(0, 6))}
            placeholder="Monogram or symbol (e.g. DOC, A, ◆)"
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
            style={[
              styles.input,
              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
          />
          <View style={styles.symbolGrid}>
            {CRISP_SYMBOL_PRESETS.map((sym) => {
              const active = iconDraft.trim() === sym;
              return (
                <Pressable
                  key={sym}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setIconDraft(sym);
                  }}
                  style={[
                    styles.symbolCell,
                    {
                      backgroundColor: active ? theme.accentBg : theme.bgCard,
                      borderColor: active ? theme.accentBorder : theme.border,
                    },
                  ]}
                >
                  <Text style={[styles.symbolCellText, { color: active ? theme.accent : theme.text }]}>
                    {sym}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.monogramRow}>
            {MONOGRAM_PRESETS.map((tag) => {
              const active = iconDraft.trim() === tag;
              return (
                <Pressable
                  key={tag}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setIconDraft(tag);
                  }}
                  style={[
                    styles.monogramChip,
                    {
                      backgroundColor: active ? theme.accentBg : theme.pillBg,
                      borderColor: active ? theme.accentBorder : theme.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontWeight: "700",
                      color: active ? theme.accent : theme.textSoft,
                    }}
                  >
                    {tag}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Cover Banner Picker */}
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHead}>
            <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>COVER BANNER</Text>
            {effectiveCoverDraft ? (
              <Pressable
                onPress={() => {
                  setCoverDraft("");
                  setCustomUrl("");
                }}
                hitSlop={8}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: theme.err }}>Remove cover</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.gradientGrid}>
            {COVER_GRADIENTS.map((g) => {
              const active = coverDraft.trim() === g.id;
              return (
                <Pressable
                  key={g.id}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setCoverDraft(g.id);
                    setCustomUrl("");
                  }}
                  style={[
                    styles.gradientCard,
                    {
                      borderColor: active ? theme.accent : theme.border,
                      borderWidth: active ? 2 : 1,
                    },
                  ]}
                >
                  <CoverGradientSvg preset={g} height={46} borderRadius={7} />
                  <View style={styles.gradientCardFoot}>
                    <Text style={{ fontSize: 12, fontWeight: "600", color: theme.text }}>
                      {g.label}
                    </Text>
                    {active ? <IconCheck size={13} color={theme.accent} /> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>

          {/* Upload photo button */}
          <Pressable
            disabled={uploading}
            onPress={() => void handleUploadCover()}
            style={[
              styles.uploadBtn,
              { backgroundColor: theme.bgCard, borderColor: theme.borderStrong },
            ]}
          >
            {uploading ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <IconUpload size={15} color={theme.accent} />
            )}
            <Text style={[styles.uploadBtnText, { color: theme.text }]}>
              {uploading ? "Uploading photo..." : "Upload from Photo Library"}
            </Text>
          </Pressable>

          {/* Custom image URL */}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <TextInput
              value={customUrl}
              onChangeText={(txt) => {
                setCustomUrl(txt);
                if (!txt.trim() && !coverDraft.startsWith("gradient:")) {
                  setCoverDraft("");
                }
              }}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardAppearance={theme.mode}
              placeholder="Custom image URL (https://...)"
              placeholderTextColor={theme.textDim}
              style={[
                styles.input,
                {
                  flex: 1,
                  backgroundColor: theme.bgInput,
                  borderColor: theme.border,
                  color: theme.text,
                },
              ]}
            />
            <Pressable
              onPress={() => {
                const trimmed = customUrl.trim();
                if (!trimmed) return;
                setCoverDraft(trimmed);
                void Haptics.selectionAsync();
              }}
              style={[
                styles.secondaryBtn,
                { backgroundColor: theme.pillBg, borderColor: theme.borderStrong },
              ]}
            >
              <Text style={{ fontSize: 13, fontWeight: "600", color: theme.text }}>Use URL</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </BottomSheet>
  );
}


// ============================================================================
// 3. PageOutlineSheet
// ============================================================================

export interface OutlineHeading {
  level: number;
  text: string;
  slug: string;
  line: number;
  index: number;
}

export interface PageOutlineSheetProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  bodyMd: string;
  onSelectHeading?: (heading: OutlineHeading) => void;
}

export function PageOutlineSheet({
  visible,
  onClose,
  title,
  bodyMd,
  onSelectHeading,
}: PageOutlineSheetProps) {
  const { theme } = useTheme();

  const { headings, stats } = useMemo(() => {
    if (!visible) {
      return {
        headings: [] as OutlineHeading[],
        stats: { words: 0, chars: 0, lines: 0, headingCount: 0, readMin: 1 },
      };
    }
    const raw = (bodyMd || "").replace(/\r\n/g, "\n");
    const lines = raw.split("\n");
    const out: OutlineHeading[] = [];
    let inFence = false;
    let headingIdx = 0;

    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (trimmed.startsWith("```")) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = /^(#{1,6})\s+(.+?)(?:\s+#+)?$/.exec(trimmed);
      if (m) {
        const headingText = m[2].trim();
        out.push({
          level: m[1].length,
          text: headingText,
          slug: slugifyHeading(headingText),
          line: i,
          index: headingIdx++,
        });
      }
    }

    const words = raw
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    const chars = raw.length;
    const readMin = Math.max(1, Math.ceil(words / 200));
    return {
      headings: out,
      stats: { words, chars, lines: lines.length, headingCount: out.length, readMin },
    };
  }, [visible, bodyMd]);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={title ? `Outline · ${title}` : "Page Outline"}
      maxHeightFraction={0.8}
    >
      <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 }}>
        <View style={[styles.statsStrip, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
          <View style={styles.statCell}>
            <Text style={[styles.statVal, { color: theme.text }]}>{stats.words}</Text>
            <Text style={[styles.statLbl, { color: theme.textMuted }]}>Words</Text>
          </View>
          <View style={[styles.statDivider, { backgroundColor: theme.border }]} />
          <View style={styles.statCell}>
            <Text style={[styles.statVal, { color: theme.text }]}>{stats.chars}</Text>
            <Text style={[styles.statLbl, { color: theme.textMuted }]}>Chars</Text>
          </View>
          <View style={[styles.statDivider, { backgroundColor: theme.border }]} />
          <View style={styles.statCell}>
            <Text style={[styles.statVal, { color: theme.text }]}>{stats.headingCount}</Text>
            <Text style={[styles.statLbl, { color: theme.textMuted }]}>Headings</Text>
          </View>
          <View style={[styles.statDivider, { backgroundColor: theme.border }]} />
          <View style={styles.statCell}>
            <Text style={[styles.statVal, { color: theme.text }]}>{stats.readMin}m</Text>
            <Text style={[styles.statLbl, { color: theme.textMuted }]}>Read</Text>
          </View>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.sheetScroll}>
        {headings.length === 0 ? (
          <View style={styles.inlineEmpty}>
            <IconList size={22} color={theme.textDim} />
            <Text style={{ fontSize: 13.5, color: theme.textMuted, textAlign: "center" }}>
              No Markdown headings (# to ######) found in this page.
            </Text>
          </View>
        ) : (
          headings.map((h) => (
            <Pressable
              key={`${h.line}-${h.index}`}
              onPress={() => {
                void Haptics.selectionAsync();
                onSelectHeading?.(h);
                onClose();
              }}
              style={[
                styles.outlineRow,
                {
                  paddingLeft: 10 + (h.level - 1) * 14,
                  borderBottomColor: theme.rowSep,
                },
              ]}
            >
              <View style={[styles.headingBadge, { backgroundColor: theme.pillBg }]}>
                <Text style={{ fontSize: 10.5, fontWeight: "700", color: theme.textMuted }}>
                  H{h.level}
                </Text>
              </View>
              <Text
                style={[
                  styles.outlineText,
                  {
                    color: h.level <= 2 ? theme.text : theme.textSoft,
                    fontWeight: h.level === 1 ? "700" : h.level === 2 ? "600" : "500",
                  },
                ]}
                numberOfLines={2}
              >
                {h.text}
              </Text>
              <IconChevronRight size={13} color={theme.textDim} />
            </Pressable>
          ))
        )}
      </ScrollView>
    </BottomSheet>
  );
}

// ============================================================================
// 4. PageBacklinksSheet
// ============================================================================

interface BacklinkEntry {
  source: TrackrNode;
  kind: "wikilink" | "relation";
  snippet: string;
  propKey?: string;
}

export interface PageBacklinksSheetProps {
  visible: boolean;
  onClose: () => void;
  node: TrackrNode;
  allNodes: TrackrNode[];
  onOpenNode: (target: TrackrNode) => void;
}

export function extractWikilinkTargets(body: string): Array<{ target: string; raw: string; index: number }> {
  const results: Array<{ target: string; raw: string; index: number }> = [];
  if (!body) return results;
  const re = /!?\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    results.push({ target: m[1].trim(), raw: m[0], index: m.index });
  }
  return results;
}

export function PageBacklinksSheet({
  visible,
  onClose,
  node,
  allNodes,
  onOpenNode,
}: PageBacklinksSheetProps) {
  const { theme } = useTheme();

  const { backlinks, unlinkedMentions } = useMemo<{
    backlinks: BacklinkEntry[];
    unlinkedMentions: BacklinkEntry[];
  }>(() => {
    if (!visible) return { backlinks: [], unlinkedMentions: [] };
    const titleTrim = (node.title || "").trim();
    const titleLower = titleTrim.toLowerCase();
    const matchNames = new Set<string>(
      [titleTrim, ...parseNodeAliases(node)].map((s) => s.trim().toLowerCase()).filter(Boolean),
    );
    const idStr = String(node.id);
    const out: BacklinkEntry[] = [];
    const unlinked: BacklinkEntry[] = [];
    const linkedIds = new Set<number>();

    for (const other of allNodes) {
      if (other.id === node.id || isTrashedNode(other) || isTemplateNode(other) || isBackingList(other)) continue;

      // 1. Check [[wikilinks]] and ![[transclusions]] in body_md
      const otherBody = resolveEffectiveNodeBody(other);
      const links = extractWikilinkTargets(otherBody);
      let matchedBody = false;
      for (const link of links) {
        const t = link.target.toLowerCase();
        if (matchNames.has(t) || t === idStr || t === `#${idStr}`) {
          const start = Math.max(0, link.index - 45);
          const end = Math.min(otherBody.length, link.index + link.raw.length + 65);
          const snippet =
            (start > 0 ? "..." : "") +
            otherBody.slice(start, end).replace(/\s+/g, " ").trim() +
            (end < otherBody.length ? "..." : "");
          out.push({ source: other, kind: "wikilink", snippet });
          linkedIds.add(other.id);
          matchedBody = true;
          break;
        }
      }

      // 2. Check relation property references
      if (other.props) {
        for (const [key, val] of Object.entries(other.props)) {
          if (isInternalPropKey(key) || val === undefined || val === null) continue;
          const strVal = String(val).trim();
          if (!strVal) continue;
          const tokens = strVal
            .split(",")
            .map((s) =>
              s
                .trim()
                .replace(/^\[\[/, "")
                .replace(/\]\]$/, "")
                .split("|")[0]
                .trim()
                .toLowerCase(),
            )
            .filter(Boolean);
          const matchesProp = tokens.some(
            (tok) => matchNames.has(tok) || tok === idStr,
          );
          if (matchesProp) {
            out.push({
              source: other,
              kind: "relation",
              propKey: key,
              snippet: `${key}: ${strVal}`,
            });
            linkedIds.add(other.id);
            if (matchedBody) break;
          }
        }
      }

      // 3. Unlinked Mentions (plain-text mentions of page title or alias >= 3 chars not already linked)
      if (!linkedIds.has(other.id) && otherBody) {
        const candidates = [titleTrim, ...parseNodeAliases(node)].filter((s) => s.trim().length >= 3);
        const bodyLow = otherBody.toLowerCase();
        for (const cand of candidates) {
          const idx = bodyLow.indexOf(cand.trim().toLowerCase());
          if (idx >= 0) {
            const start = Math.max(0, idx - 45);
            const end = Math.min(otherBody.length, idx + cand.trim().length + 65);
            const snippet =
              (start > 0 ? "..." : "") +
              otherBody.slice(start, end).replace(/\s+/g, " ").trim() +
              (end < otherBody.length ? "..." : "");
            unlinked.push({ source: other, kind: "wikilink", snippet });
            break;
          }
        }
      }
    }

    return { backlinks: out, unlinkedMentions: unlinked.slice(0, 30) };
  }, [visible, allNodes, node]);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Backlinks (${backlinks.length})`}
      maxHeightFraction={0.82}
    >
      <ScrollView contentContainerStyle={styles.sheetScroll}>
        {backlinks.length === 0 ? (
          <View style={styles.inlineEmpty}>
            <IconLink size={22} color={theme.textDim} />
            <Text style={{ fontSize: 13.5, color: theme.textMuted, textAlign: "center" }}>
              No pages link to "{node.title || "this page"}" yet. Use [[{node.title || "Page"}]] or a Relation property from another page.
            </Text>
          </View>
        ) : (
          backlinks.map((entry, idx) => (
            <Pressable
              key={`${entry.source.id}-${entry.kind}-${idx}`}
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenNode(entry.source);
                onClose();
              }}
              style={[
                styles.backlinkCard,
                { backgroundColor: theme.bgCard, borderColor: theme.border },
              ]}
            >
              <View style={styles.backlinkHead}>
                <IconFileText size={14} color={theme.accent} />
                <Text style={[styles.backlinkTitle, { color: theme.text }]} numberOfLines={1}>
                  {entry.source.title || "Untitled"}
                </Text>
                <View
                  style={[
                    styles.kindPill,
                    {
                      backgroundColor:
                        entry.kind === "relation" ? theme.warnBg : theme.accentBg,
                    },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: "700",
                      color: entry.kind === "relation" ? theme.warn : theme.accent,
                    }}
                  >
                    {entry.kind === "relation" ? entry.propKey || "Relation" : "Wikilink"}
                  </Text>
                </View>
              </View>
              <Text style={[styles.backlinkSnippet, { color: theme.textMuted }]} numberOfLines={3}>
                {entry.snippet}
              </Text>
            </Pressable>
          ))
        )}

        {unlinkedMentions.length > 0 && (
          <View style={{ gap: 8, marginTop: 8 }}>
            <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.6, color: theme.textMuted }}>
              UNLINKED MENTIONS ({unlinkedMentions.length})
            </Text>
            {unlinkedMentions.map((entry, idx) => (
              <Pressable
                key={`unlinked-${entry.source.id}-${idx}`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenNode(entry.source);
                  onClose();
                }}
                style={[
                  styles.backlinkCard,
                  { backgroundColor: theme.bgCard, borderColor: theme.border },
                ]}
              >
                <View style={styles.backlinkHead}>
                  <IconFileText size={14} color={theme.textMuted} />
                  <Text style={[styles.backlinkTitle, { color: theme.text }]} numberOfLines={1}>
                    {entry.source.title || "Untitled"}
                  </Text>
                  <View style={[styles.kindPill, { backgroundColor: theme.pillBg }]}>
                    <Text style={{ fontSize: 10.5, fontWeight: "600", color: theme.textMuted }}>
                      Mention
                    </Text>
                  </View>
                </View>
                <Text style={[styles.backlinkSnippet, { color: theme.textMuted }]} numberOfLines={3}>
                  {entry.snippet}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

