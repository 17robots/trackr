import * as Clipboard from "expo-clipboard";
import { Directory, File, Paths } from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Image,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from "react-native-svg";
import { authenticatedImageSource, trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import { stripAllEmbedMarkers } from "./docBlocks";
import {
  IconCheck,
  IconChevronRight,
  IconClock,
  IconCopy,
  IconFileText,
  IconGraph,
  IconHash,
  IconImage,
  IconLink,
  IconList,
  IconRestore,
  IconSearch,
  IconShare,
  IconTrash,
  IconUpload,
  IconX,
} from "./Icons";
import { slugifyHeading } from "./MarkdownView";
import { useTheme } from "./theme";
import {
  isBackingList,
  isCollectionPage,
  isCollectionRow,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  parseNodeAliases,
  type CollectionFieldSpec,
  type SavedServer,
  type TrackrNode,
} from "./types";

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
// 2. Local Page History Storage & PageHistoryModal (LCS Line Diff)
// ============================================================================

export interface LocalPageSnapshot {
  id: string;
  ts: number;
  title: string;
  body_md: string;
  label?: string;
}

type DiffLineKind = "same" | "add" | "del";
interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

const HISTORY_DIR_NAME = "trackr-page-history";
const MAX_SNAPSHOTS_PER_NODE = 20;
const AUTO_SNAPSHOT_MIN_INTERVAL_MS = 45_000;
export const MAX_LOCAL_SNAP_META_ENTRIES = 50;

interface LocalSnapMetaEntry {
  ts: number;
  titleHash: string;
  bodyHash: string;
  bodyLen: number;
}

/**
 * Compact deterministic fingerprint (dual 32-bit FNV-1a + DJB2 + length) so
 * `lastLocalSnapMeta` never retains full raw `body_md` strings in memory.
 */
export function hashSnapshotText(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 = (Math.imul(h2, 33) ^ ch) >>> 0;
  }
  return `${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}:${text.length}`;
}

const lastLocalSnapMeta = new Map<string, LocalSnapMetaEntry>();

function getLocalSnapMeta(key: string): LocalSnapMetaEntry | undefined {
  const existing = lastLocalSnapMeta.get(key);
  if (!existing) return undefined;
  lastLocalSnapMeta.delete(key);
  lastLocalSnapMeta.set(key, existing);
  return existing;
}

function setLocalSnapMeta(key: string, entry: LocalSnapMetaEntry): void {
  if (lastLocalSnapMeta.has(key)) {
    lastLocalSnapMeta.delete(key);
  }
  lastLocalSnapMeta.set(key, entry);
  while (lastLocalSnapMeta.size > MAX_LOCAL_SNAP_META_ENTRIES) {
    const oldestKey = lastLocalSnapMeta.keys().next().value;
    if (oldestKey === undefined) break;
    lastLocalSnapMeta.delete(oldestKey);
  }
}

export function clearLocalSnapMetaCache(serverIdPrefix?: string): void {
  if (!serverIdPrefix) {
    lastLocalSnapMeta.clear();
    return;
  }
  const prefix = `${serverIdPrefix}::`;
  for (const key of Array.from(lastLocalSnapMeta.keys())) {
    if (key.startsWith(prefix)) {
      lastLocalSnapMeta.delete(key);
    }
  }
}

export function getLocalSnapMetaCacheSize(): number {
  return lastLocalSnapMeta.size;
}

function safeHistoryKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96) || "default";
}

function ensureHistoryDir(): Directory {
  const dir = new Directory(Paths.cache, HISTORY_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function historyFile(serverId: string, vault: string, nodeId: number): File {
  const key = safeHistoryKey(`${serverId}__${vault || "single"}__${nodeId}`);
  return new File(ensureHistoryDir(), `hist_${key}.json`);
}

export async function loadLocalPageSnapshots(
  serverId: string,
  vault: string,
  nodeId: number,
): Promise<LocalPageSnapshot[]> {
  try {
    const file = historyFile(serverId, vault, nodeId);
    if (!file.exists) return [];
    const raw = await file.text();
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is LocalPageSnapshot =>
        Boolean(
          s &&
            typeof s === "object" &&
            typeof (s as LocalPageSnapshot).id === "string" &&
            typeof (s as LocalPageSnapshot).ts === "number" &&
            typeof (s as LocalPageSnapshot).body_md === "string",
        ),
    );
  } catch {
    return [];
  }
}

export async function saveLocalPageSnapshot(
  serverId: string,
  vault: string,
  nodeId: number,
  title: string,
  body_md: string,
  opts?: { force?: boolean; label?: string },
): Promise<LocalPageSnapshot[]> {
  const mapKey = `${serverId}::${vault || "single"}::${nodeId}`;
  const now = Date.now();
  const titleHash = hashSnapshotText(title);
  const bodyHash = hashSnapshotText(body_md);
  const bodyLen = body_md.length;

  if (!opts?.force) {
    const meta = getLocalSnapMeta(mapKey);
    if (meta) {
      if (meta.bodyHash === bodyHash && meta.titleHash === titleHash) return [];
      const deltaChars = Math.abs(bodyLen - meta.bodyLen);
      if (now - meta.ts < AUTO_SNAPSHOT_MIN_INTERVAL_MS && deltaChars < 120) {
        return [];
      }
    }
  }

  const existing = await loadLocalPageSnapshots(serverId, vault, nodeId);
  const latest = existing[0];
  if (!opts?.force && latest) {
    setLocalSnapMeta(mapKey, {
      ts: latest.ts,
      titleHash: hashSnapshotText(latest.title),
      bodyHash: hashSnapshotText(latest.body_md),
      bodyLen: latest.body_md.length,
    });
    if (latest.body_md === body_md && latest.title === title) return existing;
    const deltaChars = Math.abs(bodyLen - latest.body_md.length);
    if (now - latest.ts < AUTO_SNAPSHOT_MIN_INTERVAL_MS && deltaChars < 120) {
      return existing;
    }
  }

  const snap: LocalPageSnapshot = {
    id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
    ts: now,
    title,
    body_md,
    label: opts?.label,
  };
  const next = [snap, ...existing].slice(0, MAX_SNAPSHOTS_PER_NODE);
  setLocalSnapMeta(mapKey, { ts: now, titleHash, bodyHash, bodyLen });
  try {
    const file = historyFile(serverId, vault, nodeId);
    file.write(JSON.stringify(next));
  } catch {
    // Non-fatal persistence error
  }
  return next;
}

export async function deleteLocalPageSnapshot(
  serverId: string,
  vault: string,
  nodeId: number,
  snapId: string,
): Promise<LocalPageSnapshot[]> {
  const mapKey = `${serverId}::${vault || "single"}::${nodeId}`;
  lastLocalSnapMeta.delete(mapKey);
  const existing = await loadLocalPageSnapshots(serverId, vault, nodeId);
  const next = existing.filter((s) => s.id !== snapId);
  try {
    const file = historyFile(serverId, vault, nodeId);
    file.write(JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const a = oldText === "" ? [] : oldText.split(/\r?\n/);
  const b = newText === "" ? [] : newText.split(/\r?\n/);

  if (a.length * b.length > 350_000) {
    const out: DiffLine[] = [];
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (i < a.length && i < b.length && a[i] === b[i]) {
        out.push({ kind: "same", text: a[i] });
      } else {
        if (i < a.length) out.push({ kind: "del", text: a[i] });
        if (i < b.length) out.push({ kind: "add", text: b[i] });
      }
    }
    return out;
  }

  const m = a.length;
  const n = b.length;
  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i] });
      i += 1;
    } else {
      out.push({ kind: "add", text: b[j] });
      j += 1;
    }
  }
  while (i < m) out.push({ kind: "del", text: a[i++] });
  while (j < n) out.push({ kind: "add", text: b[j++] });
  return out;
}

function formatSnapTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export interface PageHistoryModalProps {
  visible: boolean;
  onClose: () => void;
  serverId: string;
  vault: string;
  nodeId: number;
  currentTitle: string;
  currentBody: string;
  readOnly?: boolean;
  onRestore?: (title: string, body_md: string) => void;
}

