import "../styles/08-settings.css";
import { For, Show, createMemo, createSignal, createUniqueId, onSettled } from "solid-js";
import {
  isTemplateNode,
  isTrashedNode,
  type PageShareConfig,
  type PageSharePatch,
  type PublishMode,
  type PublishPushResult,
  type PublishTheme,
  type TrackrNode,
} from "../api";
import { formatRelativeTime } from "../dates";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import { IconX } from "../Icons";

export interface PublishSiteModalProps {
  page: TrackrNode;
  allNodes: TrackrNode[];
  onClose: () => void;
  onGetShare: () => Promise<PageShareConfig>;
  onSaveShare: (patch: PageSharePatch) => Promise<PageShareConfig>;
  onRevokeShare: () => Promise<void>;
  onPushRemote: () => Promise<PublishPushResult>;
  publicUrlFor: (cfg: PageShareConfig) => string;
  exportUrl: string;
  askConfirm?: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }) => Promise<boolean>;
  onToast?: (msg: string) => void;
  onChanged?: () => void;
}

type PublishTab = "overview" | "appearance" | "privacy" | "hosting";

const ACCENT_SWATCHES = [
  { hex: "#7c5cff", label: "Violet" },
  { hex: "#3b82f6", label: "Indigo Blue" },
  { hex: "#10b981", label: "Emerald" },
  { hex: "#f59e0b", label: "Amber" },
  { hex: "#ec4899", label: "Rose" },
  { hex: "#14b8a6", label: "Teal" },
];

interface SubtreeEntry {
  node: TrackrNode;
  depth: number;
  isDraft: boolean;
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
    // ignore malformed
  }
  return [];
}

