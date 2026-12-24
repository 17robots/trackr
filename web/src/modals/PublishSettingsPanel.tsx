import { For, Show, createSignal, onSettled } from "solid-js";
import type { PageShareConfig } from "../api";

export interface PublishSettingsPanelProps {
  onListShares: () => Promise<PageShareConfig[]>;
  onRevokeShare: (nodeId: number) => Promise<void>;
  onConfigureSite: (nodeId: number) => void;
  publicUrlFor: (cfg: PageShareConfig) => string;
  onToast?: (msg: string) => void;
}

export function PublishSettingsPanel(props: PublishSettingsPanelProps) {
  const [sites, setSites] = createSignal<PageShareConfig[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [copiedId, setCopiedId] = createSignal<number | null>(null);

  async function refresh() {
    setLoading(true);
    try {
      const list = await props.onListShares();
      setSites(list);
    } catch {
      setSites([]);
    } finally {
      setLoading(false);
    }
  }

  onSettled(() => {
    void refresh();
  });

  async function handleUnpublish(nodeId: number) {
    try {
      await props.onRevokeShare(nodeId);
      setSites((prev) => prev.filter((s) => s.node_id !== nodeId));
      props.onToast?.("Site unpublished");
    } catch (e) {
      props.onToast?.(`Failed to unpublish: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return (
    <div class="pub-settings-hub">
      <div class="pub-settings-intro">
        <div>
          <div class="pub-setting-name">Trackr Publish</div>
          <div class="pub-setting-desc">
            Publish any page or subtree as an auto-updating public wiki, docs site, or shared link — live on your server, pushed to Trackr Publish Cloud / self-hosted <code>trackr publish serve</code>, or exported as static HTML.
          </div>
        </div>
        <button type="button" class="btn compact" onClick={() => void refresh()}>
          ↻ Refresh
        </button>
      </div>

      <Show when={loading()}>
        <div class="muted" style="font-size:12.5px;padding:12px 0">Loading published sites…</div>
      </Show>

      <Show when={!loading() && sites().length === 0}>
        <div class="pub-empty-card">
          <div class="pub-empty-title">No published sites yet</div>
          <div class="pub-setting-desc">
            Open any page (for example a wiki hub, docs root, or project page) and choose{" "}
            <strong>⋯ → Publish &amp; Share…</strong> to publish it with auto-updates, selective privacy, custom domains, and password protection.
          </div>
        </div>
      </Show>

      <Show when={!loading() && sites().length > 0}>
        <div class="pub-site-list">
          <For each={sites()}>
            {(site) => {
              const url = () => props.publicUrlFor(site);
              const nid = () => site.node_id ?? 0;
              return (
                <div class="pub-site-card">
                  <div class="pub-site-card-main">
                    <div class="pub-site-card-top">
                      <span class="pub-status-dot" />
                      <strong>{site.site_title || site.node_title || "Untitled"}</strong>
                      <span class="pub-site-chip">
                        {site.mode === "site" ? "Multi-page site" : "Single page"}
                      </span>
                      <Show when={site.auto_update !== false}>
                        <span class="pub-site-chip accent">Auto-updating</span>
                      </Show>
                      <Show when={site.has_password}>
                        <span class="pub-site-chip">🔒 Password</span>
                      </Show>
                    </div>
                    <div class="pub-site-card-url">{url()}</div>
                  </div>
                  <div class="pub-site-card-actions">
                    <button
                      type="button"
                      class="btn compact"
                      onClick={() => {
                        void navigator.clipboard?.writeText(url()).catch(() => undefined);
                        setCopiedId(nid());
                        props.onToast?.("Link copied");
                        window.setTimeout(() => setCopiedId(null), 1600);
                      }}
                    >
                      {copiedId() === nid() ? "✓ Copied" : "Copy"}
                    </button>
                    <a
                      class="btn compact"
                      href={url()}
                      target="_blank"
                      rel="noopener noreferrer"
                      style="text-decoration:none"
                    >
                      Open ↗
                    </a>
                    <button
                      type="button"
                      class="btn compact primary"
                      onClick={() => props.onConfigureSite(nid())}
                    >
                      Configure…
                    </button>
                    <button
                      type="button"
                      class="btn compact danger-hover"
                      onClick={() => void handleUnpublish(nid())}
                    >
                      Unpublish
                    </button>
                  </div>
                </div>
              );
            }}
          </For>
        </div>
      </Show>

      <div class="pub-host-tip">
        <div class="pub-setting-name" style="font-size:12.5px">Self-hosted &amp; Cloud Hosting</div>
        <div class="pub-setting-desc">
          Self-hosters get unlimited sites, custom domains, and passwords out of the box via <code>trackr serve</code> or{" "}
          <code>trackr publish serve</code>. Local-only Desktop vaults can auto-sync public pages to{" "}
          <code>publish.trackr.app</code> or any self-hosted Publish receiver without uploading private notes.
        </div>
      </div>
    </div>
  );
}