export function PageHistoryModal({
  visible,
  onClose,
  serverId,
  vault,
  nodeId,
  currentTitle,
  currentBody,
  readOnly = false,
  onRestore,
}: PageHistoryModalProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const canRestore = !readOnly && Boolean(onRestore);
  const [snapshots, setSnapshots] = useState<LocalPageSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"diff" | "raw">("diff");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await loadLocalPageSnapshots(serverId, vault, nodeId);
      setSnapshots(list);
      setSelectedId((prev) =>
        prev && list.some((s) => s.id === prev) ? prev : list[0]?.id ?? null,
      );
    } finally {
      setLoading(false);
    }
  }, [serverId, vault, nodeId]);

  useEffect(() => {
    if (visible) {
      void refresh();
    }
  }, [visible, refresh]);

  const selectedSnap = useMemo(
    () => (visible ? snapshots.find((s) => s.id === selectedId) ?? null : null),
    [visible, snapshots, selectedId],
  );

  const diffLines = useMemo(() => {
    if (!visible || !selectedSnap) return [];
    // Comparing current -> selectedSnap shows what restoring will add (+) / remove (-)
    return computeLineDiff(currentBody, selectedSnap.body_md);
  }, [visible, currentBody, selectedSnap]);

  const diffSummary = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const l of diffLines) {
      if (l.kind === "add") added += 1;
      else if (l.kind === "del") removed += 1;
    }
    return { added, removed };
  }, [diffLines]);

  const handleSaveNow = async () => {
    const next = await saveLocalPageSnapshot(serverId, vault, nodeId, currentTitle, currentBody, {
      force: true,
      label: "Manual",
    });
    setSnapshots(next);
    if (next[0]) setSelectedId(next[0].id);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const handleDelete = async (id: string) => {
    const next = await deleteLocalPageSnapshot(serverId, vault, nodeId, id);
    setSnapshots(next);
    if (selectedId === id) setSelectedId(next[0]?.id ?? null);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const handleRestore = () => {
    if (!canRestore || !selectedSnap || !onRestore) return;
    Alert.alert(
      "Restore this version?",
      "Your current page text will be saved as a safety snapshot before restoring.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Restore",
          onPress: () => {
            void saveLocalPageSnapshot(serverId, vault, nodeId, currentTitle, currentBody, {
              force: true,
              label: "Before restore",
            }).finally(() => {
              onRestore(selectedSnap.title, selectedSnap.body_md);
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              onClose();
            });
          },
        },
      ],
    );
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.fullModal,
          {
            backgroundColor: theme.bg,
            paddingTop: Math.max(14, insets.top),
            paddingBottom: Math.max(14, insets.bottom),
          },
        ]}
      >
        {/* Header */}
        <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            <IconClock size={17} color={theme.accent} />
            <Text style={[styles.modalTitle, { color: theme.text }]} numberOfLines={1}>
              Page History ({snapshots.length})
            </Text>
          </View>
          <Pressable
            onPress={() => void handleSaveNow()}
            style={[styles.primaryPillBtn, { backgroundColor: theme.accentBg, borderWidth: 1, borderColor: theme.accentBorder }]}
          >
            <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accent }}>
              Save snapshot
            </Text>
          </Pressable>
          <Pressable onPress={onClose} hitSlop={8} style={styles.iconCloseBtn}>
            <IconX size={19} color={theme.textSoft} />
          </Pressable>
        </View>

        {loading ? (
          <View style={styles.centerEmpty}>
            <ActivityIndicator color={theme.accent} />
          </View>
        ) : snapshots.length === 0 ? (
          <View style={styles.centerEmpty}>
            <IconClock size={26} color={theme.textDim} />
            <Text style={[styles.emptyHead, { color: theme.text }]}>No local snapshots yet</Text>
            <Text style={[styles.emptyDesc, { color: theme.textMuted }]}>
              Tap "Save snapshot" to checkpoint this page before major edits. Up to 20 versions are kept locally.
            </Text>
          </View>
        ) : (
          <View style={{ flex: 1 }}>
            {/* Horizontal snapshot selector */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border }}
              contentContainerStyle={styles.snapRail}
            >
              {snapshots.map((snap) => {
                const active = snap.id === selectedId;
                return (
                  <Pressable
                    key={snap.id}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSelectedId(snap.id);
                    }}
                    style={[
                      styles.snapCard,
                      {
                        backgroundColor: active ? theme.accentBg : theme.bgCard,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: "700", color: active ? theme.accent : theme.text }}>
                        {formatSnapTime(snap.ts)}
                      </Text>
                      {snap.label ? (
                        <Text style={{ fontSize: 10.5, fontWeight: "600", color: theme.textMuted }}>
                          {snap.label}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={{ fontSize: 11.5, color: theme.textSoft }} numberOfLines={1}>
                      {snap.title || "Untitled"}
                    </Text>
                    <Text style={{ fontSize: 10.5, color: theme.textMuted }}>
                      {snap.body_md.length} chars
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {selectedSnap ? (
              <View style={{ flex: 1 }}>
                {/* Diff toolbar */}
                <View style={[styles.diffBar, { borderBottomColor: theme.border, backgroundColor: theme.surface }]}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Pressable
                      onPress={() => setViewMode("diff")}
                      style={[
                        styles.segChip,
                        {
                          backgroundColor: viewMode === "diff" ? theme.accentBg : theme.pillBg,
                          borderColor: viewMode === "diff" ? theme.accentBorder : theme.border,
                        },
                      ]}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "600", color: viewMode === "diff" ? theme.accent : theme.textSoft }}>
                        Diff (+{diffSummary.added} / -{diffSummary.removed})
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setViewMode("raw")}
                      style={[
                        styles.segChip,
                        {
                          backgroundColor: viewMode === "raw" ? theme.accentBg : theme.pillBg,
                          borderColor: viewMode === "raw" ? theme.accentBorder : theme.border,
                        },
                      ]}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "600", color: viewMode === "raw" ? theme.accent : theme.textSoft }}>
                        Snapshot
                      </Text>
                    </Pressable>
                  </View>
                  <Pressable onPress={() => void handleDelete(selectedSnap.id)} hitSlop={8}>
                    <IconTrash size={15} color={theme.err} />
                  </Pressable>
                </View>

                {/* Diff or Raw content */}
                <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 2 }}>
                  {selectedSnap.title !== currentTitle ? (
                    <View
                      style={[
                        styles.titleDiffBanner,
                        { backgroundColor: theme.warnBg, borderColor: theme.warn },
                      ]}
                    >
                      <Text style={{ fontSize: 12, color: theme.warn, fontWeight: "600" }}>
                        Title: "{currentTitle}" {"->"} "{selectedSnap.title}"
                      </Text>
                    </View>
                  ) : null}

                  {viewMode === "diff" ? (
                    diffLines.length === 0 ? (
                      <Text style={{ color: theme.textMuted, padding: 14 }}>Empty document.</Text>
                    ) : (
                      diffLines.map((line, idx) => {
                        const isAdd = line.kind === "add";
                        const isDel = line.kind === "del";
                        return (
                          <View
                            key={idx}
                            style={[
                              styles.diffLineRow,
                              {
                                backgroundColor: isAdd
                                  ? theme.okBg
                                  : isDel
                                    ? theme.errBg
                                    : "transparent",
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.diffPrefix,
                                {
                                  color: isAdd ? theme.ok : isDel ? theme.err : theme.textDim,
                                },
                              ]}
                            >
                              {isAdd ? "+" : isDel ? "-" : " "}
                            </Text>
                            <Text
                              selectable
                              style={[
                                styles.diffText,
                                {
                                  color: isAdd ? theme.ok : isDel ? theme.err : theme.textSoft,
                                },
                              ]}
                            >
                              {line.text || " "}
                            </Text>
                          </View>
                        );
                      })
                    )
                  ) : (
                    <Text selectable style={[styles.rawMonoText, { color: theme.textSoft }]}>
                      {selectedSnap.body_md || "(Empty snapshot)"}
                    </Text>
                  )}
                </ScrollView>

                {/* Restore footer */}
                <View style={[styles.modalFooter, { borderTopColor: theme.border, backgroundColor: theme.surface }]}>
                  <Text style={{ fontSize: 12, color: theme.textMuted, flex: 1 }} numberOfLines={1}>
                    Saved {new Date(selectedSnap.ts).toLocaleString()}
                  </Text>
                  {canRestore ? (
                    <Pressable
                      onPress={handleRestore}
                      style={[styles.restoreBtn, { backgroundColor: theme.accent }]}
                    >
                      <IconRestore size={14} color={theme.accentText} />
                      <Text style={{ fontSize: 13.5, fontWeight: "700", color: theme.accentText }}>
                        Restore version
                      </Text>
                    </Pressable>
                  ) : (
                    <Text style={{ fontSize: 12, fontWeight: "600", color: theme.textMuted }}>
                      Read-only
                    </Text>
                  )}
                </View>
              </View>
            ) : null}
          </View>
        )}
      </View>
    </Modal>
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