function suggestSlugFromTitle(title?: string): string {
  const clean = (title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean || "my-site";
}

export interface PublishDraftInput {
  mode: PublishMode;
  slug: string;
  siteTitle: string;
  fallbackTitle: string;
  siteDesc: string;
  customDomain: string;
  theme: PublishTheme;
  accentColor: string;
  customCss: string;
  showNav: boolean;
  showToc: boolean;
  showGraph: boolean;
  showBacklinks: boolean;
  showSearch: boolean;
  showProperties: boolean;
  allowIndexing: boolean;
  excludeDrafts: boolean;
  excludedIds: number[];
  autoUpdate: boolean;
  expiresAt: string;
  newPassword: string;
  remoteHostUrl: string;
  remoteSiteSlug: string;
  remoteApiToken: string;
}

export function buildInitialPublishPatch(draft: PublishDraftInput): PageSharePatch {
  const patch: PageSharePatch = {
    mode: draft.mode,
    slug: draft.slug.trim(),
    site_title: draft.siteTitle.trim() || draft.fallbackTitle,
    site_description: draft.siteDesc.trim(),
    custom_domain: draft.customDomain.trim(),
    theme: draft.theme,
    accent_color: draft.accentColor.trim() || "#7c5cff",
    custom_css: draft.customCss,
    show_nav: draft.showNav,
    show_toc: draft.showToc,
    show_graph: draft.showGraph,
    show_backlinks: draft.showBacklinks,
    show_search: draft.showSearch,
    show_properties: draft.showProperties,
    allow_indexing: draft.allowIndexing,
    exclude_drafts: draft.excludeDrafts,
    excluded_node_ids: draft.excludedIds,
    auto_update: draft.autoUpdate,
    expires_at: draft.expiresAt.trim(),
    remote_host_url: draft.remoteHostUrl.trim(),
    remote_site_slug: draft.remoteSiteSlug.trim(),
  };
  const pw = draft.newPassword.trim();
  if (pw) {
    patch.password = pw;
  }
  const token = draft.remoteApiToken.trim();
  if (token) {
    patch.remote_api_token = token;
  }
  return patch;
}

export function PublishSiteModal(props: PublishSiteModalProps) {
  let modalEl: HTMLDivElement | undefined;
  const titleId = createUniqueId();
  useDialogA11y(() => modalEl, {
    onEscape: () => props.onClose(),
  });
  const closer = backdropCloser(() => props.onClose());

  const [tab, setTab] = createSignal<PublishTab>("overview");
  const [loading, setLoading] = createSignal(true);
  const [saving, setSaving] = createSignal(false);
  const [pushing, setPushing] = createSignal(false);
  const [error, setError] = createSignal("");
  const [copied, setCopied] = createSignal(false);
  const [cfg, setCfg] = createSignal<PageShareConfig>({ shared: false });

  // Editable draft form state
  const [mode, setMode] = createSignal<PublishMode>("site");
  const [slug, setSlug] = createSignal("");
  const [siteTitle, setSiteTitle] = createSignal("");
  const [siteDesc, setSiteDesc] = createSignal("");
  const [customDomain, setCustomDomain] = createSignal("");
  const [theme, setTheme] = createSignal<PublishTheme>("auto");
  const [accentColor, setAccentColor] = createSignal("#7c5cff");
  const [customCss, setCustomCss] = createSignal("");
  const [showNav, setShowNav] = createSignal(true);
  const [showToc, setShowToc] = createSignal(true);
  const [showGraph, setShowGraph] = createSignal(true);
  const [showBacklinks, setShowBacklinks] = createSignal(true);
  const [showSearch, setShowSearch] = createSignal(true);
  const [showProperties, setShowProperties] = createSignal(true);
  const [allowIndexing, setAllowIndexing] = createSignal(false);
  const [excludeDrafts, setExcludeDrafts] = createSignal(true);
  const [excludedIds, setExcludedIds] = createSignal<number[]>([]);
  const [autoUpdate, setAutoUpdate] = createSignal(true);
  const [expiresAt, setExpiresAt] = createSignal("");
  const [newPassword, setNewPassword] = createSignal("");
  const [remoteHostUrl, setRemoteHostUrl] = createSignal("");
  const [remoteSiteSlug, setRemoteSiteSlug] = createSignal("");
  const [remoteApiToken, setRemoteApiToken] = createSignal("");
  const [lastPushSummary, setLastPushSummary] = createSignal<string>("");

  function hydrate(next: PageShareConfig) {
    setCfg(next);
    if (!next.shared) {
      setMode("site");
      setSiteTitle(props.page.title || "");
      setSlug("");
      setSiteDesc(String(props.page.props?.description ?? ""));
      setCustomDomain("");
      setTheme("auto");
      setAccentColor("#7c5cff");
      setCustomCss("");
      setShowNav(true);
      setShowToc(true);
      setShowGraph(true);
      setShowBacklinks(true);
      setShowSearch(true);
      setShowProperties(true);
      setAllowIndexing(false);
      setExcludeDrafts(true);
      setExcludedIds([]);
      setAutoUpdate(true);
      setExpiresAt("");
      setRemoteHostUrl("");
      setRemoteSiteSlug("");
      return;
    }
    setMode(next.mode === "single" ? "single" : "site");
    setSlug(next.slug ?? "");
    setSiteTitle(next.site_title || props.page.title || "");
    setSiteDesc(next.site_description ?? "");
    setCustomDomain(next.custom_domain ?? "");
    setTheme(next.theme === "dark" || next.theme === "light" ? next.theme : "auto");
    setAccentColor(next.accent_color || "#7c5cff");
    setCustomCss(next.custom_css ?? "");
    setShowNav(next.show_nav !== false);
    setShowToc(next.show_toc !== false);
    setShowGraph(next.show_graph !== false);
    setShowBacklinks(next.show_backlinks !== false);
    setShowSearch(next.show_search !== false);
    setShowProperties(next.show_properties !== false);
    setAllowIndexing(Boolean(next.allow_indexing));
    setExcludeDrafts(next.exclude_drafts !== false);
    setExcludedIds(parseExcludedIds(next.excluded_node_ids_json));
    setAutoUpdate(next.auto_update !== false);
    setExpiresAt(next.expires_at ?? "");
    setRemoteHostUrl(next.remote_host_url ?? "");
    setRemoteSiteSlug(next.remote_site_slug ?? "");
  }

  onSettled(() => {
    setLoading(true);
    void props
      .onGetShare()
      .then((res) => hydrate(res))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  });

  // Build ordered subtree checklist from workspace nodes
  const subtree = createMemo<SubtreeEntry[]>(() => {
    const byParent = new Map<number, TrackrNode[]>();
    for (const n of props.allNodes) {
      if (isTemplateNode(n) || isTrashedNode(n)) continue;
      if (n.parent_id == null) continue;
      let list = byParent.get(n.parent_id);
      if (!list) {
        list = [];
        byParent.set(n.parent_id, list);
      }
      list.push(n);
    }
    const out: SubtreeEntry[] = [];
    const visit = (parentId: number, depth: number) => {
      if (depth > 8) return;
      const kids = byParent.get(parentId);
      if (!kids) return;
      for (const k of kids) {
        out.push({ node: k, depth, isDraft: isNodeDraftLike(k) });
        visit(k.id, depth + 1);
      }
    };
    visit(props.page.id, 0);
    return out;
  });

  const excludedSet = createMemo(() => new Set(excludedIds()));

  const pageStats = createMemo(() => {
    let published = 1; // root always included
    let excluded = 0;
    const ex = excludedSet();
    const hideDrafts = excludeDrafts();
    for (const item of subtree()) {
      if (ex.has(item.node.id) || (hideDrafts && item.isDraft)) {
        excluded += 1;
      } else {
        published += 1;
      }
    }
    return { published, excluded, total: 1 + subtree().length };
  });

  const suggestedSlug = createMemo(() => suggestSlugFromTitle(props.page.title));

  const liveUrl = createMemo(() => (cfg().shared ? props.publicUrlFor(cfg()) : ""));

  async function savePatch(patch: PageSharePatch, toastMsg?: string): Promise<boolean> {
    setSaving(true);
    setError("");
    try {
      const next = await props.onSaveShare(patch);
      hydrate(next);
      props.onChanged?.();
      if (toastMsg) props.onToast?.(toastMsg);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handlePublishNow() {
    const patch = buildInitialPublishPatch({
      mode: mode(),
      slug: slug(),
      siteTitle: siteTitle(),
      fallbackTitle: props.page.title,
      siteDesc: siteDesc(),
      customDomain: customDomain(),
      theme: theme(),
      accentColor: accentColor(),
      customCss: customCss(),
      showNav: showNav(),
      showToc: showToc(),
      showGraph: showGraph(),
      showBacklinks: showBacklinks(),
      showSearch: showSearch(),
      showProperties: showProperties(),
      allowIndexing: allowIndexing(),
      excludeDrafts: excludeDrafts(),
      excludedIds: excludedIds(),
      autoUpdate: autoUpdate(),
      expiresAt: expiresAt(),
      newPassword: newPassword(),
      remoteHostUrl: remoteHostUrl(),
      remoteSiteSlug: remoteSiteSlug(),
      remoteApiToken: remoteApiToken(),
    });
    const ok = await savePatch(
      patch,
      mode() === "site" ? "Site published" : "Public link created",
    );
    if (ok) {
      setNewPassword("");
      setRemoteApiToken("");
    }
  }

  async function handleUnpublish() {
    if (props.askConfirm) {
      const ok = await props.askConfirm({
        title: "Unpublish site?",
        message:
          "The published link will immediately stop working for anyone who has it. Your notes in Trackr are untouched.",
        confirmLabel: "Unpublish",
        danger: true,
      });
      if (!ok) return;
    }
    setSaving(true);
    setError("");
    try {
      await props.onRevokeShare();
      hydrate({ shared: false });
      setNewPassword("");
      setRemoteApiToken("");
      props.onChanged?.();
      props.onToast?.("Site unpublished");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function handlePushRemote() {
    setPushing(true);
    setError("");
    try {
      const res = await props.onPushRemote();
      setLastPushSummary(
        `Synced ${res.pushed} changed · ${res.skipped} unchanged · ${res.total_pages} total`,
      );
      const refreshed = await props.onGetShare();
      hydrate(refreshed);
      props.onToast?.(`Published to ${res.remote_url}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPushing(false);
    }
  }

  function copyLiveUrl() {
    const u = liveUrl();
    if (!u) return;
    void navigator.clipboard?.writeText(u).catch(() => undefined);
    setCopied(true);
    props.onToast?.("Published URL copied");
    window.setTimeout(() => setCopied(false), 1800);
  }

  function toggleExcluded(nodeId: number) {
    const cur = new Set(excludedIds());
    if (cur.has(nodeId)) cur.delete(nodeId);
    else cur.add(nodeId);
    const nextList = [...cur];
    setExcludedIds(nextList);
    if (cfg().shared) {
      void savePatch({ excluded_node_ids: nextList });
    }
  }

  const SwitchBtn = (p: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) => (
    <button
      type="button"
      role="switch"
      aria-checked={p.checked ? "true" : "false"}
      aria-label={p.label}
      class={`pub-switch ${p.checked ? "on" : ""}`}
      disabled={p.disabled}
      onClick={() => p.onChange(!p.checked)}
    >
      <span class="pub-switch-thumb" />
    </button>
  );

  return (
    <div class="modal-backdrop" onMouseDown={closer.onMouseDown} onClick={closer.onClick}>
      <div
        ref={modalEl}
        class="modal pub-studio-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabindex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div class="pub-studio-head">
          <div class="pub-studio-title-wrap">
            <div class="pub-studio-title-row">
              <h2 id={titleId} class="pub-studio-title">
                Publish &amp; Share
              </h2>
              <Show
                when={cfg().shared}
                fallback={<span class="pub-status-pill muted">Private</span>}
              >
                <span class="pub-status-pill live">
                  <span class="pub-status-dot" />
                  {cfg().auto_update !== false ? "Live · Auto-updating" : "Live"}
                </span>
              </Show>
              <Show when={cfg().has_password || (!cfg().shared && newPassword().trim().length > 0)}>
                <span class="pub-status-pill">
                  {cfg().has_password ? "🔒 Protected" : "🔒 Password ready"}
                </span>
              </Show>
            </div>
            <div class="pub-studio-sub">
              {props.page.title || "Untitled"}
              <Show when={mode() === "site" && subtree().length > 0}>
                {" · "}
                {pageStats().published} {pageStats().published === 1 ? "page" : "pages"} public
                <Show when={pageStats().excluded > 0}>
                  {` · ${pageStats().excluded} private`}
                </Show>
              </Show>
            </div>
          </div>

          <div class="pub-studio-head-actions">
            <Show
              when={cfg().shared}
              fallback={
                <button
                  type="button"
                  class="btn primary compact"
                  disabled={loading() || saving()}
                  onClick={() => void handlePublishNow()}
                >
                  {saving() ? "Publishing…" : mode() === "site" ? "Publish site" : "Create link"}
                </button>
              }
            >
              <button type="button" class="btn compact" onClick={copyLiveUrl}>
                {copied() ? "✓ Copied" : "Copy link"}
              </button>
              <a
                class="btn compact primary"
                href={liveUrl()}
                target="_blank"
                rel="noopener noreferrer"
                style="text-decoration:none"
              >
                Open ↗
              </a>
            </Show>
            <button type="button" class="icon-btn" onClick={() => props.onClose()} aria-label="Close"><IconX size={14} /></button>
          </div>
        </div>

        {/* Underline Tabs */}
        <div class="pub-studio-tabs" role="tablist">
          {(
            [
              ["overview", "Overview & Pages"],
              ["appearance", "Appearance"],
              ["privacy", "Access & Privacy"],
              ["hosting", "Hosting & Export"],
            ] as const
          ).map(([id, label]) => (
            <button
              type="button"
              role="tab"
              aria-selected={tab() === id ? "true" : "false"}
              class={`pub-studio-tab ${tab() === id ? "active" : ""}`}
              onClick={(e) => {
                setTab(id);
                e.currentTarget.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
                const body = modalEl?.querySelector(".pub-studio-body");
                if (body) body.scrollTop = 0;
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div class="pub-studio-body">
          <Show when={error()}>
            <div class="pub-studio-error">{error()}</div>
          </Show>

          <Show when={loading()}>
            <div class="muted" style="padding:24px 4px;font-size:13px">Loading publish settings…</div>
          </Show>

          <Show when={!loading()}>
            {/* TAB 1: OVERVIEW & PAGES */}
            <Show when={tab() === "overview"}>
              {/* Mode selector */}
              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Publishing mode</div>
                  <div class="pub-setting-desc">
                    Share just this note, or publish this page and its sub-pages as a navigable site with search &amp; graph.
                  </div>
                </div>
                <div class="pub-seg">
                  <button
                    type="button"
                    class={`pub-seg-btn ${mode() === "single" ? "active" : ""}`}
                    onClick={() => {
                      setMode("single");
                      if (cfg().shared) void savePatch({ mode: "single" }, "Switched to single-page link");
                    }}
                  >
                    Single page
                  </button>
                  <button
                    type="button"
                    class={`pub-seg-btn ${mode() === "site" ? "active" : ""}`}
                    onClick={() => {
                      setMode("site");
                      if (cfg().shared) void savePatch({ mode: "site" }, "Switched to multi-page site");
                    }}
                  >
                    Multi-page site
                  </button>
                </div>
              </div>

              {/* Live URL & Slug */}
              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Site URL slug</div>
                  <div class="pub-setting-desc">
                    Clean address for readers ({cfg().custom_domain ? `https://${cfg().custom_domain}` : `/p/${slug() || suggestedSlug()}`}).
                  </div>
                </div>
                <div class="pub-inline-group">
                  <span class="pub-url-prefix">/p/</span>
                  <input
                    class="input compact pub-slug-input"
                    placeholder={suggestedSlug()}
                    value={slug()}
                    onInput={(e) => setSlug(e.currentTarget.value)}
                    onBlur={() => {
                      if (cfg().shared && slug().trim() !== (cfg().slug ?? "")) {
                        void savePatch({ slug: slug().trim() }, "Site slug updated");
                      }
                    }}
                  />
                </div>
              </div>

              {/* Auto-Update */}
              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Auto-update on save</div>
                  <div class="pub-setting-desc">
                    Edits go live automatically. When pushing to a Remote Publish Host, only changed pages sync quietly in the background.
                  </div>
                </div>
                <SwitchBtn
                  checked={autoUpdate()}
                  label="Auto-update on save"
                  onChange={(v) => {
                    setAutoUpdate(v);
                    if (cfg().shared) void savePatch({ auto_update: v }, v ? "Auto-update enabled" : "Auto-update paused");
                  }}
                />
              </div>

              {/* Live link preview pill when published */}
              <Show when={cfg().shared}>
                <div class="pub-link-strip">
                  <span class="pub-link-url">{liveUrl()}</span>
                  <button type="button" class="btn compact" onClick={copyLiveUrl}>
                    {copied() ? "✓ Copied" : "Copy"}
                  </button>
                </div>
              </Show>

              {/* Sub-pages inclusion checklist */}
              <Show when={mode() === "site"}>
                <div class="pub-setting-row" style="margin-top:8px">
                  <div class="pub-setting-info">
                    <div class="pub-setting-name">Auto-hide drafts &amp; private notes</div>
                    <div class="pub-setting-desc">
                      Automatically keep sub-pages with <code>publish: false</code> or <code>Status: Draft / Private</code> off the public site.
                    </div>
                  </div>
                  <SwitchBtn
                    checked={excludeDrafts()}
                    label="Auto-hide drafts"
                    onChange={(v) => {
                      setExcludeDrafts(v);
                      if (cfg().shared) void savePatch({ exclude_drafts: v });
                    }}
                  />
                </div>

                <div class="pub-pages-box">
                  <div class="pub-pages-head">
                    <span>Included pages</span>
                    <span class="muted">
                      {pageStats().published} of {pageStats().total} public
                    </span>
                  </div>
                  <div class="pub-pages-list">
                    <div class="pub-page-row root">
                      <span class="pub-check locked" title="Site home page is always included">✓</span>
                      <span class="pub-page-name">{props.page.title || "Untitled"}</span>
                      <span class="pub-page-badge">Home</span>
                    </div>
                    <Show
                      when={subtree().length > 0}
                      fallback={
                        <div class="muted" style="padding:10px 12px;font-size:12px">
                          No sub-pages yet. Any pages you create under this page will appear here automatically.
                        </div>
                      }
                    >
                      <For each={subtree()}>
                        {(entry) => {
                          const isManualEx = () => excludedSet().has(entry.node.id);
                          const isDraftEx = () => excludeDrafts() && entry.isDraft;
                          const isIncluded = () => !isManualEx() && !isDraftEx();
                          return (
                            <label
                              class={`pub-page-row ${isIncluded() ? "" : "excluded"}`}
                              style={{ "padding-left": `${12 + entry.depth * 18}px` }}
                            >
                              <input
                                type="checkbox"
                                checked={isIncluded()}
                                disabled={isDraftEx()}
                                onChange={() => toggleExcluded(entry.node.id)}
                              />
                              <span class="pub-page-name">{entry.node.title || "Untitled"}</span>
                              <Show when={isDraftEx()}>
                                <span class="pub-page-badge warn">Draft · Hidden</span>
                              </Show>
                              <Show when={!isDraftEx() && isManualEx()}>
                                <span class="pub-page-badge">Excluded</span>
                              </Show>
                            </label>
                          );
                        }}
                      </For>
                    </Show>
                  </div>
                </div>
              </Show>
            </Show>

            {/* TAB 2: APPEARANCE */}
            <Show when={tab() === "appearance"}>
              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Site title</div>
                  <div class="pub-setting-desc">Displayed in the top navigation bar and browser tab.</div>
                </div>
                <input
                  class="input compact pub-text-in"
                  value={siteTitle()}
                  placeholder={props.page.title || "My Published Site"}
                  onInput={(e) => setSiteTitle(e.currentTarget.value)}
                  onBlur={() => {
                    if (cfg().shared) void savePatch({ site_title: siteTitle().trim() });
                  }}
                />
              </div>

              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Tagline / social description</div>
                  <div class="pub-setting-desc">Used for OpenGraph link previews when shared in Discord, Slack, or messages.</div>
                </div>
                <input
                  class="input compact pub-text-in"
                  value={siteDesc()}
                  placeholder="A short summary for link previews…"
                  onInput={(e) => setSiteDesc(e.currentTarget.value)}
                  onBlur={() => {
                    if (cfg().shared) void savePatch({ site_description: siteDesc().trim() });
                  }}
                />
              </div>

              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Default theme</div>
                  <div class="pub-setting-desc">Readers can always toggle light/dark in the top bar.</div>
                </div>
                <div class="pub-seg">
                  {(["auto", "dark", "light"] as const).map((t) => (
                    <button
                      type="button"
                      class={`pub-seg-btn ${theme() === t ? "active" : ""}`}
                      onClick={() => {
                        setTheme(t);
                        if (cfg().shared) void savePatch({ theme: t });
                      }}
                    >
                      {t[0].toUpperCase() + t.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Accent color</div>
                  <div class="pub-setting-desc">Highlights links, active navigation, and local graph focus.</div>
                </div>
                <div class="pub-swatch-row">
                  <For each={ACCENT_SWATCHES}>
                    {(sw) => (
                      <button
                        type="button"
                        class={`pub-swatch ${accentColor().toLowerCase() === sw.hex ? "active" : ""}`}
                        style={{ background: sw.hex }}
                        title={sw.label}
                        onClick={() => {
                          setAccentColor(sw.hex);
                          if (cfg().shared) void savePatch({ accent_color: sw.hex });
                        }}
                      />
                    )}
                  </For>
                  <input
                    class="input compact pub-hex-in"
                    value={accentColor()}
                    onInput={(e) => setAccentColor(e.currentTarget.value)}
                    onBlur={() => {
                      if (cfg().shared) void savePatch({ accent_color: accentColor().trim() });
                    }}
                  />
                </div>
              </div>

              <div class="pub-group-label">Reader components</div>

              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Navigation tree</div>
                  <div class="pub-setting-desc">Collapsible left sidebar mirroring your published page hierarchy.</div>
                </div>
                <SwitchBtn
                  checked={showNav()}
                  label="Navigation tree"
                  onChange={(v) => {
                    setShowNav(v);
                    if (cfg().shared) void savePatch({ show_nav: v });
                  }}
                />
              </div>

              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Instant search (⌘K)</div>
                  <div class="pub-setting-desc">Fast client-side search across published page titles and excerpts.</div>
                </div>
                <SwitchBtn
                  checked={showSearch()}
                  label="Instant search"
                  onChange={(v) => {
                    setShowSearch(v);
                    if (cfg().shared) void savePatch({ show_search: v });
                  }}
                />
              </div>

              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Table of contents</div>
                  <div class="pub-setting-desc">Show “On this page” heading links in the right sidebar.</div>
                </div>
                <SwitchBtn
                  checked={showToc()}
                  label="Table of contents"
                  onChange={(v) => {
                    setShowToc(v);
                    if (cfg().shared) void savePatch({ show_toc: v });
                  }}
                />
              </div>

              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Interactive local graph</div>
                  <div class="pub-setting-desc">Interactive clickable connection graph in the right sidebar.</div>
                </div>
                <SwitchBtn
                  checked={showGraph()}
                  label="Interactive local graph"
                  onChange={(v) => {
                    setShowGraph(v);
                    if (cfg().shared) void savePatch({ show_graph: v });
                  }}
                />
              </div>

              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Backlinks</div>
                  <div class="pub-setting-desc">List other published pages that link to the current page.</div>
                </div>
                <SwitchBtn
                  checked={showBacklinks()}
                  label="Backlinks"
                  onChange={(v) => {
                    setShowBacklinks(v);
                    if (cfg().shared) void savePatch({ show_backlinks: v });
                  }}
                />
              </div>

              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Page properties strip</div>
                  <div class="pub-setting-desc">Show clean frontmatter property pills below the page title.</div>
                </div>
                <SwitchBtn
                  checked={showProperties()}
                  label="Page properties strip"
                  onChange={(v) => {
                    setShowProperties(v);
                    if (cfg().shared) void savePatch({ show_properties: v });
                  }}
                />
              </div>

              <div class="pub-setting-stack">
                <div class="pub-setting-name">Custom CSS</div>
                <div class="pub-setting-desc">
                  Optional CSS injected into your published site (overrides <code>--accent</code>, typography, or layout).
                </div>
                <textarea
                  class="input pub-css-area"
                  rows={4}
                  placeholder=".pub-article { max-width: 820px; }"
                  value={customCss()}
                  onInput={(e) => setCustomCss(e.currentTarget.value)}
                />
                <Show
                  when={cfg().shared}
                  fallback={
                    <Show when={customCss().trim()}>
                      <div class="muted" style="font-size:11.5px">
                        Custom CSS will be applied when you publish.
                      </div>
                    </Show>
                  }
                >
                  <div style="display:flex;justify-content:flex-end">
                    <button
                      type="button"
                      class="btn compact"
                      disabled={saving()}
                      onClick={() => void savePatch({ custom_css: customCss() }, "Custom CSS saved")}
                    >
                      Save CSS
                    </button>
                  </div>
                </Show>
              </div>
            </Show>

            {/* TAB 3: ACCESS & PRIVACY */}
            <Show when={tab() === "privacy"}>
              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Site password</div>
                  <div class="pub-setting-desc">
                    Require a shared password to read this site — ideal for TTRPG players, family hubs, or client portals.
                  </div>
                </div>
                <div class="pub-inline-group">
                  <input
                    class="input compact"
                    type="password"
                    style="width:165px"
                    placeholder={cfg().has_password ? "New password…" : "Set password…"}
                    value={newPassword()}
                    onInput={(e) => setNewPassword(e.currentTarget.value)}
                  />
                  <Show
                    when={cfg().shared}
                    fallback={
                      <Show when={newPassword().trim()}>
                        <span class="muted" style="font-size:11.5px;white-space:nowrap">Applied on publish</span>
                      </Show>
                    }
                  >
                    <button
                      type="button"
                      class="btn compact"
                      disabled={saving() || !newPassword().trim()}
                      onClick={async () => {
                        const ok = await savePatch({ password: newPassword().trim() }, "Site password updated");
                        if (ok) setNewPassword("");
                      }}
                    >
                      {cfg().has_password ? "Update" : "Set"}
                    </button>
                    <Show when={cfg().has_password}>
                      <button
                        type="button"
                        class="btn compact danger-hover"
                        disabled={saving()}
                        onClick={() => void savePatch({ clear_password: true }, "Site password removed")}
                      >
                        Remove
                      </button>
                    </Show>
                  </Show>
                </div>
              </div>

              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Expiration date</div>
                  <div class="pub-setting-desc">Automatically disable public access after this date (optional).</div>
                </div>
                <div class="pub-inline-group">
                  <input
                    class="input compact"
                    type="date"
                    value={expiresAt().slice(0, 10)}
                    onInput={(e) => setExpiresAt(e.currentTarget.value)}
                  />
                  <Show
                    when={cfg().shared}
                    fallback={
                      <Show when={expiresAt().trim()}>
                        <span class="muted" style="font-size:11.5px;white-space:nowrap">Applied on publish</span>
                      </Show>
                    }
                  >
                    <button
                      type="button"
                      class="btn compact"
                      disabled={saving()}
                      onClick={() => void savePatch({ expires_at: expiresAt().trim() }, expiresAt().trim() ? "Expiration saved" : "Expiration cleared")}
                    >
                      Save
                    </button>
                  </Show>
                </div>
              </div>

              <div class="pub-setting-row">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Search engine indexing (SEO)</div>
                  <div class="pub-setting-desc">
                    Off by default (<code>noindex</code>). Turn on to allow Google/search indexing and expose <code>sitemap.xml</code>.
                  </div>
                </div>
                <SwitchBtn
                  checked={allowIndexing()}
                  label="Allow search engine indexing"
                  onChange={(v) => {
                    setAllowIndexing(v);
                    if (cfg().shared) void savePatch({ allow_indexing: v }, v ? "SEO indexing enabled" : "SEO indexing disabled");
                  }}
                />
              </div>

              <Show when={cfg().shared}>
                <div class="pub-danger-row">
                  <div class="pub-setting-info">
                    <div class="pub-setting-name">Unpublish site</div>
                    <div class="pub-setting-desc">
                      Immediately turns off public access. Your notes in Trackr are untouched.
                    </div>
                  </div>
                  <button
                    type="button"
                    class="btn compact danger"
                    disabled={saving()}
                    onClick={() => void handleUnpublish()}
                  >
                    Unpublish
                  </button>
                </div>
              </Show>
            </Show>

            {/* TAB 4: HOSTING & EXPORT */}
            <Show when={tab() === "hosting"}>
              {/* Custom domain */}
              <div class="pub-setting-stack">
                <div class="pub-setting-name">Custom domain</div>
                <div class="pub-setting-desc">
                  Serve this site at your own domain (e.g. <code>wiki.yourdomain.com</code>) with zero path prefix.
                </div>
                <div class="pub-inline-group" style="width:100%">
                  <input
                    class="input compact"
                    style="flex:1;font-family:var(--font-mono);font-size:12px"
                    placeholder="wiki.yourdomain.com"
                    value={customDomain()}
                    onInput={(e) => setCustomDomain(e.currentTarget.value)}
                  />
                  <Show
                    when={cfg().shared}
                    fallback={
                      <Show when={customDomain().trim()}>
                        <span class="muted" style="font-size:11.5px;white-space:nowrap">Applied on publish</span>
                      </Show>
                    }
                  >
                    <button
                      type="button"
                      class="btn compact"
                      disabled={saving()}
                      onClick={() => void savePatch({ custom_domain: customDomain().trim() }, customDomain().trim() ? "Custom domain saved" : "Custom domain cleared")}
                    >
                      Save domain
                    </button>
                  </Show>
                </div>
                <Show when={customDomain().trim()}>
                  <div class="pub-dns-card">
                    <div class="pub-dns-label">DNS setup (1 record at your domain registrar)</div>
                    <code class="pub-dns-code">
                      CNAME {customDomain().trim().split(".")[0]} → {remoteHostUrl().trim() ? remoteHostUrl().trim().replace(/^https?:\/\//, "").split("/")[0] : "publish.trackr.app"}
                    </code>
                  </div>
                </Show>
              </div>

              {/* Remote Publish Host (Cloud OR Self-Hosted trackr publish serve) */}
              <div class="pub-group-label" style="margin-top:14px">
                Remote Publish Host (Cloud or Self-Hosted)
              </div>
              <div class="pub-setting-desc" style="margin:-4px 0 10px">
                Keep your vault local or E2EE on this device, and auto-sync only published pages to{" "}
                <code>https://publish.trackr.app</code> or your own <code>trackr publish serve</code> server.
              </div>

              <div class="pub-remote-grid">
                <label class="pub-field-col">
                  <span>Host URL</span>
                  <input
                    class="input compact"
                    placeholder="https://publish.trackr.app"
                    value={remoteHostUrl()}
                    onInput={(e) => setRemoteHostUrl(e.currentTarget.value)}
                  />
                </label>
                <label class="pub-field-col">
                  <span>Remote site slug</span>
                  <input
                    class="input compact"
                    placeholder={slug() || "my-site"}
                    value={remoteSiteSlug()}
                    onInput={(e) => setRemoteSiteSlug(e.currentTarget.value)}
                  />
                </label>
              </div>
              <div class="pub-inline-group" style="margin-top:8px;width:100%">
                <input
                  class="input compact"
                  type="password"
                  style="flex:1"
                  placeholder={cfg().has_remote_token ? "API token saved (enter new to replace)…" : "Publish API token (trpub_…)"}
                  value={remoteApiToken()}
                  onInput={(e) => setRemoteApiToken(e.currentTarget.value)}
                />
                <Show
                  when={cfg().shared}
                  fallback={
                    <Show when={remoteHostUrl().trim() || remoteSiteSlug().trim() || remoteApiToken().trim()}>
                      <span class="muted" style="font-size:11.5px;white-space:nowrap">Applied on publish</span>
                    </Show>
                  }
                >
                  <button
                    type="button"
                    class="btn compact"
                    disabled={saving()}
                    onClick={async () => {
                      const ok = await savePatch(
                        {
                          remote_host_url: remoteHostUrl().trim(),
                          remote_site_slug: remoteSiteSlug().trim(),
                          ...(remoteApiToken().trim() ? { remote_api_token: remoteApiToken().trim() } : {}),
                        },
                        "Remote Publish Host saved",
                      );
                      if (ok) setRemoteApiToken("");
                    }}
                  >
                    Save host
                  </button>
                  <button
                    type="button"
                    class="btn compact primary"
                    disabled={pushing() || !cfg().shared || !cfg().remote_host_url || !cfg().has_remote_token}
                    onClick={() => void handlePushRemote()}
                  >
                    {pushing() ? "Syncing…" : "Sync now"}
                  </button>
                </Show>
              </div>
              <Show when={cfg().last_synced_at || lastPushSummary()}>
                <div class="pub-sync-meta">
                  <Show when={lastPushSummary()}>
                    <span>{lastPushSummary()}</span>
                  </Show>
                  <Show when={cfg().last_synced_at}>
                    <span class="muted">Last synced {formatRelativeTime(cfg().last_synced_at)}</span>
                  </Show>
                </div>
              </Show>

              {/* Static Export */}
              <div class="pub-setting-row" style="margin-top:16px">
                <div class="pub-setting-info">
                  <div class="pub-setting-name">Static HTML export</div>
                  <div class="pub-setting-desc">
                    Download a single self-contained HTML site (with search, tree &amp; local graph) for $0 hosting on Cloudflare Pages, GitHub Pages, or Netlify.
                  </div>
                </div>
                <a
                  class="btn compact"
                  href={props.exportUrl}
                  download
                  style="text-decoration:none"
                >
                  ⤓ Download HTML
                </a>
              </div>
            </Show>
          </Show>
        </div>
      </div>
    </div>
  );
}
