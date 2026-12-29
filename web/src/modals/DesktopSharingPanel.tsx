import { Show, createSignal, onSettled } from "solid-js";
import { qrSvgDataUri } from "../qr";

interface DesktopSharingStatus {
  enabled: boolean;
  exposed: boolean;
  desktop: boolean;
  host: string;
  port: number;
  public_url: string;
  lan_ip: string;
  tailscale_url: string;
  pairing_url: string;
  accounts_active: boolean;
  local_vault_count: number;
  needs_restart: boolean;
  vaults_dir: string;
  token?: string;
}

export function DesktopSharingPanel() {
  const [status, setStatus] = createSignal<DesktopSharingStatus | null>(null);
  const [port, setPort] = createSignal("7331");
  const [publicUrl, setPublicUrl] = createSignal("");
  const [adminUser, setAdminUser] = createSignal("");
  const [adminPassword, setAdminPassword] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [copied, setCopied] = createSignal(false);

  async function refresh() {
    try {
      const res = await fetch("/api/v1/desktop/sharing");
      if (!res.ok) return;
      const data = (await res.json()) as DesktopSharingStatus;
      setStatus(data);
      setPort(String(data.port || 7331));
      setPublicUrl(data.public_url || "");
    } catch {
      // Not available on non-desktop / non-admin sessions.
    }
  }

  onSettled(() => {
    void refresh();
  });

  async function saveSharing(nextEnabled: boolean) {
    setBusy(true);
    setError("");
    try {
      const portNum = Number(port()) || 7331;
      const body: Record<string, unknown> = {
        enabled: nextEnabled,
        port: portNum,
        public_url: publicUrl().trim(),
      };
      if (nextEnabled && status() && !status()!.accounts_active) {
        body.admin_username = adminUser().trim();
        body.admin_password = adminPassword();
      }
      const res = await fetch("/api/v1/desktop/sharing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as DesktopSharingStatus & { error?: string };
      if (!res.ok) {
        setError(data.error || `Failed (HTTP ${res.status})`);
      } else {
        setStatus(data);
        setAdminPassword("");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const qrUri = () => {
    const u = status()?.pairing_url;
    return u ? qrSvgDataUri(u) : null;
  };

  return (
    <Show when={status()}>
      {(st) => (
        <div
          class="field desktop-sharing-panel"
          style="margin-top: 10px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--subtle-bg)"
        >
          <div class="row" style="justify-content: space-between; align-items: center; gap: 8px">
            <div>
              <strong style="font-size: 13px">Sync &amp; Sharing on This Computer</strong>
              <div class="muted" style="font-size: 11.5px; margin-top: 2px">
                Turn this local Trackr instance into a hub so your phone, laptop, and invited friends can sync &amp; collaborate.
              </div>
            </div>
            <span
              class={st().enabled ? "status-dot online" : "status-dot"}
              title={st().enabled ? "Sharing enabled" : "Local only"}
            />
          </div>

          <Show when={!st().enabled}>
            <Show
              when={st().local_vault_count > 0}
              fallback={
                <div class="muted" style="font-size: 12px; margin-top: 8px; line-height: 1.4">
                  Create a local vault on this computer first before enabling Sync &amp; Sharing.
                </div>
              }
            >
              <div style="display: flex; flex-direction: column; gap: 6px; margin-top: 8px">
                <Show when={!st().accounts_active}>
                  <div class="muted" style="font-size: 11.5px">
                    Create your owner login to protect vaults once exposed on your network:
                  </div>
                  <div class="row" style="gap: 6px">
                    <input
                      class="input compact desktop-sharing-admin-user"
                      placeholder="Owner username (e.g. matt)"
                      value={adminUser()}
                      onInput={(e) => setAdminUser(e.currentTarget.value)}
                      style="flex: 1"
                    />
                    <input
                      class="input compact desktop-sharing-admin-password"
                      type="password"
                      placeholder="Password (8+ chars)"
                      value={adminPassword()}
                      onInput={(e) => setAdminPassword(e.currentTarget.value)}
                      style="flex: 1"
                    />
                  </div>
                </Show>
                <div class="row" style="gap: 6px; align-items: center; flex-wrap: wrap">
                  <input
                    class="input compact"
                    type="number"
                    min="1024"
                    max="65535"
                    value={port()}
                    onInput={(e) => setPort(e.currentTarget.value)}
                    style="width: 86px"
                    title="Network port"
                  />
                  <input
                    class="input compact"
                    placeholder={st().tailscale_url || "Optional public / Tailscale URL"}
                    value={publicUrl()}
                    onInput={(e) => setPublicUrl(e.currentTarget.value)}
                    style="flex: 1; font-family: var(--font-mono); font-size: 11.5px"
                  />
                  <button
                    type="button"
                    class="btn compact primary desktop-sharing-enable-btn"
                    disabled={busy() || (!st().accounts_active && (!adminUser().trim() || adminPassword().length < 8))}
                    onClick={() => void saveSharing(true)}
                  >
                    {busy() ? "Enabling…" : "Enable Sync & Sharing"}
                  </button>
                </div>
              </div>
            </Show>
          </Show>

          <Show when={st().enabled}>
            <div style="display: flex; gap: 12px; align-items: flex-start; margin-top: 10px; flex-wrap: wrap">
              <Show when={qrUri()}>
                {(uri) => (
                  <img
                    src={uri()}
                    alt="Pairing QR code"
                    width="112"
                    height="112"
                    style="border-radius: 6px; border: 1px solid var(--border); background: #fff; flex-shrink: 0"
                  />
                )}
              </Show>
              <div style="flex: 1; min-width: 190px; display: flex; flex-direction: column; gap: 6px">
                <div style="font-size: 12px">
                  <strong>Pair your phone or laptop:</strong>
                </div>
                <div class="row" style="gap: 6px; align-items: center">
                  <code style="font-size: 11.5px; padding: 3px 6px; border-radius: 5px; background: var(--bg); border: 1px solid var(--border); flex: 1; overflow-x: auto">
                    {st().pairing_url}
                  </code>
                  <button
                    type="button"
                    class="btn compact"
                    onClick={() => {
                      void navigator.clipboard?.writeText(st().pairing_url).catch(() => undefined);
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1800);
                    }}
                  >
                    {copied() ? "Copied" : "Copy"}
                  </button>
                </div>
                <div class="muted" style="font-size: 11px; line-height: 1.4">
                  Scan this QR code on your phone or click <strong>+ Add account</strong> on another computer to keep local offline copies synced with this hub.
                </div>
                <Show when={st().needs_restart}>
                  <div style="font-size: 11.5px; color: var(--accent)">
                    Restart Trackr Desktop (or run <code>trackr serve --vaults "{st().vaults_dir}" --host {st().host} --port {st().port}</code>) to apply the network listener change.
                  </div>
                </Show>
                <div class="row" style="gap: 6px; align-items: center; flex-wrap: wrap">
                  <input
                    class="input compact"
                    placeholder={st().tailscale_url || "Public / Tailscale URL (optional)"}
                    value={publicUrl()}
                    onInput={(e) => setPublicUrl(e.currentTarget.value)}
                    style="flex: 1; font-family: var(--font-mono); font-size: 11.5px"
                  />
                  <button type="button" class="btn compact" disabled={busy()} onClick={() => void saveSharing(true)}>
                    Save URL
                  </button>
                  <button
                    type="button"
                    class="btn compact danger-hover desktop-sharing-disable-btn"
                    disabled={busy()}
                    onClick={() => void saveSharing(false)}
                  >
                    Disable
                  </button>
                </div>
              </div>
            </div>
          </Show>

          <Show when={error()}>
            <div class="login-error" style="font-size: 11.5px; margin-top: 6px">{error()}</div>
          </Show>
        </div>
      )}
    </Show>
  );
}