function extractWikilinkTargets(body: string): Array<{ target: string; raw: string; index: number }> {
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
      const links = extractWikilinkTargets(other.body_md || "");
      let matchedBody = false;
      for (const link of links) {
        const t = link.target.toLowerCase();
        if (matchNames.has(t) || t === idStr || t === `#${idStr}`) {
          const body = other.body_md || "";
          const start = Math.max(0, link.index - 45);
          const end = Math.min(body.length, link.index + link.raw.length + 65);
          const snippet =
            (start > 0 ? "..." : "") +
            body.slice(start, end).replace(/\s+/g, " ").trim() +
            (end < body.length ? "..." : "");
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
      if (!linkedIds.has(other.id) && other.body_md) {
        const candidates = [titleTrim, ...parseNodeAliases(node)].filter((s) => s.trim().length >= 3);
        const bodyLow = other.body_md.toLowerCase();
        for (const cand of candidates) {
          const idx = bodyLow.indexOf(cand.trim().toLowerCase());
          if (idx >= 0) {
            const start = Math.max(0, idx - 45);
            const end = Math.min(other.body_md.length, idx + cand.trim().length + 65);
            const snippet =
              (start > 0 ? "..." : "") +
              other.body_md.slice(start, end).replace(/\s+/g, " ").trim() +
              (end < other.body_md.length ? "..." : "");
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

type ExportFormat = "markdown" | "json" | "csv";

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
  const [copied, setCopied] = useState(false);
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

  const handleCopy = async () => {
    await Clipboard.setStringAsync(exportedText);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopied(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      setCopied(false);
    }, 1600);
  };

  const handleShare = async () => {
    try {
      await Share.share({
        title: `${effectiveTitle || "Trackr Page"}.${format === "markdown" ? "md" : format}`,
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
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Pressable
            onPress={() => void handleCopy()}
            style={[
              styles.exportActionBtn,
              {
                backgroundColor: copied ? theme.okBg : theme.bgCard,
                borderColor: copied ? theme.ok : theme.borderStrong,
              },
            ]}
          >
            {copied ? (
              <IconCheck size={15} color={theme.ok} />
            ) : (
              <IconCopy size={15} color={theme.text} />
            )}
            <Text style={{ fontSize: 13.5, fontWeight: "600", color: copied ? theme.ok : theme.text }}>
              {copied ? "Copied" : "Copy"}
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
            <Text style={{ fontSize: 13.5, fontWeight: "700", color: theme.accentText }}>
              Share
            </Text>
          </Pressable>
        </View>
      </View>
    </BottomSheet>
  );
}

// ============================================================================
// 6. KnowledgeGraphModal & Reusable LocalGraphCanvas
// ============================================================================

export type GraphHopDepth = 1 | 2 | 3;

export interface GraphNodeItem {
  id: number;
  title: string;
  isPhantom?: boolean;
  isCollection?: boolean;
  node?: TrackrNode;
}

export interface GraphNodePos {
  item: GraphNodeItem;
  x: number;
  y: number;
  degree: number;
  r: number;
}

export interface GraphEdge {
  from: number;
  to: number;
  kind: "link" | "parent" | "unresolved";
}

const IMAGE_TARGET_RE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)(?:[?#].*)?$/i;
const MAX_MOBILE_GRAPH_LABELS = 42;

interface MobileNodeLinkCacheEntry {
  body: string;
  targets: string[];
}
interface MobileNodeAliasCacheEntry {
  props: TrackrNode["props"];
  aliases: string[];
}
interface MobileBaseGraphCache {
  activeItems: GraphNodeItem[];
  activeItemById: Map<number, GraphNodeItem>;
  baseEdges: GraphEdge[];
  allItemsWithUnresolved: GraphNodeItem[];
  allItemByIdWithUnresolved: Map<number, GraphNodeItem>;
  allEdgesWithUnresolved: GraphEdge[];
}

const mobileNodeLinkCache = new WeakMap<TrackrNode, MobileNodeLinkCacheEntry>();
const mobileNodeAliasCache = new WeakMap<TrackrNode, MobileNodeAliasCacheEntry>();
const mobileBaseGraphCache = new WeakMap<
  readonly TrackrNode[],
  { resolved?: MobileBaseGraphCache; unresolved?: MobileBaseGraphCache }
>();
const mobileEdgeAdjCache = new WeakMap<readonly GraphEdge[], Map<number, number[]>>();

function getCachedMobileWikilinkTargets(node: TrackrNode): string[] {
  const body = node.body_md || "";
  if (!body || !body.includes("[[")) return [];
  const hit = mobileNodeLinkCache.get(node);
  if (hit && hit.body === body) return hit.targets;
  const raw = extractWikilinkTargets(body);
  const targets: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const clean = raw[i].target.split("^")[0].trim();
    if (!clean || clean.startsWith("#") || IMAGE_TARGET_RE.test(clean)) continue;
    targets.push(clean);
  }
  mobileNodeLinkCache.set(node, { body, targets });
  return targets;
}

function getCachedMobileAliases(node: TrackrNode): string[] {
  const props = node.props;
  const hit = mobileNodeAliasCache.get(node);
  if (hit && hit.props === props) return hit.aliases;
  const aliases = parseNodeAliases(node);
  mobileNodeAliasCache.set(node, { props, aliases });
  return aliases;
}

function getMobileEdgeAdjacency(edges: readonly GraphEdge[]): Map<number, number[]> {
  let adj = mobileEdgeAdjCache.get(edges);
  if (adj) return adj;
  adj = new Map<number, number[]>();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    let fList = adj.get(e.from);
    if (!fList) {
      fList = [];
      adj.set(e.from, fList);
    }
    let tList = adj.get(e.to);
    if (!tList) {
      tList = [];
      adj.set(e.to, tList);
    }
    fList.push(e.to);
    tList.push(e.from);
  }
  mobileEdgeAdjCache.set(edges, adj);
  return adj;
}

/** Collects all node IDs within `depth` (1–3) undirected hops of `startId` via O(V+E) adjacency BFS. */
export function collectNHopNeighborhood(
  startId: number,
  edges: GraphEdge[],
  depth: GraphHopDepth,
): Set<number> {
  const visited = new Set<number>([startId]);
  const adj = getMobileEdgeAdjacency(edges);
  let frontier: number[] = [startId];
  const hops = Math.max(1, Math.min(3, depth));

  for (let step = 0; step < hops; step += 1) {
    const next: number[] = [];
    for (let i = 0; i < frontier.length; i += 1) {
      const nbrs = adj.get(frontier[i]);
      if (!nbrs) continue;
      for (let j = 0; j < nbrs.length; j += 1) {
        const nb = nbrs[j];
        if (!visited.has(nb)) {
          visited.add(nb);
          next.push(nb);
        }
      }
    }
    if (next.length === 0) break;
    frontier = next;
  }
  return visited;
}

function getOrBuildBaseGraph(
  allNodes: TrackrNode[],
  includeUnresolved: boolean,
): { items: GraphNodeItem[]; itemById: Map<number, GraphNodeItem>; edges: GraphEdge[] } {
  let slot = mobileBaseGraphCache.get(allNodes);
  const existing = includeUnresolved ? slot?.unresolved : slot?.resolved;
  if (existing) {
    return includeUnresolved
      ? {
          items: existing.allItemsWithUnresolved,
          itemById: existing.allItemByIdWithUnresolved,
          edges: existing.allEdgesWithUnresolved,
        }
      : {
          items: existing.activeItems,
          itemById: existing.activeItemById,
          edges: existing.baseEdges,
        };
  }

  const activeNodes = allNodes.filter(
    (n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n),
  );
  const byId = new Map<number, TrackrNode>();
  const byKey = new Map<string, TrackrNode>();
  for (let i = 0; i < activeNodes.length; i += 1) {
    const n = activeNodes[i];
    byId.set(n.id, n);
    const tl = (n.title || "").trim().toLowerCase();
    if (tl && !byKey.has(tl)) byKey.set(tl, n);
    const aliases = getCachedMobileAliases(n);
    for (let a = 0; a < aliases.length; a += 1) {
      const ak = aliases[a].trim().toLowerCase();
      if (ak && !byKey.has(ak)) byKey.set(ak, n);
    }
  }

  const items: GraphNodeItem[] = activeNodes.map((n) => ({
    id: n.id,
    title: n.title || "Untitled",
    isCollection: isCollectionPage(n),
    node: n,
  }));
  const itemById = new Map<number, GraphNodeItem>(items.map((it) => [it.id, it]));

  const phantomByKey = new Map<string, GraphNodeItem>();
  let nextPhantomId = -1;

  const edgeSet = new Set<string>();
  const allEdges: GraphEdge[] = [];
  const pushEdge = (from: number, to: number, kind: GraphEdge["kind"]) => {
    if (from === to || !itemById.has(from) || !itemById.has(to)) return;
    const a = from < to ? from : to;
    const b = from < to ? to : from;
    const key = `${a}-${b}-${kind}`;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    allEdges.push({ from, to, kind });
  };

  for (let i = 0; i < activeNodes.length; i += 1) {
    const n = activeNodes[i];
    if (n.parent_id && byId.has(n.parent_id)) {
      pushEdge(n.parent_id, n.id, "parent");
    }
    const targets = getCachedMobileWikilinkTargets(n);
    for (let t = 0; t < targets.length; t += 1) {
      const rawTarget = targets[t];
      const lower = rawTarget.toLowerCase();
      const target =
        byKey.get(lower) ?? (/^\d+$/.test(rawTarget) ? byId.get(Number(rawTarget)) : undefined);
      if (target) {
        pushEdge(n.id, target.id, "link");
      } else if (includeUnresolved) {
        let phantom = phantomByKey.get(lower);
        if (!phantom) {
          phantom = { id: nextPhantomId, title: rawTarget, isPhantom: true };
          nextPhantomId -= 1;
          phantomByKey.set(lower, phantom);
          items.push(phantom);
          itemById.set(phantom.id, phantom);
        }
        pushEdge(n.id, phantom.id, "unresolved");
      }
    }
  }

  const built: MobileBaseGraphCache = {
    activeItems: items,
    activeItemById: itemById,
    baseEdges: allEdges,
    allItemsWithUnresolved: items,
    allItemByIdWithUnresolved: itemById,
    allEdgesWithUnresolved: allEdges,
  };
  if (!slot) {
    slot = {};
    mobileBaseGraphCache.set(allNodes, slot);
  }
  if (includeUnresolved) slot.unresolved = built;
  else slot.resolved = built;
  return { items, itemById, edges: allEdges };
}

/** Builds graph nodes and edges with alias resolution, optional phantom unresolved nodes, orphan filtering, and 1–3 hop scoping. */
export function buildGraphData(
  allNodes: TrackrNode[],
  opts: {
    localNodeId?: number | null;
    hopDepth?: GraphHopDepth;
    showOrphans?: boolean;
    showUnresolved?: boolean;
    maxNodes?: number;
  } = {},
): { nodes: GraphNodeItem[]; edges: GraphEdge[] } {
  if (allNodes.length === 0) return { nodes: [], edges: [] };
  const { items, itemById, edges: allEdges } = getOrBuildBaseGraph(
    allNodes,
    Boolean(opts.showUnresolved),
  );
  if (items.length === 0) return { nodes: [], edges: [] };

  let pool = items;
  const focusId = opts.localNodeId ?? null;
  if (focusId !== null && itemById.has(focusId)) {
    const allowed = collectNHopNeighborhood(focusId, allEdges, opts.hopDepth ?? 1);
    pool = items.filter((it) => allowed.has(it.id));
  }

  if (opts.showOrphans === false) {
    const connected = new Set<number>();
    const poolIds = new Set(pool.map((it) => it.id));
    for (let i = 0; i < allEdges.length; i += 1) {
      const e = allEdges[i];
      if (poolIds.has(e.from) && poolIds.has(e.to)) {
        connected.add(e.from);
        connected.add(e.to);
      }
    }
    pool = pool.filter((it) => connected.has(it.id) || it.id === focusId);
  }

  const maxNodes = opts.maxNodes ?? 120;
  if (pool.length > maxNodes) {
    const deg = new Map<number, number>();
    for (let i = 0; i < allEdges.length; i += 1) {
      const e = allEdges[i];
      deg.set(e.from, (deg.get(e.from) ?? 0) + 1);
      deg.set(e.to, (deg.get(e.to) ?? 0) + 1);
    }
    pool = [...pool]
      .sort((a, b) => {
        const aBoost = a.id === focusId ? 10000 : a.isPhantom ? -50 : 0;
        const bBoost = b.id === focusId ? 10000 : b.isPhantom ? -50 : 0;
        return bBoost + (deg.get(b.id) ?? 0) - (aBoost + (deg.get(a.id) ?? 0));
      })
      .slice(0, maxNodes);
  }

  const finalIds = new Set(pool.map((it) => it.id));
  const edges = allEdges.filter((e) => finalIds.has(e.from) && finalIds.has(e.to));
  return { nodes: pool, edges };
}

/** Batches graph edges into compact SVG path strings so react-native-svg mounts <= 5 Paths instead of hundreds of Lines. */
export interface BatchedGraphEdgePaths {
  link: string;
  parent: string;
  unresolved: string;
  dimmed: string;
  highlighted: string;
}

export function buildGraphEdgePaths(
  edges: readonly GraphEdge[],
  layoutMap: ReadonlyMap<number, GraphNodePos>,
  selectedId: number | null,
  hasSearch: boolean,
  matchedIds?: ReadonlySet<number>,
): BatchedGraphEdgePaths {
  const linkParts: string[] = [];
  const parentParts: string[] = [];
  const unresolvedParts: string[] = [];
  const dimmedParts: string[] = [];
  const highlightedParts: string[] = [];

  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    const a = layoutMap.get(edge.from);
    const b = layoutMap.get(edge.to);
    if (!a || !b) continue;
    const seg = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    const touchesSelected =
      selectedId !== null && (edge.from === selectedId || edge.to === selectedId);
    if (touchesSelected) {
      highlightedParts.push(seg);
      continue;
    }
    const dimmed =
      (hasSearch && matchedIds && !matchedIds.has(edge.from) && !matchedIds.has(edge.to)) ||
      selectedId !== null;
    if (dimmed) {
      dimmedParts.push(seg);
      continue;
    }
    if (edge.kind === "link") linkParts.push(seg);
    else if (edge.kind === "unresolved") unresolvedParts.push(seg);
    else parentParts.push(seg);
  }

  return {
    link: linkParts.join(""),
    parent: parentParts.join(""),
    unresolved: unresolvedParts.join(""),
    dimmed: dimmedParts.join(""),
    highlighted: highlightedParts.join(""),
  };
}

export function buildGraphLayout(
  items: GraphNodeItem[],
  edges: GraphEdge[],
  currentNodeId?: number | null,
): Map<number, GraphNodePos> {
  const n = items.length;
  const posMap = new Map<number, GraphNodePos>();
  if (n === 0) return posMap;

  const idxById = new Map<number, number>();
  const degree = new Int32Array(n);
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const vx = new Float32Array(n);
  const vy = new Float32Array(n);

  // Deterministic initial placement in a golden-angle spiral
  for (let idx = 0; idx < n; idx += 1) {
    const it = items[idx];
    idxById.set(it.id, idx);
    if (it.id === currentNodeId) {
      px[idx] = 0;
      py[idx] = 0;
    } else {
      const angle = idx * 2.3999632;
      const radius = 36 + Math.sqrt(idx + 1) * 44;
      px[idx] = Math.cos(angle) * radius;
      py[idx] = Math.sin(angle) * radius;
    }
  }

  // Pre-index edges into flat typed arrays once
  const eFrom = new Int32Array(edges.length);
  const eTo = new Int32Array(edges.length);
  const eWeight = new Float32Array(edges.length);
  let eCount = 0;
  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i];
    const ai = idxById.get(e.from);
    const bi = idxById.get(e.to);
    if (ai === undefined || bi === undefined) continue;
    eFrom[eCount] = ai;
    eTo[eCount] = bi;
    eWeight[eCount] = e.kind === "link" ? 1.0 : e.kind === "unresolved" ? 0.65 : 0.72;
    eCount += 1;
    degree[ai] += 1;
    degree[bi] += 1;
  }

  // Fast typed-array Fruchterman-Reingold with early convergence exit
  const iters = n <= 50 ? 45 : 28;
  const k = Math.max(64, Math.min(130, 580 / Math.sqrt(Math.max(4, n))));
  const k2 = k * k;
  const invK = 1 / k;
  const cutoff2 = n > 64 ? k2 * 9 : 0;

  for (let step = 0; step < iters; step += 1) {
    const temp = (1 - step / iters) * 28;
    vx.fill(0);
    vy.fill(0);

    // Repulsion
    for (let i = 0; i < n; i += 1) {
      const ax = px[i];
      const ay = py[i];
      for (let j = i + 1; j < n; j += 1) {
        const dx = ax - px[j];
        const dy = ay - py[j];
        const dist2 = dx * dx + dy * dy + 0.01;
        if (cutoff2 > 0 && dist2 > cutoff2) continue;
        const scale = k2 / dist2;
        const fx = dx * scale;
        const fy = dy * scale;
        vx[i] += fx;
        vy[i] += fy;
        vx[j] -= fx;
        vy[j] -= fy;
      }
    }

    // Attraction along edges
    for (let i = 0; i < eCount; i += 1) {
      const ai = eFrom[i];
      const bi = eTo[i];
      const dx = px[ai] - px[bi];
      const dy = py[ai] - py[bi];
      const dist = Math.sqrt(dx * dx + dy * dy) + 0.01;
      const scale = dist * invK * eWeight[i];
      const fx = dx * scale;
      const fy = dy * scale;
      vx[ai] -= fx;
      vy[ai] -= fy;
      vx[bi] += fx;
      vy[bi] += fy;
    }

    // Gravity toward origin + early exit check
    let maxDisp = 0;
    for (let i = 0; i < n; i += 1) {
      const vxi = vx[i] - px[i] * 0.06;
      const vyi = vy[i] - py[i] * 0.06;
      const mag = Math.sqrt(vxi * vxi + vyi * vyi) + 0.001;
      const disp = mag < temp ? mag : temp;
      if (disp > maxDisp) maxDisp = disp;
      const stepScale = disp / mag;
      px[i] += vxi * stepScale;
      py[i] += vyi * stepScale;
    }
    if (maxDisp < 0.35) break;
  }

  for (let i = 0; i < n; i += 1) {
    const it = items[i];
    const deg = degree[i];
    const r = it.isPhantom
      ? 6.5
      : Math.min(20, 7 + Math.sqrt(deg) * 3.1 + (it.id === currentNodeId ? 3 : 0));
    posMap.set(it.id, { item: it, x: px[i], y: py[i], degree: deg, r });
  }
  return posMap;
}

interface GraphSvgSceneProps {
  canvasHalfW: number;
  canvasHalfH: number;
  layoutList: GraphNodePos[];
  edgePaths: BatchedGraphEdgePaths;
  currentNodeId?: number | null;
  selectedId: number | null;
  matchedIds?: Set<number>;
  hasSearch: boolean;
  settledZoom: number;
  theme: ReturnType<typeof useTheme>["theme"];
}

/**
 * Memoized static SVG scene: mounts <= 5 batched <Path> layers instead of hundreds of <Line> views
 * and NEVER re-renders during pan or pinch-zoom gestures (which animate via GPU transform).
 */
const GraphSvgScene = React.memo(function GraphSvgScene({
  canvasHalfW,
  canvasHalfH,
  layoutList,
  edgePaths,
  currentNodeId,
  selectedId,
  matchedIds,
  hasSearch,
  settledZoom,
  theme,
}: GraphSvgSceneProps) {
  const safeZoom = Math.max(0.3, settledZoom);
  const invZ = 1 / safeZoom;
  const labelFontSize = Math.max(7.5, Math.min(12.5, 10.5 / Math.sqrt(safeZoom)));

  // Pick up to MAX_MOBILE_GRAPH_LABELS non-overlapping labels prioritized by selection/search/degree
  const labelIds = useMemo(() => {
    const chosen = new Set<number>();
    const occupied = new Set<number>();
    const showAll = layoutList.length <= 24 || safeZoom >= 1.25;
    const prioritize = [...layoutList].sort((a, b) => {
      const aPri =
        (a.item.id === selectedId ? 10000 : 0) +
        (a.item.id === currentNodeId ? 5000 : 0) +
        (hasSearch && matchedIds?.has(a.item.id) ? 2000 : 0) +
        a.degree;
      const bPri =
        (b.item.id === selectedId ? 10000 : 0) +
        (b.item.id === currentNodeId ? 5000 : 0) +
        (hasSearch && matchedIds?.has(b.item.id) ? 2000 : 0) +
        b.degree;
      return bPri - aPri;
    });
    const cellW = 72 / safeZoom;
    const cellH = 18 / safeZoom;
    for (let i = 0; i < prioritize.length && chosen.size < MAX_MOBILE_GRAPH_LABELS; i += 1) {
      const gp = prioritize[i];
      const isForce =
        gp.item.id === selectedId ||
        gp.item.id === currentNodeId ||
        Boolean(hasSearch && matchedIds?.has(gp.item.id));
      if (!isForce && !showAll && gp.degree < 2) continue;
      if (!isForce && layoutList.length > 24) {
        const gx = Math.floor(gp.x / cellW);
        const gy = Math.floor((gp.y + gp.r) / cellH);
        const key = ((gx & 0xffff) << 16) | (gy & 0xffff);
        if (occupied.has(key)) continue;
        occupied.add(key);
      }
      chosen.add(gp.item.id);
    }
    return chosen;
  }, [layoutList, selectedId, currentNodeId, hasSearch, matchedIds, safeZoom]);

  const width = canvasHalfW * 2;
  const height = canvasHalfH * 2;

  return (
    <Svg
      width={width}
      height={height}
      viewBox={`${-canvasHalfW} ${-canvasHalfH} ${width} ${height}`}
      pointerEvents="none"
    >
      {/* Batched edges (at most 5 Path views instead of hundreds of individual Lines) */}
      {edgePaths.dimmed ? (
        <Path
          d={edgePaths.dimmed}
          fill="none"
          stroke={theme.borderStrong}
          strokeWidth={1.1 * invZ}
          strokeOpacity={0.16}
        />
      ) : null}
      {edgePaths.parent ? (
        <Path
          d={edgePaths.parent}
          fill="none"
          stroke={theme.borderStrong}
          strokeWidth={1.15 * invZ}
          strokeOpacity={0.5}
          strokeDasharray="4,4"
        />
      ) : null}
      {edgePaths.unresolved ? (
        <Path
          d={edgePaths.unresolved}
          fill="none"
          stroke={theme.textDim}
          strokeWidth={1.1 * invZ}
          strokeOpacity={0.5}
          strokeDasharray="2,3"
        />
      ) : null}
      {edgePaths.link ? (
        <Path
          d={edgePaths.link}
          fill="none"
          stroke={theme.ok}
          strokeWidth={1.2 * invZ}
          strokeOpacity={0.55}
        />
      ) : null}
      {edgePaths.highlighted ? (
        <Path
          d={edgePaths.highlighted}
          fill="none"
          stroke={theme.accent}
          strokeWidth={2 * invZ}
          strokeOpacity={0.9}
        />
      ) : null}

      {/* Nodes */}
      {layoutList.map((gp) => {
        const isCurrent = gp.item.id === currentNodeId;
        const isSelected = gp.item.id === selectedId;
        const isMatched = !hasSearch || !matchedIds || matchedIds.has(gp.item.id);
        const isPhantom = Boolean(gp.item.isPhantom);
        const fill = isPhantom
          ? theme.bg
          : isSelected
            ? theme.accent
            : isCurrent
              ? theme.ok
              : gp.item.isCollection
                ? theme.warn
                : theme.textSoft;
        const showLabel = labelIds.has(gp.item.id);

        return (
          <G key={gp.item.id} opacity={isMatched ? (isPhantom ? 0.78 : 1) : 0.22}>
            {isSelected || isCurrent ? (
              <Circle
                cx={gp.x}
                cy={gp.y}
                r={gp.r + 4.5 * invZ}
                fill="none"
                stroke={isSelected ? theme.accent : theme.ok}
                strokeWidth={1.6 * invZ}
                strokeOpacity={0.7}
              />
            ) : null}
            <Circle
              cx={gp.x}
              cy={gp.y}
              r={gp.r}
              fill={fill}
              stroke={isPhantom ? (isSelected ? theme.accent : theme.textMuted) : theme.bg}
              strokeWidth={isPhantom ? 1.4 * invZ : 1.5 * invZ}
              strokeDasharray={isPhantom ? "3,2" : undefined}
            />
            {showLabel ? (
              <SvgText
                x={gp.x}
                y={gp.y + gp.r + 12 * invZ}
                fontSize={labelFontSize}
                fontWeight={isSelected || isCurrent ? "700" : "500"}
                fill={isSelected ? theme.text : isPhantom ? theme.textMuted : theme.textSoft}
                textAnchor="middle"
              >
                {(gp.item.title || "Untitled").slice(0, 22)}
              </SvgText>
            ) : null}
          </G>
        );
      })}
    </Svg>
  );
});

interface InteractiveGraphStageProps {
  visibleNodes: GraphNodeItem[];
  visibleEdges: GraphEdge[];
  layoutMap: Map<number, GraphNodePos>;
  currentNodeId?: number | null;
  selectedId: number | null;
  matchedIds?: Set<number>;
  hasSearch?: boolean;
  zoom: number;
  pan: { x: number; y: number };
  onZoomChange: (next: number) => void;
  onPanChange: (next: { x: number; y: number }) => void;
  onSelectId: (id: number | null) => void;
  onResetView: () => void;
  height?: number;
}

function InteractiveGraphStage({
  visibleEdges,
  layoutMap,
  currentNodeId,
  selectedId,
  matchedIds,
  hasSearch = false,
  zoom,
  pan,
  onZoomChange,
  onPanChange,
  onSelectId,
  onResetView,
  height,
}: InteractiveGraphStageProps) {
  const { theme } = useTheme();
  const [stageSize, setStageSize] = useState({ width: 320, height: height ?? 420 });

  // Live Animated.Values drive GPU transform during pan/pinch with ZERO React re-renders
  const panXAnim = useRef(new Animated.Value(pan.x)).current;
  const panYAnim = useRef(new Animated.Value(pan.y)).current;
  const zoomAnim = useRef(new Animated.Value(zoom)).current;

  const livePanRef = useRef(pan);
  const liveZoomRef = useRef(zoom);
  const gestureActiveRef = useRef(false);

  // Sync external state changes (HUD +/-/reset or note switch) into Animated.Values
  useEffect(() => {
    if (gestureActiveRef.current) return;
    livePanRef.current = pan;
    panXAnim.setValue(pan.x);
    panYAnim.setValue(pan.y);
  }, [pan.x, pan.y, panXAnim, panYAnim]);

  useEffect(() => {
    if (gestureActiveRef.current) return;
    liveZoomRef.current = zoom;
    zoomAnim.setValue(zoom);
  }, [zoom, zoomAnim]);

  const stageRef = useRef(stageSize);
  stageRef.current = stageSize;
  const layoutRef = useRef(layoutMap);
  layoutRef.current = layoutMap;
  const onZoomRef = useRef(onZoomChange);
  onZoomRef.current = onZoomChange;
  const onPanRef = useRef(onPanChange);
  onPanRef.current = onPanChange;
  const onSelectRef = useRef(onSelectId);
  onSelectRef.current = onSelectId;

  const panStartRef = useRef({ x: 0, y: 0 });
  const panGestureOriginRef = useRef({ dx: 0, dy: 0 });
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef(1);
  const pinchStartPanRef = useRef({ x: 0, y: 0 });
  const pinchStartMidRef = useRef({ x: 0, y: 0 });
  const movedRef = useRef(false);

  const commitLiveTransform = () => {
    gestureActiveRef.current = false;
    onPanRef.current({ ...livePanRef.current });
    onZoomRef.current(liveZoomRef.current);
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (evt, g) =>
        evt.nativeEvent.touches.length >= 2 || Math.abs(g.dx) > 3 || Math.abs(g.dy) > 3,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        gestureActiveRef.current = true;
        panStartRef.current = { ...livePanRef.current };
        panGestureOriginRef.current = { dx: 0, dy: 0 };
        movedRef.current = false;
        const touches = evt.nativeEvent.touches;
        if (touches.length >= 2) {
          const [t1, t2] = touches;
          pinchStartDistRef.current = Math.max(
            12,
            Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY),
          );
          pinchStartZoomRef.current = liveZoomRef.current;
          pinchStartPanRef.current = { ...livePanRef.current };
          pinchStartMidRef.current = {
            x: (t1.pageX + t2.pageX) / 2,
            y: (t1.pageY + t2.pageY) / 2,
          };
          movedRef.current = true;
        } else {
          pinchStartDistRef.current = null;
        }
      },
      onPanResponderMove: (evt, g) => {
        const touches = evt.nativeEvent.touches;
        if (touches.length >= 2) {
          const [t1, t2] = touches;
          const dist = Math.max(12, Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY));
          const midX = (t1.pageX + t2.pageX) / 2;
          const midY = (t1.pageY + t2.pageY) / 2;

          if (pinchStartDistRef.current === null) {
            pinchStartDistRef.current = dist;
            pinchStartZoomRef.current = liveZoomRef.current;
            pinchStartPanRef.current = { ...livePanRef.current };
            pinchStartMidRef.current = { x: midX, y: midY };
            movedRef.current = true;
            return;
          }

          movedRef.current = true;
          const ratio = dist / pinchStartDistRef.current;
          const nextZoom = Number(
            Math.max(0.3, Math.min(3.4, pinchStartZoomRef.current * ratio)).toFixed(3),
          );
          const nextX = Math.round(pinchStartPanRef.current.x + (midX - pinchStartMidRef.current.x));
          const nextY = Math.round(pinchStartPanRef.current.y + (midY - pinchStartMidRef.current.y));
          liveZoomRef.current = nextZoom;
          livePanRef.current = { x: nextX, y: nextY };
          zoomAnim.setValue(nextZoom);
          panXAnim.setValue(nextX);
          panYAnim.setValue(nextY);
          return;
        }

        // Transitioning smoothly from pinch back to 1 finger without jumping
        if (pinchStartDistRef.current !== null) {
          pinchStartDistRef.current = null;
          panStartRef.current = { ...livePanRef.current };
          panGestureOriginRef.current = { dx: g.dx, dy: g.dy };
          return;
        }

        const relDx = g.dx - panGestureOriginRef.current.dx;
        const relDy = g.dy - panGestureOriginRef.current.dy;
        if (relDx * relDx + relDy * relDy >= 25) {
          movedRef.current = true;
          const nextX = Math.round(panStartRef.current.x + relDx);
          const nextY = Math.round(panStartRef.current.y + relDy);
          livePanRef.current = { x: nextX, y: nextY };
          panXAnim.setValue(nextX);
          panYAnim.setValue(nextY);
        }
      },
      onPanResponderRelease: (evt) => {
        const wasPinchOrDrag = movedRef.current || pinchStartDistRef.current !== null;
        pinchStartDistRef.current = null;
        if (wasPinchOrDrag) {
          commitLiveTransform();
          return;
        }
        gestureActiveRef.current = false;
        const { locationX, locationY } = evt.nativeEvent;
        const s = stageRef.current;
        const z = liveZoomRef.current;
        const p = livePanRef.current;
        const wx = (locationX - s.width / 2 - p.x) / z;
        const wy = (locationY - s.height / 2 - p.y) / z;
        let closestId: number | null = null;
        let closestDist2 = Infinity;
        const pad = 14 / z;
        layoutRef.current.forEach((gp, id) => {
          const dx = gp.x - wx;
          const dy = gp.y - wy;
          const d2 = dx * dx + dy * dy;
          const hitR = gp.r + pad;
          if (d2 <= hitR * hitR && d2 < closestDist2) {
            closestDist2 = d2;
            closestId = id;
          }
        });
        void Haptics.selectionAsync();
        onSelectRef.current(closestId);
      },
      onPanResponderTerminate: () => {
        pinchStartDistRef.current = null;
        if (movedRef.current) commitLiveTransform();
        else gestureActiveRef.current = false;
      },
    }),
  ).current;

  const onGraphLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    if (width > 0 && h > 0) {
      setStageSize((prev) =>
        prev.width === width && prev.height === h ? prev : { width, height: h },
      );
    }
  }, []);

  const layoutList = useMemo(() => Array.from(layoutMap.values()), [layoutMap]);

  const edgePaths = useMemo(
    () => buildGraphEdgePaths(visibleEdges, layoutMap, selectedId, hasSearch, matchedIds),
    [visibleEdges, layoutMap, selectedId, hasSearch, matchedIds],
  );

  // Fit SVG bounds tightly around layout coordinates (capped at 900px half-span for low GPU memory)
  const { canvasHalfW, canvasHalfH } = useMemo(() => {
    let maxAbsX = stageSize.width * 0.6;
    let maxAbsY = stageSize.height * 0.6;
    for (let i = 0; i < layoutList.length; i += 1) {
      const gp = layoutList[i];
      const ax = Math.abs(gp.x) + gp.r + 72;
      const ay = Math.abs(gp.y) + gp.r + 48;
      if (ax > maxAbsX) maxAbsX = ax;
      if (ay > maxAbsY) maxAbsY = ay;
    }
    return {
      canvasHalfW: Math.min(900, Math.ceil(maxAbsX)),
      canvasHalfH: Math.min(900, Math.ceil(maxAbsY)),
    };
  }, [layoutList, stageSize.width, stageSize.height]);

  return (
    <View
      onLayout={onGraphLayout}
      {...panResponder.panHandlers}
      style={[
        { position: "relative", overflow: "hidden" },
        height ? { height } : { flex: 1 },
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: stageSize.width / 2 - canvasHalfW,
          top: stageSize.height / 2 - canvasHalfH,
          width: canvasHalfW * 2,
          height: canvasHalfH * 2,
          transform: [
            { translateX: panXAnim },
            { translateY: panYAnim },
            { scale: zoomAnim },
          ],
        }}
      >
        <GraphSvgScene
          canvasHalfW={canvasHalfW}
          canvasHalfH={canvasHalfH}
          layoutList={layoutList}
          edgePaths={edgePaths}
          currentNodeId={currentNodeId}
          selectedId={selectedId}
          matchedIds={matchedIds}
          hasSearch={hasSearch}
          settledZoom={zoom}
          theme={theme}
        />
      </Animated.View>

      {/* Floating Zoom HUD */}
      <View
        style={[
          styles.graphZoomHud,
          { backgroundColor: theme.surface, borderColor: theme.borderStrong },
        ]}
      >
        <Pressable
          onPress={() => onZoomChange(Number(Math.max(0.3, zoom - 0.25).toFixed(2)))}
          style={styles.graphZoomBtn}
        >
          <Text style={{ fontSize: 16, fontWeight: "700", color: theme.text }}>-</Text>
        </Pressable>
        <Pressable onPress={onResetView} style={styles.graphZoomReset}>
          <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textSoft }}>
            {Math.round(zoom * 100)}%
          </Text>
        </Pressable>
        <Pressable
          onPress={() => onZoomChange(Number(Math.min(3.4, zoom + 0.25).toFixed(2)))}
          style={styles.graphZoomBtn}
        >
          <Text style={{ fontSize: 16, fontWeight: "700", color: theme.text }}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

