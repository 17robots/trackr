import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { trackrApi } from "./api";
import {
  IconCheck,
  IconCheckSquare,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconExternalLink,
  IconGlobe,
  IconLock,
  IconShare,
  IconSquare,
} from "./Icons";
import { useTheme } from "./theme";
import {
  isTemplateNode,
  isTrashedNode,
  type PageShareConfig,
  type PageSharePatch,
  type PublishMode,
  type PublishTheme,
  type SavedServer,
  type TrackrNode,
} from "./types";

const MONO_FONT = Platform.OS === "ios" ? "Menlo" : "monospace";

const ACCENT_SWATCHES = [
  { hex: "#7c5cff", label: "Violet" },
  { hex: "#3b82f6", label: "Blue" },
  { hex: "#10b981", label: "Emerald" },
  { hex: "#f59e0b", label: "Amber" },
  { hex: "#ec4899", label: "Rose" },
  { hex: "#14b8a6", label: "Teal" },
];

function suggestSlugFromTitle(title?: string): string {
  const clean = (title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean || "my-site";
}

function isNodeDraftLike(n: TrackrNode): boolean {
  const props = n.props || {};
  for (const [k, v] of Object.entries(props)) {
    const kl = k.trim().toLowerCase();
    const vl = String(v ?? "").trim().toLowerCase();
    if ((kl === "publish" || kl === "published" || kl === "public") && (vl === "false" || vl === "0" || vl === "no")) {
      return true;
    }
    if ((kl === "private" || kl === "secret" || kl === "draft") && (vl === "true" || vl === "1" || vl === "yes")) {
      return true;
    }
    if (kl === "status" && ["draft", "private", "secret", "internal", "dm only", "dm-only"].includes(vl)) {
      return true;
    }
  }
  return false;
}

function parseExcludedIds(raw?: string): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(Number).filter((x) => Number.isFinite(x) && x > 0);
  } catch {
    // ignore malformed json
  }
  return [];
}

interface SubtreeEntry {
  node: TrackrNode;
  depth: number;
  isDraft: boolean;
}

export interface MobilePublishPageStudioProps {
  server: SavedServer;
  workspaceId: number;
  page: TrackrNode;
  allNodes?: TrackrNode[];
  canEdit: boolean;
  onNotify?: (msg: string) => void;
}

