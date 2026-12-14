// Enterprise Governance & Immutable Audit Log panel inside ServerAccountsModal:
// Enterprise license status, enforced SSO policy toggle, and filterable audit log + CSV export.

import { createSignal, For, onSettled, Show } from "solid-js";
import { foreignBearerFor, isForeignUrl, serverCall } from "../servers";

export interface AuditLogEntry {
  id: number;
  actor_id: number;
  actor_name: string;
  action: string;
  target: string;
  detail: string;
  ip: string;
  created_at: string;
}

export interface EnterpriseLicenseInfo {
  active: boolean;
  customer: string;
  seats: number;
  expires_at: string;
  reason: string;
}

export interface EnterpriseAuditPanelProps {
  origin: string;
  ssoOnly: boolean;
  emailEnabled: boolean;
  stripeCheckout: boolean;
  license?: EnterpriseLicenseInfo;
  onToggleSsoOnly: (enabled: boolean) => Promise<unknown>;
  onError: (msg: string) => void;
}

export function EnterpriseAuditPanel(props: EnterpriseAuditPanelProps) {
  const [entries, setEntries] = createSignal<AuditLogEntry[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [actionFilter, setActionFilter] = createSignal("");
  const [savingSso, setSavingSso] = createSignal(false);

  async function loadAudit(filter = actionFilter()) {
    setLoading(true);
    try {
      const qs = filter ? `?action=${encodeURIComponent(filter)}&limit=150` : "?limit=150";
      const res = await serverCall<{ entries: AuditLogEntry[] }>(
        props.origin,
        "GET",
        `/api/v1/audit${qs}`,
      );
      setEntries(res.entries ?? []);
    } catch (e) {
      props.onError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  onSettled(() => {
    void loadAudit();
  });

  async function downloadCsv() {
    try {
      const qs = actionFilter() ? `?action=${encodeURIComponent(actionFilter())}&limit=1000` : "?limit=1000";
      const url = `${props.origin}/api/v1/audit/export.csv${qs}`;
      const headers: Record<string, string> = {};
      if (isForeignUrl(props.origin)) {
        const tok = foreignBearerFor(props.origin);
        if (tok) headers.Authorization = `Bearer ${tok}`;
      }
      const res = await fetch(url, {
        headers,
        credentials: isForeignUrl(props.origin) ? "omit" : "same-origin",
      });
      if (!res.ok) throw new Error(`Export failed (HTTP ${res.status})`);
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = "trackr-audit-log.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 2000);
    } catch (e) {
      props.onError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div style="display: flex; flex-direction: column; gap: 12px">
      <div style="padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--subtle-bg)">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap">
          <div>
            <div style="font-weight: 600; font-size: 13px">
              Enterprise License:{" "}
              <Show
                when={props.license?.active}
                fallback={<span class="muted">Community / Self-Hosted</span>}
              >
                <span style="color: var(--accent)">
                  Active — {props.license?.customer} ({props.license?.seats} seats, expires{" "}
                  {props.license?.expires_at})
                </span>
              </Show>
            </div>
            <Show when={!props.license?.active}>
              <div class="muted" style="font-size: 11.5px; margin-top: 2px">
                Set <code>TRACKR_ENTERPRISE_LICENSE</code> on the server to activate a self-hosted Enterprise license.
              </div>
            </Show>
          </div>
          <div class="row" style="gap: 5px; flex-wrap: wrap">
            <span class={props.stripeCheckout ? "plans-pill is-on" : "plans-pill"}>
              {props.stripeCheckout ? "Stripe Checkout On" : "Stripe Checkout Off"}
            </span>
            <span class={props.emailEnabled ? "plans-pill is-on" : "plans-pill"}>
              {props.emailEnabled ? "Resend Email On" : "Email Off"}
            </span>
          </div>
        </div>
      </div>

      <div style="padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--subtle-bg)">
        <div class="accounts-section-title" style="margin-top: 0">
          Security Policies
        </div>
        <label class="accounts-flag-label" style="cursor: pointer">
          <input
            type="checkbox"
            checked={props.ssoOnly}
            disabled={savingSso()}
            onChange={(e) => {
              const checked = e.currentTarget.checked;
              setSavingSso(true);
              void props.onToggleSsoOnly(checked).finally(() => setSavingSso(false));
            }}
          />
          <span>
            Enforce SSO-only sign-in for non-admin users (requires an enabled OIDC provider under Users)
          </span>
        </label>
      </div>

      <div>
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 6px">
          <div class="accounts-section-title" style="margin: 0">
            Immutable Audit Log ({entries().length})
          </div>
          <div class="row" style="gap: 6px">
            <select
              class="input compact"
              value={actionFilter()}
              onChange={(e) => {
                setActionFilter(e.currentTarget.value);
                void loadAudit(e.currentTarget.value);
              }}
            >
              <option value="">All events</option>
              <option value="auth.">Auth (login / SSO / API keys / reset)</option>
              <option value="user.">Users &amp; Plans</option>
              <option value="vault.">Vault Members</option>
              <option value="org.">Teams / Orgs</option>
              <option value="invite.">Invites</option>
              <option value="plan.">Billing / Stripe</option>
              <option value="settings.">Server settings</option>
            </select>
            <button type="button" class="btn compact" onClick={() => void loadAudit()}>
              ↻ Refresh
            </button>
            <button type="button" class="btn compact primary" onClick={() => void downloadCsv()}>
              ⤓ Export CSV
            </button>
          </div>
        </div>

        <Show
          when={!loading() && entries().length > 0}
          fallback={
            <div class="muted" style="font-size: 12px; padding: 10px 0">
              {loading() ? "Loading audit events…" : "No audit events recorded yet."}
            </div>
          }
        >
          <div style="max-height: 280px; overflow-y: auto; border: 1px solid var(--border); border-radius: 7px">
            <table class="data-table accounts-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Target / Detail</th>
                </tr>
              </thead>
              <tbody>
                <For each={entries()}>
                  {(ev) => (
                    <tr>
                      <td class="muted" style="font-size: 11px; white-space: nowrap">
                        {ev.created_at.slice(0, 19).replace("T", " ")}
                      </td>
                      <td style="font-size: 12px">{ev.actor_name || "system"}</td>
                      <td>
                        <code style="font-size: 11px">{ev.action}</code>
                      </td>
                      <td class="muted" style="font-size: 11.5px">
                        {ev.target}
                        <Show when={ev.detail}> — {ev.detail}</Show>
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
      </div>
    </div>
  );
}