export interface LocalGraphCanvasProps {
  allNodes: TrackrNode[];
  currentNodeId: number | null;
  onOpenNode?: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string) => void;
  initialDepth?: GraphHopDepth;
  height?: number;
  compact?: boolean;
  showUnresolvedDefault?: boolean;
}

/** Reusable interactive local graph view (embeddable inside RightInspectorDrawer or custom panels). */
export function LocalGraphCanvas({
  allNodes,
  currentNodeId,
  onOpenNode,
  onOpenWikilink,
  initialDepth = 1,
  height = 300,
  compact = false,
  showUnresolvedDefault = false,
}: LocalGraphCanvasProps) {
  const { theme } = useTheme();
  const [hopDepth, setHopDepth] = useState<GraphHopDepth>(initialDepth);
  const [showUnresolved, setShowUnresolved] = useState(showUnresolvedDefault);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedId, setSelectedId] = useState<number | null>(currentNodeId);

  useEffect(() => {
    setSelectedId(currentNodeId);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [currentNodeId]);

  const { nodes: visibleNodes, edges: visibleEdges } = useMemo(
    () =>
      currentNodeId
        ? buildGraphData(allNodes, {
            localNodeId: currentNodeId,
            hopDepth,
            showOrphans: true,
            showUnresolved,
            maxNodes: compact ? 64 : 100,
          })
        : { nodes: [], edges: [] },
    [allNodes, currentNodeId, hopDepth, showUnresolved, compact],
  );

  const layoutMap = useMemo(
    () => buildGraphLayout(visibleNodes, visibleEdges, currentNodeId),
    [visibleNodes, visibleEdges, currentNodeId],
  );

  const selectedPos = selectedId !== null ? layoutMap.get(selectedId) ?? null : null;

  if (!currentNodeId) {
    return (
      <View
        style={[
          styles.localGraphEmpty,
          { borderColor: theme.border, backgroundColor: theme.bgElevated },
        ]}
      >
        <IconGraph size={20} color={theme.textDim} />
        <Text style={{ fontSize: 12.5, color: theme.textMuted, textAlign: "center" }}>
          Open a note to inspect its local graph.
        </Text>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.localGraphWrap,
        { borderColor: theme.border, backgroundColor: theme.bgCard },
      ]}
    >
      {/* Depth & Unresolved Controls */}
      <View style={[styles.localGraphBar, { borderBottomColor: theme.border }]}>
        <View style={{ flexDirection: "row", gap: 4 }}>
          {([1, 2, 3] as GraphHopDepth[]).map((d) => {
            const active = hopDepth === d;
            return (
              <Pressable
                key={d}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setHopDepth(d);
                  setPan({ x: 0, y: 0 });
                  setZoom(1);
                }}
                style={[
                  styles.hopPill,
                  {
                    backgroundColor: active ? theme.accentBg : theme.pillBg,
                    borderColor: active ? theme.accentBorder : theme.border,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "600",
                    color: active ? theme.accent : theme.textSoft,
                  }}
                >
                  {d} {d === 1 ? "hop" : "hops"}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setShowUnresolved((v) => !v);
          }}
          style={[
            styles.hopPill,
            {
              backgroundColor: showUnresolved ? theme.accentBg : theme.pillBg,
              borderColor: showUnresolved ? theme.accentBorder : theme.border,
            },
          ]}
        >
          <Text
            style={{
              fontSize: 11,
              fontWeight: "600",
              color: showUnresolved ? theme.accent : theme.textMuted,
            }}
          >
            Unresolved
          </Text>
        </Pressable>
      </View>

      <InteractiveGraphStage
        visibleNodes={visibleNodes}
        visibleEdges={visibleEdges}
        layoutMap={layoutMap}
        currentNodeId={currentNodeId}
        selectedId={selectedId}
        zoom={zoom}
        pan={pan}
        onZoomChange={setZoom}
        onPanChange={setPan}
        onSelectId={(nextId) => {
          if (nextId !== null && nextId === selectedId && nextId !== currentNodeId) {
            const target = layoutMap.get(nextId)?.item;
            if (target?.node) onOpenNode?.(target.node);
            else if (target?.isPhantom) onOpenWikilink?.(target.title);
            return;
          }
          setSelectedId(nextId);
        }}
        onResetView={() => {
          setZoom(1);
          setPan({ x: 0, y: 0 });
        }}
        height={height}
      />

      {/* Footer Info / Open Action */}
      <View style={[styles.localGraphFooter, { borderTopColor: theme.border }]}>
        {selectedPos ? (
          <>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 12.5, fontWeight: "700", color: theme.text }} numberOfLines={1}>
                {selectedPos.item.isPhantom ? `◌ ${selectedPos.item.title}` : selectedPos.item.title}
              </Text>
              <Text style={{ fontSize: 11, color: theme.textMuted }}>
                {selectedPos.degree} {selectedPos.degree === 1 ? "link" : "links"}
                {selectedPos.item.isPhantom ? " · Unresolved" : ""}
              </Text>
            </View>
            {selectedPos.item.id !== currentNodeId ? (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  if (selectedPos.item.node) onOpenNode?.(selectedPos.item.node);
                  else if (selectedPos.item.isPhantom) onOpenWikilink?.(selectedPos.item.title);
                }}
                style={[styles.hopPill, { backgroundColor: theme.accent, borderColor: theme.accent }]}
              >
                <Text style={{ fontSize: 11.5, fontWeight: "700", color: theme.accentText }}>
                  {selectedPos.item.isPhantom ? "Create" : "Open"}
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : (
          <Text style={{ fontSize: 11, color: theme.textMuted }}>
            {visibleNodes.length} nodes · {visibleEdges.length} edges · Pinch to zoom
          </Text>
        )}
      </View>
    </View>
  );
}

