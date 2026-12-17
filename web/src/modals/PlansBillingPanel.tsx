import { For, Show } from "solid-js";
import type { EnterpriseLicenseInfo } from "./EnterpriseAuditPanel";
import { IconCloud } from "../Icons";

export interface PlanSpec {
  id: "free" | "pro" | "team" | "enterprise";
  name: string;
  tagline: string;
  monthly_cents: number;
  per_seat: boolean;
  max_vaults: number;
  max_members: number;
  quota_bytes: number;
  offbox_backups: boolean;
  dedicated_option: boolean;
}

export interface AccountPlanInfo {
  user_id: number;
  plan: "free" | "pro" | "team" | "enterprise";
  seats: number;
  quota_bytes: number;
  max_vaults: number;
  max_members: number;
  billing_email: string;
  updated_at: string;
}

export interface PlansPayload {
  enforce_plans: boolean;
  enforce_plans_forced: boolean;
  sso_only?: boolean;
  stripe_billing: boolean;
  stripe_checkout?: boolean;
  has_customer_portal?: boolean;
  email_enabled?: boolean;
  s3_backups: boolean;
  vaults_used: number;
  storage_used_bytes?: number;
  enterprise_license?: EnterpriseLicenseInfo;
  account_plan: AccountPlanInfo;
  plans: PlanSpec[];
  user_plans?: AccountPlanInfo[];
}

export function formatBytesGiB(bytes: number): string {
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(0)} TiB`;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(0)} GiB`;
  return `${Math.round(bytes / (1024 * 1024))} MiB`;
}

export function formatPlanPrice(sp: PlanSpec): string {
  if (sp.id === "enterprise") return "Custom";
  if (sp.monthly_cents <= 0) return "$0";
  const dollars = (sp.monthly_cents / 100).toFixed(0);
  return sp.per_seat ? `$${dollars}/seat/mo` : `$${dollars}/mo`;
}

export interface PlansBillingPanelProps {
  plansData: PlansPayload | null;
  isAdmin: boolean;
  users: { id: number; username: string }[];
  billingBusy: string;
  offboxBusy: boolean;
  planSeatDraft: Record<number, string>;
  onOpenBillingPortal: () => void;
  onStartCheckout: (plan: "pro" | "team", seats: number) => void;
  onToggleEnforcePlans: (enforce: boolean) => void;
  onRunOffboxBackup: () => void;
  onAssignUserPlan: (userId: number, plan: string, seats: string) => void;
  onChangeSeatDraft: (userId: number, value: string) => void;
}