export function MobilePublishPageStudio({
  server,
  workspaceId,
  page,
  allNodes = [],
  canEdit,
  onNotify,
}: MobilePublishPageStudioProps) {
  const { theme } = useTheme();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [savedBadge, setSavedBadge] = useState("");
  const [copied, setCopied] = useState(false);
  const [cfg, setCfg] = useState<PageShareConfig>({ shared: false });
  const [error, setError] = useState("");

  // Full local draft state so every control works seamlessly before AND after publishing
  const [mode, setMode] = useState<PublishMode>("site");
  const [slug, setSlug] = useState("");
  const [siteTitle, setSiteTitle] = useState(page.title || "");
  const [siteDesc, setSiteDesc] = useState("");
  const [customDomain, setCustomDomain] = useState("");
  const [siteTheme, setSiteTheme] = useState<PublishTheme>("auto");
  const [accentColor, setAccentColor] = useState("#7c5cff");
  const [customCss, setCustomCss] = useState("");
  const [cssExpanded, setCssExpanded] = useState(false);
  const [showNav, setShowNav] = useState(true);
  const [showSearch, setShowSearch] = useState(true);
  const [showToc, setShowToc] = useState(true);
  const [showGraph, setShowGraph] = useState(true);
  const [showBacklinks, setShowBacklinks] = useState(true);
  const [showProperties, setShowProperties] = useState(true);
  const [autoUpdate, setAutoUpdate] = useState(true);
  const [excludeDrafts, setExcludeDrafts] = useState(true);
  const [excludedIds, setExcludedIds] = useState<number[]>([]);
  const [allowIndexing, setAllowIndexing] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [remoteHostUrl, setRemoteHostUrl] = useState("");
  const [remoteSiteSlug, setRemoteSiteSlug] = useState("");
  const [remoteToken, setRemoteToken] = useState("");
  const [section, setSection] = useState<"overview" | "appearance" | "privacy" | "hosting">("overview");

  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flashSaved = useCallback(
    (label = "Saved") => {
      setSavedBadge(label);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setSavedBadge(""), 1800);
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const suggestedSlug = useMemo(() => suggestSlugFromTitle(page.title), [page.title]);

  const subtree = useMemo<SubtreeEntry[]>(() => {
    if (!allNodes.length) return [];
    const byParent = new Map<number, TrackrNode[]>();
    for (const n of allNodes) {
      if (isTrashedNode(n) || isTemplateNode(n)) continue;
      if (typeof n.parent_id === "number") {
        const list = byParent.get(n.parent_id) ?? [];
        list.push(n);
        byParent.set(n.parent_id, list);
      }
    }
    const out: SubtreeEntry[] = [];
    const seen = new Set<number>([page.id]);
    const visit = (parentId: number, depth: number) => {
      const kids = (byParent.get(parentId) ?? []).slice().sort((a, b) => a.title.localeCompare(b.title));
      for (const k of kids) {
        if (seen.has(k.id)) continue;
        seen.add(k.id);
        out.push({ node: k, depth, isDraft: isNodeDraftLike(k) });
        visit(k.id, depth + 1);
      }
    };
    visit(page.id, 0);
    return out;
  }, [allNodes, page.id]);

  const excludedSet = useMemo(() => new Set(excludedIds), [excludedIds]);

  const pageStats = useMemo(() => {
    let published = 1;
    let excluded = 0;
    for (const item of subtree) {
      if (excludedSet.has(item.node.id) || (excludeDrafts && item.isDraft)) {
        excluded += 1;
      } else {
        published += 1;
      }
    }
    return { published, excluded, total: 1 + subtree.length };
  }, [subtree, excludedSet, excludeDrafts]);

  const hydrate = useCallback(
    (next: PageShareConfig) => {
      setCfg(next);
      if (!next.shared) {
        setMode("site");
        setSlug("");
        setSiteTitle(page.title || "");
        setSiteDesc("");
        setCustomDomain("");
        setSiteTheme("auto");
        setAccentColor("#7c5cff");
        setCustomCss("");
        setShowNav(true);
        setShowSearch(true);
        setShowToc(true);
        setShowGraph(true);
        setShowBacklinks(true);
        setShowProperties(true);
        setAutoUpdate(true);
        setExcludeDrafts(true);
        setExcludedIds([]);
        setAllowIndexing(false);
        setRemoteHostUrl("");
        setRemoteSiteSlug("");
        return;
      }
      setMode(next.mode === "single" ? "single" : "site");
      setSlug(next.slug ?? "");
      setSiteTitle(next.site_title || page.title || "");
      setSiteDesc(next.site_description ?? "");
      setCustomDomain(next.custom_domain ?? "");
      setSiteTheme(next.theme === "dark" || next.theme === "light" ? next.theme : "auto");
      setAccentColor(next.accent_color || "#7c5cff");
      setCustomCss(next.custom_css ?? "");
      setShowNav(next.show_nav !== false);
      setShowSearch(next.show_search !== false);
      setShowToc(next.show_toc !== false);
      setShowGraph(next.show_graph !== false);
      setShowBacklinks(next.show_backlinks !== false);
      setShowProperties(next.show_properties !== false);
      setAutoUpdate(next.auto_update !== false);
      setExcludeDrafts(next.exclude_drafts !== false);
      setExcludedIds(parseExcludedIds(next.excluded_node_ids_json));
      setAllowIndexing(Boolean(next.allow_indexing));
      setRemoteHostUrl(next.remote_host_url ?? "");
      setRemoteSiteSlug(next.remote_site_slug ?? "");
    },
    [page.title],
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    trackrApi
      .getPageShare(server, workspaceId, page.id)
      .then((res) => {
        if (alive) hydrate(res);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [server, workspaceId, page.id, hydrate]);

  const liveUrl = cfg.shared ? trackrApi.publicSiteUrl(server, cfg) : "";

  const savePatch = async (patch: PageSharePatch, note?: string) => {
    if (!canEdit) return;
    setSaving(true);
    setError("");
    try {
      const next = await trackrApi.upsertPageShare(server, workspaceId, page.id, patch);
      hydrate(next);
      flashSaved(note || "Saved");
      if (note) onNotify?.(note);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      // Restore server state on failure so optimistic toggles roll back cleanly
      hydrate(cfg);
    } finally {
      setSaving(false);
    }
  };

  const handlePublishNow = async () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    await savePatch(
      {
        mode,
        slug: slug.trim(),
        site_title: siteTitle.trim() || page.title,
        site_description: siteDesc.trim(),
        custom_domain: customDomain.trim(),
        theme: siteTheme,
        accent_color: accentColor,
        custom_css: customCss,
        show_nav: showNav,
        show_search: showSearch,
        show_toc: showToc,
        show_graph: showGraph,
        show_backlinks: showBacklinks,
        show_properties: showProperties,
        auto_update: autoUpdate,
        exclude_drafts: excludeDrafts,
        excluded_node_ids: excludedIds,
        allow_indexing: allowIndexing,
      },
      mode === "site" ? "Site published" : "Public link created",
    );
  };

  const handleCopyUrl = async () => {
    if (!liveUrl) return;
    await Clipboard.setStringAsync(liveUrl);
    void Haptics.selectionAsync();
    setCopied(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopied(false), 1800);
    onNotify?.("Copied public link");
  };

  const handleUnpublish = () => {
    Alert.alert("Unpublish site", "Public access will stop immediately. Your notes remain intact.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Unpublish",
        style: "destructive",
        onPress: async () => {
          setSaving(true);
          try {
            await trackrApi.revokePageShare(server, workspaceId, page.id);
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            hydrate({ shared: false });
            onNotify?.("Site unpublished");
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
          } finally {
            setSaving(false);
          }
        },
      },
    ]);
  };

  const handlePush = async () => {
    setPushing(true);
    setError("");
    try {
      const res = await trackrApi.pushPublishSite(server, workspaceId, page.id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert("Synced", `Updated ${res.pushed} changed pages (${res.total_pages} total) at ${res.remote_url}`);
      const refreshed = await trackrApi.getPageShare(server, workspaceId, page.id);
      hydrate(refreshed);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPushing(false);
    }
  };

  const toggleExcludedNode = (nodeId: number) => {
    if (!canEdit) return;
    void Haptics.selectionAsync();
    const next = excludedSet.has(nodeId)
      ? excludedIds.filter((id) => id !== nodeId)
      : [...excludedIds, nodeId];
    setExcludedIds(next);
    if (cfg.shared) {
      void savePatch({ excluded_node_ids: next });
    }
  };

  const slugDirty = cfg.shared && slug.trim() !== (cfg.slug ?? "");
  const titleDirty = cfg.shared && siteTitle.trim() !== (cfg.site_title || page.title || "");
  const descDirty = cfg.shared && siteDesc.trim() !== (cfg.site_description ?? "");
  const cssDirty = cfg.shared && customCss !== (cfg.custom_css ?? "");
  const domainDirty = cfg.shared && customDomain.trim() !== (cfg.custom_domain ?? "");
  const hostDirty =
    cfg.shared &&
    (remoteHostUrl.trim() !== (cfg.remote_host_url ?? "") ||
      remoteSiteSlug.trim() !== (cfg.remote_site_slug ?? "") ||
      remoteToken.trim().length > 0);

  if (loading) {
    return (
      <View style={{ padding: 28, alignItems: "center" }}>
        <ActivityIndicator color={theme.accent} />
      </View>
    );
  }

  const switchTrack = { false: theme.borderStrong, true: theme.accent };

  return (
    <View style={styles.wrap}>
      {/* Status Banner */}
      <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <View
                style={[
                  styles.dot,
                  { backgroundColor: cfg.shared ? theme.ok : theme.textDim },
                ]}
              />
              <Text style={[styles.title, { color: theme.text }]}>
                {cfg.shared ? (autoUpdate ? "Live · Auto-updating" : "Live") : "Not published"}
              </Text>
              {cfg.has_password ? (
                <View style={[styles.chipPill, { borderColor: theme.border, backgroundColor: theme.pillBg }]}>
                  <IconLock size={10} color={theme.textSoft} />
                  <Text style={[styles.chipTxt, { color: theme.textSoft }]}>Protected</Text>
                </View>
              ) : null}
              {saving ? (
                <Text style={[styles.saveStatus, { color: theme.textMuted }]}>Saving…</Text>
              ) : savedBadge ? (
                <Text style={[styles.saveStatus, { color: theme.ok }]}>✓ {savedBadge}</Text>
              ) : null}
            </View>
            {cfg.shared ? (
              <Text style={[styles.mono, { color: theme.textMuted }]} numberOfLines={1}>
                {liveUrl}
              </Text>
            ) : (
              <Text style={[styles.sub, { color: theme.textMuted }]}>
                Publish this page or its subtree as an auto-updating site with search, TOC &amp; local graph.
              </Text>
            )}
          </View>
        </View>

        <View style={styles.btnRow}>
          {!cfg.shared ? (
            <Pressable
              style={[styles.btnPrimary, { backgroundColor: theme.accent, opacity: !canEdit || saving ? 0.6 : 1 }]}
              disabled={!canEdit || saving}
              onPress={() => void handlePublishNow()}
            >
              <IconGlobe size={14} color={theme.accentText} />
              <Text style={[styles.btnPrimaryText, { color: theme.accentText }]}>
                {saving ? "Publishing…" : mode === "site" ? "Publish site" : "Create public link"}
              </Text>
            </Pressable>
          ) : (
            <>
              <Pressable
                style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.bgInput }]}
                onPress={() => void handleCopyUrl()}
              >
                {copied ? <IconCheck size={13} color={theme.ok} /> : <IconCopy size={13} color={theme.textSoft} />}
                <Text style={[styles.btnText, { color: copied ? theme.ok : theme.text }]}>
                  {copied ? "Copied" : "Copy"}
                </Text>
              </Pressable>
              <Pressable
                style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.bgInput }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  void Share.share({ message: liveUrl, url: liveUrl });
                }}
              >
                <IconShare size={13} color={theme.textSoft} />
                <Text style={[styles.btnText, { color: theme.text }]}>Share</Text>
              </Pressable>
              <Pressable
                style={[styles.btnPrimary, { backgroundColor: theme.accent }]}
                onPress={() => void Linking.openURL(liveUrl)}
              >
                <Text style={[styles.btnPrimaryText, { color: theme.accentText }]}>Open</Text>
                <IconExternalLink size={13} color={theme.accentText} />
              </Pressable>
            </>
          )}
        </View>
      </View>

      {error ? (
        <View style={[styles.errBox, { borderColor: theme.err, backgroundColor: theme.errBg }]}>
          <Text style={[styles.err, { color: theme.err }]}>{error}</Text>
        </View>
      ) : null}

      {/* Equal-Width Segmented Section Bar */}
      <View style={[styles.subTabBar, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
        {(
          [
            ["overview", "Overview"],
            ["appearance", "Style"],
            ["privacy", "Privacy"],
            ["hosting", "Hosting"],
          ] as const
        ).map(([id, label]) => {
          const active = section === id;
          return (
            <Pressable
              key={id}
              onPress={() => {
                if (section === id) return;
                void Haptics.selectionAsync();
                setSection(id);
              }}
              style={[
                styles.subTabBtn,
                active && {
                  backgroundColor: theme.bgCard,
                  borderColor: theme.border,
                  borderWidth: StyleSheet.hairlineWidth,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: active ? "600" : "500",
                  color: active ? theme.text : theme.textMuted,
                }}
                numberOfLines={1}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* TAB 1: OVERVIEW */}
      {section === "overview" && (
        <View style={styles.sectionStack}>
          <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
            <Text style={[styles.label, { color: theme.text }]}>Publishing mode</Text>
            <View style={[styles.segWrap, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
              {(["single", "site"] as const).map((m) => {
                const active = mode === m;
                return (
                  <Pressable
                    key={m}
                    disabled={!canEdit}
                    style={[
                      styles.segBtn,
                      active && {
                        borderColor: theme.accentBorder,
                        backgroundColor: theme.accentBg,
                        borderWidth: 1,
                      },
                    ]}
                    onPress={() => {
                      if (!canEdit || mode === m) return;
                      void Haptics.selectionAsync();
                      setMode(m);
                      if (cfg.shared) void savePatch({ mode: m }, m === "site" ? "Switched to site" : "Single page");
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: active ? theme.accent : theme.textSoft }}>
                      {m === "single" ? "Single page" : "Multi-page site"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: theme.text }]}>Site URL slug</Text>
              <Text style={[styles.sub, { color: theme.textMuted }]}>
                Address: {cfg.custom_domain ? `https://${cfg.custom_domain}` : `/p/${slug.trim() || suggestedSlug}`}
              </Text>
              <View style={styles.inlineInputRow}>
                <Text style={[styles.prefixTxt, { color: theme.textMuted }]}>/p/</Text>
                <TextInput
                  style={[styles.inputFlex, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgInput, fontFamily: MONO_FONT }]}
                  placeholder={suggestedSlug}
                  placeholderTextColor={theme.textDim}
                  value={slug}
                  onChangeText={setSlug}
                  editable={canEdit}
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    if (slugDirty) void savePatch({ slug: slug.trim() }, "Slug saved");
                  }}
                  onEndEditing={() => {
                    if (slugDirty) void savePatch({ slug: slug.trim() }, "Slug saved");
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardAppearance={theme.mode}
                />
                {slugDirty ? (
                  <Pressable
                    style={[styles.saveMiniBtn, { backgroundColor: theme.accent }]}
                    disabled={saving}
                    onPress={() => void savePatch({ slug: slug.trim() }, "Slug saved")}
                  >
                    <Text style={[styles.saveMiniTxt, { color: theme.accentText }]}>Save</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            <View style={[styles.switchRow, { borderTopColor: theme.rowSep }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.label, { color: theme.text }]}>Auto-update on save</Text>
                <Text style={[styles.sub, { color: theme.textMuted }]}>
                  Keep the published site updated automatically as you edit.
                </Text>
              </View>
              <Switch
                value={autoUpdate}
                trackColor={switchTrack}
                thumbColor="#ffffff"
                onValueChange={(v) => {
                  void Haptics.selectionAsync();
                  setAutoUpdate(v);
                  if (cfg.shared) void savePatch({ auto_update: v });
                }}
                disabled={!canEdit}
              />
            </View>

            {mode === "site" && (
              <View style={[styles.switchRow, { borderTopColor: theme.rowSep }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.label, { color: theme.text }]}>Auto-hide drafts &amp; private notes</Text>
                  <Text style={[styles.sub, { color: theme.textMuted }]}>
                    Keeps sub-pages with publish: false or Status: Draft / Private off your public site.
                  </Text>
                </View>
                <Switch
                  value={excludeDrafts}
                  trackColor={switchTrack}
                  thumbColor="#ffffff"
                  onValueChange={(v) => {
                    void Haptics.selectionAsync();
                    setExcludeDrafts(v);
                    if (cfg.shared) void savePatch({ exclude_drafts: v });
                  }}
                  disabled={!canEdit}
                />
              </View>
            )}
          </View>

          {/* Sub-pages checklist */}
          {mode === "site" && (
            <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
              <View style={styles.rowBetween}>
                <Text style={[styles.label, { color: theme.text }]}>Included pages</Text>
                <Text style={[styles.sub, { color: theme.textMuted, marginTop: 0 }]}>
                  {pageStats.published} of {pageStats.total} public
                </Text>
              </View>
              <View style={[styles.pageRow, { borderTopColor: theme.rowSep }]}>
                <IconCheckSquare size={16} color={theme.accent} />
                <Text style={[styles.pageRowTitle, { color: theme.text }]} numberOfLines={1}>
                  {page.title || "Untitled"}
                </Text>
                <View style={[styles.chipPill, { borderColor: theme.border, backgroundColor: theme.pillBg }]}>
                  <Text style={[styles.chipTxt, { color: theme.textMuted }]}>Home</Text>
                </View>
              </View>
              {subtree.length === 0 ? (
                <Text style={[styles.sub, { color: theme.textMuted, paddingTop: 4 }]}>
                  No sub-pages yet. Sub-pages created under this page will appear here automatically.
                </Text>
              ) : (
                subtree.map((entry) => {
                  const isManualEx = excludedSet.has(entry.node.id);
                  const isDraftEx = excludeDrafts && entry.isDraft;
                  const isIncluded = !isManualEx && !isDraftEx;
                  return (
                    <Pressable
                      key={entry.node.id}
                      disabled={!canEdit || isDraftEx}
                      onPress={() => toggleExcludedNode(entry.node.id)}
                      style={[
                        styles.pageRow,
                        {
                          borderTopColor: theme.rowSep,
                          paddingLeft: Math.min(entry.depth, 4) * 14,
                          opacity: isIncluded ? 1 : 0.58,
                        },
                      ]}
                    >
                      {isIncluded ? (
                        <IconCheckSquare size={16} color={theme.accent} />
                      ) : (
                        <IconSquare size={16} color={theme.textDim} />
                      )}
                      <Text style={[styles.pageRowTitle, { color: theme.text }]} numberOfLines={1}>
                        {entry.node.title || "Untitled"}
                      </Text>
                      {isDraftEx ? (
                        <View style={[styles.chipPill, { borderColor: theme.warnBg, backgroundColor: theme.warnBg }]}>
                          <Text style={[styles.chipTxt, { color: theme.warn }]}>Draft</Text>
                        </View>
                      ) : isManualEx ? (
                        <View style={[styles.chipPill, { borderColor: theme.border, backgroundColor: theme.pillBg }]}>
                          <Text style={[styles.chipTxt, { color: theme.textMuted }]}>Hidden</Text>
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })
              )}
            </View>
          )}
        </View>
      )}

      {/* TAB 2: APPEARANCE */}
      {section === "appearance" && (
        <View style={styles.sectionStack}>
          <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
            <Text style={[styles.label, { color: theme.text }]}>Site title</Text>
            <View style={styles.inlineInputRow}>
              <TextInput
                style={[styles.inputFlex, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgInput }]}
                placeholder={page.title || "My Published Site"}
                placeholderTextColor={theme.textDim}
                value={siteTitle}
                onChangeText={setSiteTitle}
                editable={canEdit}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (titleDirty) void savePatch({ site_title: siteTitle.trim() }, "Title saved");
                }}
                onEndEditing={() => {
                  if (titleDirty) void savePatch({ site_title: siteTitle.trim() }, "Title saved");
                }}
                keyboardAppearance={theme.mode}
              />
              {titleDirty ? (
                <Pressable
                  style={[styles.saveMiniBtn, { backgroundColor: theme.accent }]}
                  disabled={saving}
                  onPress={() => void savePatch({ site_title: siteTitle.trim() }, "Title saved")}
                >
                  <Text style={[styles.saveMiniTxt, { color: theme.accentText }]}>Save</Text>
                </Pressable>
              ) : null}
            </View>

            <Text style={[styles.label, { color: theme.text, marginTop: 10 }]}>Description</Text>
            <View style={styles.inlineInputRow}>
              <TextInput
                style={[styles.inputFlex, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgInput }]}
                placeholder="Short summary for link previews…"
                placeholderTextColor={theme.textDim}
                value={siteDesc}
                onChangeText={setSiteDesc}
                editable={canEdit}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (descDirty) void savePatch({ site_description: siteDesc.trim() }, "Description saved");
                }}
                onEndEditing={() => {
                  if (descDirty) void savePatch({ site_description: siteDesc.trim() }, "Description saved");
                }}
                keyboardAppearance={theme.mode}
              />
              {descDirty ? (
                <Pressable
                  style={[styles.saveMiniBtn, { backgroundColor: theme.accent }]}
                  disabled={saving}
                  onPress={() => void savePatch({ site_description: siteDesc.trim() }, "Description saved")}
                >
                  <Text style={[styles.saveMiniTxt, { color: theme.accentText }]}>Save</Text>
                </Pressable>
              ) : null}
            </View>

            <Text style={[styles.label, { color: theme.text, marginTop: 12 }]}>Color theme</Text>
            <View style={[styles.segWrap, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
              {(["auto", "dark", "light"] as const).map((t) => {
                const active = siteTheme === t;
                return (
                  <Pressable
                    key={t}
                    disabled={!canEdit}
                    style={[
                      styles.segBtn,
                      active && {
                        borderColor: theme.accentBorder,
                        backgroundColor: theme.accentBg,
                        borderWidth: 1,
                      },
                    ]}
                    onPress={() => {
                      if (!canEdit || siteTheme === t) return;
                      void Haptics.selectionAsync();
                      setSiteTheme(t);
                      if (cfg.shared) void savePatch({ theme: t });
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: active ? theme.accent : theme.textSoft }}>
                      {t[0].toUpperCase() + t.slice(1)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[styles.label, { color: theme.text, marginTop: 12 }]}>Accent color</Text>
            <View style={styles.swatchRow}>
              {ACCENT_SWATCHES.map(({ hex }) => {
                const selected = accentColor.toLowerCase() === hex.toLowerCase();
                return (
                  <Pressable
                    key={hex}
                    disabled={!canEdit}
                    onPress={() => {
                      if (!canEdit) return;
                      void Haptics.selectionAsync();
                      setAccentColor(hex);
                      if (cfg.shared) void savePatch({ accent_color: hex });
                    }}
                    style={[
                      styles.swatch,
                      {
                        backgroundColor: hex,
                        borderColor: selected ? theme.text : "transparent",
                        borderWidth: selected ? 2 : 0,
                      },
                    ]}
                  >
                    {selected ? <IconCheck size={14} color="#ffffff" strokeWidth={2.5} /> : null}
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
            <Text style={[styles.sectionHeader, { color: theme.textMuted }]}>READER LAYOUT</Text>
            {(
              [
                ["Navigation tree", "show_nav", showNav, setShowNav],
                ["Instant search (⌘K)", "show_search", showSearch, setShowSearch],
                ["Table of contents", "show_toc", showToc, setShowToc],
                ["Interactive local graph", "show_graph", showGraph, setShowGraph],
                ["Backlinks", "show_backlinks", showBacklinks, setShowBacklinks],
                ["Page properties", "show_properties", showProperties, setShowProperties],
              ] as const
            ).map(([label, key, val, setter], idx) => (
              <View
                key={key}
                style={[
                  styles.switchRow,
                  idx === 0
                    ? { borderTopWidth: 0, paddingTop: 4, marginTop: 0 }
                    : { borderTopColor: theme.rowSep },
                ]}
              >
                <Text style={[styles.label, { color: theme.text, flex: 1 }]}>{label}</Text>
                <Switch
                  value={val}
                  trackColor={switchTrack}
                  thumbColor="#ffffff"
                  disabled={!canEdit}
                  onValueChange={(v) => {
                    void Haptics.selectionAsync();
                    setter(v);
                    if (cfg.shared) void savePatch({ [key]: v });
                  }}
                />
              </View>
            ))}

            {/* Collapsible Custom CSS */}
            <View style={[styles.cssWrap, { borderTopColor: theme.rowSep }]}>
              <Pressable
                style={styles.rowBetween}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setCssExpanded((v) => !v);
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {cssExpanded ? (
                    <IconChevronDown size={14} color={theme.textMuted} />
                  ) : (
                    <IconChevronRight size={14} color={theme.textMuted} />
                  )}
                  <Text style={[styles.label, { color: theme.text }]}>Custom CSS</Text>
                </View>
                {customCss.trim() ? (
                  <View style={[styles.chipPill, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}>
                    <Text style={[styles.chipTxt, { color: theme.accent }]}>Active</Text>
                  </View>
                ) : null}
              </Pressable>
              {cssExpanded && (
                <View style={{ marginTop: 8, gap: 8 }}>
                  <TextInput
                    style={[
                      styles.cssInput,
                      {
                        color: theme.text,
                        borderColor: theme.border,
                        backgroundColor: theme.bgInput,
                        fontFamily: MONO_FONT,
                      },
                    ]}
                    multiline
                    numberOfLines={4}
                    textAlignVertical="top"
                    placeholder=".pub-article { max-width: 820px; }"
                    placeholderTextColor={theme.textDim}
                    value={customCss}
                    onChangeText={setCustomCss}
                    editable={canEdit}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardAppearance={theme.mode}
                  />
                  {cssDirty ? (
                    <Pressable
                      style={[styles.btnPrimary, { backgroundColor: theme.accent, alignSelf: "flex-start" }]}
                      disabled={saving}
                      onPress={() => void savePatch({ custom_css: customCss }, "Custom CSS saved")}
                    >
                      <Text style={[styles.btnPrimaryText, { color: theme.accentText }]}>Save CSS</Text>
                    </Pressable>
                  ) : null}
                </View>
              )}
            </View>
          </View>
        </View>
      )}

      {/* TAB 3: PRIVACY */}
      {section === "privacy" && (
        <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
          <Text style={[styles.label, { color: theme.text }]}>Site password</Text>
          <Text style={[styles.sub, { color: theme.textMuted }]}>
            Require a password before readers can view this published site.
          </Text>
          <TextInput
            style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgInput }]}
            secureTextEntry
            placeholder={cfg.has_password ? "Enter new password…" : "Set site password…"}
            placeholderTextColor={theme.textDim}
            value={newPassword}
            onChangeText={setNewPassword}
            editable={canEdit}
            returnKeyType="done"
            keyboardAppearance={theme.mode}
          />
          <View style={styles.btnRow}>
            <Pressable
              style={[
                styles.btn,
                {
                  borderColor: theme.border,
                  backgroundColor: theme.bgInput,
                  opacity: !canEdit || !newPassword.trim() || saving ? 0.5 : 1,
                },
              ]}
              disabled={!canEdit || !newPassword.trim() || saving}
              onPress={async () => {
                await savePatch({ password: newPassword.trim() }, "Password updated");
                setNewPassword("");
              }}
            >
              <Text style={[styles.btnText, { color: theme.text }]}>
                {cfg.has_password ? "Update password" : "Set password"}
              </Text>
            </Pressable>
            {cfg.has_password ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Remove site password"
                style={[styles.btn, { borderColor: theme.err }]}
                disabled={!canEdit || saving}
                onPress={() => {
                  Alert.alert(
                    "Remove Site Password?",
                    "Anyone with the link will be able to read this published site without entering a password.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Remove Password",
                        style: "destructive",
                        onPress: () => {
                          void savePatch({ clear_password: true }, "Password removed");
                        },
                      },
                    ],
                  );
                }}
              >
                <Text style={[styles.btnText, { color: theme.err }]}>Remove</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={[styles.switchRow, { borderTopColor: theme.rowSep }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: theme.text }]}>Search engine indexing (SEO)</Text>
              <Text style={[styles.sub, { color: theme.textMuted }]}>
                Off by default. Turn on for Google indexing &amp; sitemap.xml.
              </Text>
            </View>
            <Switch
              value={allowIndexing}
              trackColor={switchTrack}
              thumbColor="#ffffff"
              disabled={!canEdit}
              onValueChange={(v) => {
                void Haptics.selectionAsync();
                setAllowIndexing(v);
                if (cfg.shared) void savePatch({ allow_indexing: v });
              }}
            />
          </View>

          {cfg.shared ? (
            <View style={[styles.dangerWrap, { borderTopColor: theme.rowSep }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.label, { color: theme.text }]}>Unpublish site</Text>
                <Text style={[styles.sub, { color: theme.textMuted }]}>
                  Immediately revoke public access without deleting notes.
                </Text>
              </View>
              <Pressable
                style={[styles.btn, { borderColor: theme.err }]}
                disabled={!canEdit || saving}
                onPress={handleUnpublish}
              >
                <Text style={[styles.btnText, { color: theme.err }]}>Unpublish</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      )}

      {/* TAB 4: HOSTING */}
      {section === "hosting" && (
        <View style={styles.sectionStack}>
          <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
            <Text style={[styles.label, { color: theme.text }]}>Custom domain</Text>
            <Text style={[styles.sub, { color: theme.textMuted }]}>
              Point a CNAME record to your Publish host (e.g. wiki.yourdomain.com).
            </Text>
            <View style={styles.inlineInputRow}>
              <TextInput
                style={[
                  styles.inputFlex,
                  { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgInput, fontFamily: MONO_FONT },
                ]}
                placeholder="wiki.yourdomain.com"
                placeholderTextColor={theme.textDim}
                value={customDomain}
                onChangeText={setCustomDomain}
                editable={canEdit}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (domainDirty) void savePatch({ custom_domain: customDomain.trim() }, "Domain saved");
                }}
                keyboardAppearance={theme.mode}
              />
              <Pressable
                style={[
                  styles.saveMiniBtn,
                  {
                    backgroundColor: domainDirty ? theme.accent : theme.bgInput,
                    borderWidth: domainDirty ? 0 : 1,
                    borderColor: theme.border,
                    opacity: !canEdit || saving ? 0.5 : 1,
                  },
                ]}
                disabled={!canEdit || saving}
                onPress={() =>
                  void savePatch(
                    { custom_domain: customDomain.trim() },
                    customDomain.trim() ? "Domain saved" : "Domain cleared",
                  )
                }
              >
                <Text style={[styles.saveMiniTxt, { color: domainDirty ? theme.accentText : theme.text }]}>Save</Text>
              </Pressable>
            </View>
          </View>

          <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
            <Text style={[styles.label, { color: theme.text }]}>Remote Publish Host</Text>
            <Text style={[styles.sub, { color: theme.textMuted }]}>
              Optionally push to Trackr Publish Cloud or a self-hosted trackr publish serve host.
            </Text>
            <TextInput
              style={[
                styles.input,
                { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgInput, fontFamily: MONO_FONT },
              ]}
              placeholder="https://publish.trackr.app"
              placeholderTextColor={theme.textDim}
              value={remoteHostUrl}
              onChangeText={setRemoteHostUrl}
              editable={canEdit}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardAppearance={theme.mode}
            />
            <TextInput
              style={[
                styles.input,
                {
                  color: theme.text,
                  borderColor: theme.border,
                  backgroundColor: theme.bgInput,
                  marginTop: 6,
                  fontFamily: MONO_FONT,
                },
              ]}
              placeholder={`Remote slug (${slug.trim() || suggestedSlug})`}
              placeholderTextColor={theme.textDim}
              value={remoteSiteSlug}
              onChangeText={setRemoteSiteSlug}
              editable={canEdit}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardAppearance={theme.mode}
            />
            <TextInput
              style={[
                styles.input,
                { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgInput, marginTop: 6 },
              ]}
              secureTextEntry
              placeholder={cfg.has_remote_token ? "API token saved (enter to replace)…" : "Publish API token (trpub_…)"}
              placeholderTextColor={theme.textDim}
              value={remoteToken}
              onChangeText={setRemoteToken}
              editable={canEdit}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardAppearance={theme.mode}
            />
            <View style={styles.btnRow}>
              <Pressable
                style={[
                  styles.btn,
                  {
                    borderColor: hostDirty ? theme.accentBorder : theme.border,
                    backgroundColor: hostDirty ? theme.accentBg : theme.bgInput,
                    opacity: !canEdit || saving ? 0.5 : 1,
                  },
                ]}
                disabled={!canEdit || saving}
                onPress={async () => {
                  await savePatch(
                    {
                      remote_host_url: remoteHostUrl.trim(),
                      remote_site_slug: remoteSiteSlug.trim(),
                      ...(remoteToken.trim() ? { remote_api_token: remoteToken.trim() } : {}),
                    },
                    "Remote host saved",
                  );
                  setRemoteToken("");
                }}
              >
                <Text style={[styles.btnText, { color: hostDirty ? theme.accent : theme.text }]}>Save host</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.btnPrimary,
                  {
                    backgroundColor: theme.accent,
                    opacity: !canEdit || pushing || !cfg.shared || !cfg.remote_host_url || !cfg.has_remote_token ? 0.5 : 1,
                  },
                ]}
                disabled={!canEdit || pushing || !cfg.shared || !cfg.remote_host_url || !cfg.has_remote_token}
                onPress={() => void handlePush()}
              >
                <Text style={[styles.btnPrimaryText, { color: theme.accentText }]}>
                  {pushing ? "Syncing…" : "Sync now"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

export interface MobilePublishedSitesHubProps {
  server: SavedServer;
  workspaceId: number;
  canManage: boolean;
}

export function MobilePublishedSitesHub({
  server,
  workspaceId,
  canManage,
}: MobilePublishedSitesHubProps) {
  const { theme } = useTheme();
  const [sites, setSites] = useState<PageShareConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    trackrApi
      .listWorkspaceShares(server, workspaceId)
      .then((res) => setSites(res.sites ?? []))
      .catch(() => setSites([]))
      .finally(() => setLoading(false));
  }, [server, workspaceId]);

  useEffect(() => {
    load();
  }, [load]);

  const confirmUnpublish = (s: PageShareConfig) => {
    if (typeof s.node_id !== "number") return;
    Alert.alert(
      `Unpublish "${s.site_title || s.node_title || "Untitled"}"?`,
      "Public access will stop immediately. Your notes remain intact.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unpublish",
          style: "destructive",
          onPress: () => {
            void (async () => {
              await trackrApi.revokePageShare(server, workspaceId, s.node_id!);
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
              load();
            })();
          },
        },
      ],
    );
  };

  if (loading) {
    return (
      <View style={{ padding: 24, alignItems: "center" }}>
        <ActivityIndicator color={theme.accent} />
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      {sites.length === 0 ? (
        <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <IconGlobe size={16} color={theme.accent} />
            <Text style={[styles.title, { color: theme.text }]}>No published sites yet</Text>
          </View>
          <Text style={[styles.sub, { color: theme.textMuted }]}>
            Open any page’s Settings → Publish tab to turn it into an auto-updating public site with search, local graph, custom domains &amp; passwords.
          </Text>
        </View>
      ) : (
        sites.map((s) => {
          const url = trackrApi.publicSiteUrl(server, s);
          const key = s.token || String(s.node_id);
          const isCopied = copiedId === key;
          return (
            <View key={key} style={[styles.card, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <View style={[styles.dot, { backgroundColor: theme.ok }]} />
                <Text style={[styles.title, { color: theme.text }]}>
                  {s.site_title || s.node_title || "Untitled"}
                </Text>
                <View style={[styles.chipPill, { borderColor: theme.border, backgroundColor: theme.pillBg }]}>
                  <Text style={[styles.chipTxt, { color: theme.textSoft }]}>
                    {s.mode === "site" ? "Site" : "Single page"}
                  </Text>
                </View>
                {s.auto_update !== false ? (
                  <View style={[styles.chipPill, { borderColor: theme.okBg, backgroundColor: theme.okBg }]}>
                    <Text style={[styles.chipTxt, { color: theme.ok }]}>Auto-updating</Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.mono, { color: theme.textMuted }]} numberOfLines={1}>
                {url}
              </Text>
              <View style={styles.btnRow}>
                <Pressable
                  style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.bgInput }]}
                  onPress={async () => {
                    await Clipboard.setStringAsync(url);
                    void Haptics.selectionAsync();
                    setCopiedId(key);
                    setTimeout(() => setCopiedId((curr) => (curr === key ? null : curr)), 1600);
                  }}
                >
                  {isCopied ? <IconCheck size={12} color={theme.ok} /> : <IconCopy size={12} color={theme.textSoft} />}
                  <Text style={[styles.btnText, { color: isCopied ? theme.ok : theme.text }]}>
                    {isCopied ? "Copied" : "Copy"}
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.bgInput }]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    void Share.share({ message: url, url });
                  }}
                >
                  <IconShare size={12} color={theme.textSoft} />
                  <Text style={[styles.btnText, { color: theme.text }]}>Share</Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.bgInput }]}
                  onPress={() => void Linking.openURL(url)}
                >
                  <Text style={[styles.btnText, { color: theme.text }]}>Open</Text>
                  <IconExternalLink size={12} color={theme.textSoft} />
                </Pressable>
                {canManage && typeof s.node_id === "number" ? (
                  <Pressable
                    style={[styles.btn, { borderColor: theme.err }]}
                    onPress={() => confirmUnpublish(s)}
                  >
                    <Text style={[styles.btnText, { color: theme.err }]}>Unpublish</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  sectionStack: { gap: 12 },
  card: { borderWidth: 1, borderRadius: 12, padding: 14, gap: 6 },
  sectionHeader: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.7, marginBottom: 2 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  title: { fontSize: 14.5, fontWeight: "600" },
  label: { fontSize: 13.5, fontWeight: "500" },
  sub: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  mono: { fontSize: 11.5, fontFamily: MONO_FONT, marginTop: 3 },
  saveStatus: { fontSize: 11.5, fontWeight: "600" },
  chipPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
    borderWidth: 1,
  },
  chipTxt: { fontSize: 10.5, fontWeight: "600" },
  btnRow: { flexDirection: "row", gap: 8, marginTop: 8, flexWrap: "wrap", alignItems: "center" },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  btnText: { fontSize: 12.5, fontWeight: "600" },
  btnPrimary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 8,
  },
  btnPrimaryText: { fontSize: 12.5, fontWeight: "600" },
  subTabBar: {
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: 1,
    padding: 3,
    gap: 3,
  },
  subTabBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 7,
    paddingHorizontal: 4,
    borderRadius: 7,
  },
  segWrap: {
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: 1,
    padding: 3,
    gap: 4,
    marginTop: 4,
  },
  segBtn: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 8,
    borderRadius: 7,
  },
  fieldGroup: { marginTop: 10, gap: 4 },
  inlineInputRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  prefixTxt: { fontSize: 12.5, fontFamily: MONO_FONT },
  inputFlex: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 13.5,
    marginTop: 4,
  },
  cssInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 12,
    minHeight: 86,
  },
  saveMiniBtn: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  saveMiniTxt: { fontSize: 12.5, fontWeight: "600" },
  swatchRow: { flexDirection: "row", gap: 12, marginTop: 8, flexWrap: "wrap" },
  swatch: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingTop: 11,
    marginTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  pageRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  pageRowTitle: { flex: 1, fontSize: 13.5, fontWeight: "500" },
  cssWrap: {
    marginTop: 10,
    paddingTop: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  dangerWrap: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  errBox: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  err: { fontSize: 12.5, lineHeight: 17 },
});