export interface KnowledgeGraphModalProps {
  visible: boolean;
  onClose: () => void;
  allNodes: TrackrNode[];
  currentNodeId?: number | null;
  onOpenNode: (node: TrackrNode) => void;
  onOpenWikilink?: (target: string) => void;
}

export function KnowledgeGraphModal({
  visible,
  onClose,
  allNodes,
  currentNodeId,
  onOpenNode,
  onOpenWikilink,
}: KnowledgeGraphModalProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const [localOnly, setLocalOnly] = useState(false);
  const [hopDepth, setHopDepth] = useState<GraphHopDepth>(1);
  const [showOrphans, setShowOrphans] = useState(true);
  const [showUnresolved, setShowUnresolved] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedId, setSelectedId] = useState<number | null>(currentNodeId ?? null);

  useEffect(() => {
    if (visible) {
      setSelectedId(currentNodeId ?? null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  }, [visible, currentNodeId]);

  const { nodes: visibleNodes, edges: visibleEdges } = useMemo(
    () =>
      visible
        ? buildGraphData(allNodes, {
            localNodeId: localOnly && currentNodeId ? currentNodeId : null,
            hopDepth,
            showOrphans,
            showUnresolved,
            maxNodes: 120,
          })
        : { nodes: [], edges: [] },
    [visible, allNodes, localOnly, currentNodeId, hopDepth, showOrphans, showUnresolved],
  );

  const matchedIds = useMemo(() => {
    const matched = new Set<number>();
    const q = search.trim().toLowerCase();
    if (!visible || !q) return matched;
    for (const it of visibleNodes) {
      if ((it.title || "").toLowerCase().includes(q)) matched.add(it.id);
    }
    return matched;
  }, [visible, visibleNodes, search]);

  const layoutMap = useMemo(
    () => (visible ? buildGraphLayout(visibleNodes, visibleEdges, currentNodeId) : new Map()),
    [visible, visibleNodes, visibleEdges, currentNodeId],
  );

  const selectedPos = selectedId !== null ? layoutMap.get(selectedId) ?? null : null;

  const selectedNeighbors = useMemo(() => {
    if (selectedId === null) return [];
    const seen = new Set<number>();
    const list: GraphNodeItem[] = [];
    for (const e of visibleEdges) {
      const otherId = e.from === selectedId ? e.to : e.to === selectedId ? e.from : null;
      if (otherId !== null && !seen.has(otherId)) {
        seen.add(otherId);
        const it = layoutMap.get(otherId)?.item;
        if (it) list.push(it);
      }
    }
    return list;
  }, [layoutMap, selectedId, visibleEdges]);

  const hasSearch = search.trim().length > 0;

  if (!visible) {
    return (
      <Modal
        visible={false}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={onClose}
      />
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.fullModal,
          {
            backgroundColor: theme.bg,
            paddingTop: Math.max(12, insets.top),
            paddingBottom: Math.max(10, insets.bottom),
          },
        ]}
      >
        {/* Top bar */}
        <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            <IconGraph size={18} color={theme.accent} />
            <Text style={[styles.modalTitle, { color: theme.text }]} numberOfLines={1}>
              Knowledge Graph
            </Text>
          </View>
          <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
            {visibleNodes.length} nodes · {visibleEdges.length} edges
          </Text>
          <Pressable onPress={onClose} hitSlop={8} style={styles.iconCloseBtn}>
            <IconX size={19} color={theme.textSoft} />
          </Pressable>
        </View>

        {/* Search + Scope Controls */}
        <View style={[styles.graphControlsCol, { borderBottomColor: theme.border, backgroundColor: theme.surface }]}>
          <View style={styles.graphControlsRow}>
            <View style={[styles.graphSearchBox, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
              <IconSearch size={14} color={theme.textMuted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Filter nodes..."
                placeholderTextColor={theme.textDim}
                style={{ flex: 1, color: theme.text, fontSize: 13.5, paddingVertical: 6 }}
              />
              {search ? (
                <Pressable onPress={() => setSearch("")} hitSlop={6}>
                  <IconX size={13} color={theme.textMuted} />
                </Pressable>
              ) : null}
            </View>
            {currentNodeId ? (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setLocalOnly((v) => !v);
                  setPan({ x: 0, y: 0 });
                  setZoom(1);
                }}
                style={[
                  styles.segChip,
                  {
                    backgroundColor: localOnly ? theme.accentBg : theme.pillBg,
                    borderColor: localOnly ? theme.accentBorder : theme.border,
                  },
                ]}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: localOnly ? theme.accent : theme.textSoft }}>
                  {localOnly ? "Local" : "Whole Vault"}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {/* Depth (1-3 hops) + Display Toggles */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.graphOptionsRow}
          >
            {localOnly && currentNodeId ? (
              ([1, 2, 3] as GraphHopDepth[]).map((d) => {
                const active = hopDepth === d;
                return (
                  <Pressable
                    key={`hop-${d}`}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setHopDepth(d);
                      setPan({ x: 0, y: 0 });
                      setZoom(1);
                    }}
                    style={[
                      styles.hopPill,
                      {
                        backgroundColor: active ? theme.accentBg : theme.pillBg,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: "600",
                        color: active ? theme.accent : theme.textSoft,
                      }}
                    >
                      {d} {d === 1 ? "hop" : "hops"}
                    </Text>
                  </Pressable>
                );
              })
            ) : null}

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setShowOrphans((v) => !v);
              }}
              style={[
                styles.hopPill,
                {
                  backgroundColor: showOrphans ? theme.accentBg : theme.pillBg,
                  borderColor: showOrphans ? theme.accentBorder : theme.border,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "600",
                  color: showOrphans ? theme.accent : theme.textMuted,
                }}
              >
                {showOrphans ? "Orphans: On" : "Orphans: Off"}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setShowUnresolved((v) => !v);
              }}
              style={[
                styles.hopPill,
                {
                  backgroundColor: showUnresolved ? theme.accentBg : theme.pillBg,
                  borderColor: showUnresolved ? theme.accentBorder : theme.border,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "600",
                  color: showUnresolved ? theme.accent : theme.textMuted,
                }}
              >
                {showUnresolved ? "Unresolved: On" : "Unresolved: Off"}
              </Text>
            </Pressable>
          </ScrollView>
        </View>

        {/* Interactive Pinch-to-Zoom SVG Graph Stage */}
        <InteractiveGraphStage
          visibleNodes={visibleNodes}
          visibleEdges={visibleEdges}
          layoutMap={layoutMap}
          currentNodeId={currentNodeId}
          selectedId={selectedId}
          matchedIds={matchedIds}
          hasSearch={hasSearch}
          zoom={zoom}
          pan={pan}
          onZoomChange={setZoom}
          onPanChange={setPan}
          onSelectId={setSelectedId}
          onResetView={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
        />

        {/* Bottom Node Inspector */}
        {selectedPos ? (
          <View
            style={[
              styles.graphInspector,
              { backgroundColor: theme.surface, borderTopColor: theme.borderStrong },
            ]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: theme.text }} numberOfLines={1}>
                  {selectedPos.item.isPhantom
                    ? `◌ ${selectedPos.item.title}`
                    : selectedPos.item.title || "Untitled"}
                </Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }}>
                  {selectedNeighbors.length}{" "}
                  {selectedNeighbors.length === 1 ? "connection" : "connections"} ·{" "}
                  {selectedPos.item.isPhantom
                    ? "unresolved note"
                    : selectedPos.item.node?.view_mode || "text"}
                </Text>
              </View>
              {selectedPos.item.node ? (
                <Pressable
                  onPress={() => {
                    onOpenNode(selectedPos.item.node!);
                    onClose();
                  }}
                  style={[styles.primaryPillBtn, { backgroundColor: theme.accent }]}
                >
                  <Text style={[styles.primaryPillText, { color: theme.accentText }]}>
                    Open Page
                  </Text>
                </Pressable>
              ) : onOpenWikilink ? (
                <Pressable
                  onPress={() => {
                    onOpenWikilink(selectedPos.item.title);
                    onClose();
                  }}
                  style={[styles.primaryPillBtn, { backgroundColor: theme.accent }]}
                >
                  <Text style={[styles.primaryPillText, { color: theme.accentText }]}>
                    Create Page
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {selectedNeighbors.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6, paddingTop: 8 }}
              >
                {selectedNeighbors.slice(0, 16).map((nb) => (
                  <Pressable
                    key={nb.id}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSelectedId(nb.id);
                    }}
                    style={[
                      styles.neighborChip,
                      { backgroundColor: theme.pillBg, borderColor: theme.border },
                    ]}
                  >
                    <IconHash size={11} color={nb.isPhantom ? theme.textMuted : theme.accent} />
                    <Text
                      style={{ fontSize: 12, color: nb.isPhantom ? theme.textMuted : theme.textSoft }}
                      numberOfLines={1}
                    >
                      {nb.title || "Untitled"}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
          </View>
        ) : (
          <View
            style={[
              styles.graphHintBar,
              { backgroundColor: theme.surface, borderTopColor: theme.border },
            ]}
          >
            <Text style={{ fontSize: 12, color: theme.textMuted }}>
              Pinch to zoom · Drag to pan · Tap any node to inspect connections
            </Text>
          </View>
        )}
      </View>
    </Modal>
  );
}