export function PlansBillingPanel(props: PlansBillingPanelProps) {
  return (
    <Show
      when={props.plansData}
      fallback={<div class="muted" style="padding: 16px; font-size: 13px">Loading plans…</div>}
    >
      {(pd) => {
        const myPlan = () => pd().account_plan;
        const userPlanById = () => {
          const m = new Map<number, AccountPlanInfo>();
          for (const p of pd().user_plans ?? []) m.set(p.user_id, p);
          return m;
        };
        return (
          <div class="plans-panel">
            <div class="plans-summary-bar">
              <div>
                <div class="plans-current-badge">
                  Current plan: <strong>{myPlan().plan.toUpperCase()}</strong>
                  <Show when={myPlan().seats > 1}>
                    <span> · {myPlan().seats} seats</span>
                  </Show>
                </div>
                <div class="muted" style="font-size: 12px; margin-top: 3px">
                  Vaults owned: <strong>{pd().vaults_used}</strong> /{" "}
                  {myPlan().max_vaults > 0 ? myPlan().max_vaults : "Unlimited"} · Members/vault:{" "}
                  {myPlan().max_members > 0 ? myPlan().max_members : "Unlimited"} · Storage:{" "}
                  <strong>{formatBytesGiB(pd().storage_used_bytes ?? 0)}</strong> /{" "}
                  {formatBytesGiB(myPlan().quota_bytes)}
                </div>
                <Show when={myPlan().quota_bytes > 0}>
                  <div class="storage-bar">
                    <div
                      class="storage-bar-fill"
                      style={`width: ${Math.min(100, Math.round(((pd().storage_used_bytes ?? 0) / myPlan().quota_bytes) * 100))}%`}
                    />
                  </div>
                </Show>
              </div>
              <div class="plans-status-pills">
                <Show when={pd().has_customer_portal}>
                  <button
                    type="button"
                    class="btn compact primary"
                    disabled={props.billingBusy === "portal"}
                    onClick={() => props.onOpenBillingPortal()}
                  >
                    {props.billingBusy === "portal" ? "Opening…" : "Manage Billing ↗"}
                  </button>
                </Show>
                <span class={pd().enforce_plans ? "plans-pill is-on" : "plans-pill"}>
                  {pd().enforce_plans ? "Quotas Enforced" : "Self-Host (Unrestricted)"}
                </span>
                <span class={pd().stripe_billing ? "plans-pill is-on" : "plans-pill"}>
                  {pd().stripe_billing ? "Stripe Active" : "Stripe Off"}
                </span>
                <span class={pd().s3_backups ? "plans-pill is-on" : "plans-pill"}>
                  {pd().s3_backups ? "R2/S3 Backups On" : "Local Backups Only"}
                </span>
              </div>
            </div>

            <div class="plans-tier-grid">
              <For each={pd().plans}>
                {(sp) => (
                  <div class={myPlan().plan === sp.id ? "plan-tier-card is-current" : "plan-tier-card"}>
                    <div class="plan-tier-head">
                      <strong>{sp.name}</strong>
                      <span class="plan-tier-price">{formatPlanPrice(sp)}</span>
                    </div>
                    <div class="muted" style="font-size: 11.5px; min-height: 30px">{sp.tagline}</div>
                    <ul class="plan-tier-list">
                      <li>{sp.max_vaults > 0 ? `Up to ${sp.max_vaults} vaults` : "Unlimited vaults"}</li>
                      <li>{sp.max_members > 0 ? `Up to ${sp.max_members} members / vault` : "Unlimited team seats"}</li>
                      <li>{formatBytesGiB(sp.quota_bytes)} storage quota</li>
                      <li>{sp.offbox_backups ? "Nightly S3 / R2 off-box backups" : "Local daily backups"}</li>
                      <Show when={sp.dedicated_option}>
                        <li>Dedicated tenant container &amp; custom domain</li>
                      </Show>
                    </ul>
                    <Show when={sp.id !== myPlan().plan && (sp.id === "pro" || sp.id === "team")}>
                      <div style="margin-top: 8px">
                        <button
                          type="button"
                          class="btn compact primary"
                          style="width: 100%; justify-content: center"
                          disabled={!pd().stripe_checkout || props.billingBusy === sp.id}
                          title={
                            pd().stripe_checkout
                              ? `Upgrade to ${sp.name} via Stripe Checkout`
                              : "Configure TRACKR_STRIPE_SECRET_KEY & price IDs on the server to enable self-serve checkout"
                          }
                          onClick={() =>
                            props.onStartCheckout(sp.id as "pro" | "team", sp.id === "team" ? 5 : 1)
                          }
                        >
                          {props.billingBusy === sp.id
                            ? "Redirecting…"
                            : pd().stripe_checkout
                              ? `Upgrade to ${sp.name} →`
                              : `${sp.name} (Checkout off)`}
                        </button>
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </div>

            <Show when={props.isAdmin}>
              <div class="accounts-section-title" style="margin-top: 14px">
                Cloud Host Controls
              </div>
              <div class="plans-admin-controls">
                <label class="accounts-flag-label" style="cursor: pointer">
                  <input
                    type="checkbox"
                    checked={pd().enforce_plans}
                    disabled={pd().enforce_plans_forced}
                    onChange={(e) => props.onToggleEnforcePlans(e.currentTarget.checked)}
                  />
                  <span>
                    Enforce plan vault &amp; member limits (HTTP 402 on over-quota)
                    <Show when={pd().enforce_plans_forced}>
                      <span class="muted"> (forced by TRACKR_ENFORCE_PLANS=1)</span>
                    </Show>
                  </span>
                </label>
                <button
                  type="button"
                  class="btn compact"
                  disabled={props.offboxBusy}
                  onClick={() => props.onRunOffboxBackup()}
                >
                  {props.offboxBusy ? "Uploading…" : <><IconCloud size={13} /> Backup All Vaults to S3/R2</>}
                </button>
              </div>

              <div class="accounts-section-title" style="margin-top: 14px">
                Account Plans &amp; Seats ({props.users.length})
              </div>
              <table class="data-table accounts-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Plan</th>
                    <th>Seats</th>
                    <th>Limits</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={props.users}>
                    {(u) => {
                      const ap = () => userPlanById().get(u.id);
                      const curPlan = () => ap()?.plan ?? "free";
                      const curSeats = () => props.planSeatDraft[u.id] ?? String(ap()?.seats ?? 1);
                      return (
                        <tr data-plan-user={u.username}>
                          <td class="accounts-name">{u.username}</td>
                          <td>
                            <select
                              class="input compact"
                              value={curPlan()}
                              onChange={(e) => props.onAssignUserPlan(u.id, e.currentTarget.value, curSeats())}
                            >
                              <option value="free">Free ($0)</option>
                              <option value="pro">Pro ($8/mo)</option>
                              <option value="team">Team ($15/seat)</option>
                              <option value="enterprise">Enterprise (Custom)</option>
                            </select>
                          </td>
                          <td>
                            <input
                              type="number"
                              min="1"
                              max="500"
                              class="input compact"
                              style="width: 68px"
                              value={curSeats()}
                              onInput={(e) => props.onChangeSeatDraft(u.id, e.currentTarget.value)}
                              onBlur={() => props.onAssignUserPlan(u.id, curPlan(), curSeats())}
                            />
                          </td>
                          <td class="muted" style="font-size: 11.5px">
                            {(ap()?.max_vaults ?? 2) > 0 ? `${ap()?.max_vaults ?? 2}v` : "∞v"} ·{" "}
                            {(ap()?.max_members ?? 3) > 0 ? `${ap()?.max_members ?? 3}m` : "∞m"} ·{" "}
                            {formatBytesGiB(ap()?.quota_bytes ?? 524288000)}
                          </td>
                        </tr>
                      );
                    }}
                  </For>
                </tbody>
              </table>
            </Show>
          </div>
        );
      }}
    </Show>
  );
}