// ============================================================================
// Styles
// ============================================================================

const styles = StyleSheet.create({
  sheetScroll: {
    padding: 16,
    gap: 14,
  },
  primaryPillBtn: {
    paddingHorizontal: 13,
    paddingVertical: 6.5,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryPillText: {
    fontSize: 13,
    fontWeight: "700",
  },
  secondaryBtn: {
    paddingHorizontal: 13,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  coverPreviewCard: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: "hidden",
  },
  coverEmptyPreview: {
    height: 74,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  previewTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  previewIconBadge: {
    minWidth: 28,
    height: 28,
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  previewIconText: {
    fontSize: 13,
    fontWeight: "700",
  },
  previewTitleText: {
    fontSize: 15,
    fontWeight: "700",
    flex: 1,
  },
  sectionBlock: {
    gap: 10,
  },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionLabel: {
    fontSize: 11.5,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  input: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  symbolGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
  },
  symbolCell: {
    width: 40,
    height: 38,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  symbolCellText: {
    fontSize: 16,
    fontWeight: "600",
  },
  monogramRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
  },
  monogramChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  gradientGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  gradientCard: {
    width: "47.8%",
    borderRadius: 10,
    padding: 5,
    gap: 5,
  },
  gradientCardFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  uploadBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 11,
  },
  uploadBtnText: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  fullModal: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  iconCloseBtn: {
    padding: 4,
  },
  centerEmpty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    gap: 10,
  },
  emptyHead: {
    fontSize: 16,
    fontWeight: "700",
  },
  emptyDesc: {
    fontSize: 13.5,
    textAlign: "center",
    lineHeight: 20,
  },
  snapRail: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  snapCard: {
    width: 152,
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 3,
  },
  diffBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  segChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  titleDiffBanner: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 8,
  },
  diffLineRow: {
    flexDirection: "row",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  diffPrefix: {
    width: 16,
    fontFamily: "monospace",
    fontSize: 12,
    fontWeight: "700",
  },
  diffText: {
    flex: 1,
    fontFamily: "monospace",
    fontSize: 12,
    lineHeight: 18,
  },
  rawMonoText: {
    fontFamily: "monospace",
    fontSize: 12,
    lineHeight: 18,
  },
  modalFooter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  restoreBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 9,
  },
  statsStrip: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 11,
    borderWidth: 1,
    paddingVertical: 10,
  },
  statCell: {
    flex: 1,
    alignItems: "center",
    gap: 2,
  },
  statVal: {
    fontSize: 15,
    fontWeight: "700",
  },
  statLbl: {
    fontSize: 11,
  },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    height: 24,
  },
  inlineEmpty: {
    alignItems: "center",
    paddingVertical: 28,
    paddingHorizontal: 16,
    gap: 8,
  },
  outlineRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 11,
    paddingRight: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headingBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  outlineText: {
    flex: 1,
    fontSize: 14,
  },
  backlinkCard: {
    borderRadius: 11,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  backlinkHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  backlinkTitle: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: "600",
  },
  kindPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  backlinkSnippet: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  formatRow: {
    flexDirection: "row",
    gap: 8,
  },
  formatTab: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
  },
  exportPreview: {
    maxHeight: 260,
    borderRadius: 10,
    borderWidth: 1,
  },
  exportActionBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
  },
  graphControlsCol: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
  },
  graphControlsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  graphOptionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  hopPill: {
    paddingHorizontal: 9,
    paddingVertical: 4.5,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  localGraphWrap: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  localGraphBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  localGraphFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  localGraphEmpty: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
    alignItems: "center",
    gap: 8,
  },
  graphSearchBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 10,
  },
  graphZoomHud: {
    position: "absolute",
    right: 12,
    bottom: 12,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 4,
    paddingVertical: 3,
  },
  graphZoomBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  graphZoomReset: {
    paddingHorizontal: 8,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  graphInspector: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  neighborChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 160,
  },
  graphHintBar: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
  },
});
