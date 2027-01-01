// Teams / Organizations management panel inside ServerAccountsModal:
// create teams, manage team members & seats, attach vaults (inheriting access
// for all team members), and generate/email team invite links.

import { createSignal, For, onSettled, Show } from "solid-js";
import { foreignBearerFor, serverCall, type ServerVault } from "../servers";
import { IconLink, IconMail, IconX } from "../Icons";
import { ConfirmModal } from "./ConfirmModal";

export interface TeamOrgSummary {
  id: number;
  slug: string;
  name: string;
  plan: string;
  seats: number;
  sso_only: boolean;
  role: string;
  member_count: number;
  created_at: string;
  vaults: string[];
}

export interface TeamOrgMember {
  user_id: number;
  username: string;
  role: "owner" | "admin" | "member";
  created_at: string;
}

export interface TeamsOrgsPanelProps {
  origin: string;
  isAdmin: boolean;
  vaults: ServerVault[];
  emailEnabled: boolean;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}

export function TeamsOrgsPanel(props: TeamsOrgsPanelProps) {
  const [orgs, setOrgs] = createSignal<TeamOrgSummary[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [selectedSlug, setSelectedSlug] = createSignal("");
  const [members, setMembers] = createSignal<TeamOrgMember[]>([]);
  const [selectedOrg, setSelectedOrg] = createSignal<TeamOrgSummary | null>(null);

  const [newName, setNewName] = createSignal("");
  const [creating, setCreating] = createSignal(false);

  const [addMemberName, setAddMemberName] = createSignal("");
  const [addMemberRole, setAddMemberRole] = createSignal<"member" | "admin" | "owner">("member");
  const [attachVaultName, setAttachVaultName] = createSignal("");
  const [inviteEmail, setInviteEmail] = createSignal("");
  const [lastInviteUrl, setLastInviteUrl] = createSignal("");
  const [pendingDeleteOrg, setPendingDeleteOrg] = createSignal<TeamOrgSummary | null>(null);

  const call = <T,>(method: string, path: string, body?: unknown) =>
    serverCall<T>(props.origin, method, path, { token: foreignBearerFor(props.origin) || undefined, body });

  async function refreshOrgs(pickSlug?: string) {
    setLoading(true);
    try {
      const res = await call<{ orgs: TeamOrgSummary[] }>("GET", "/api/v1/orgs");
      const list = res.orgs ?? [];
      setOrgs(list);
      const target = pickSlug || selectedSlug() || list[0]?.slug || "";
      if (target && list.some((o) => o.slug === target)) {
        await selectOrg(target);
      } else {
        setSelectedSlug("");
        setSelectedOrg(null);
        setMembers([]);
      }
    } catch (e) {
      props.onError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  async function selectOrg(slug: string) {
    setSelectedSlug(slug);
    setLastInviteUrl("");
    try {
      const res = await call<{ org: TeamOrgSummary; members: TeamOrgMember[] }>(
        "GET",
        `/api/v1/orgs/${encodeURIComponent(slug)}`,
      );
      setSelectedOrg(res.org);
      setMembers(res.members ?? []);
    } catch (e) {
      props.onError(e instanceof Error ? e.message : String(e));
    }
  }

  onSettled(() => {
    void refreshOrgs();
  });

  async function createOrg(e: Event) {
    e.preventDefault();
    const name = newName().trim();
    if (!name || creating()) return;
    setCreating(true);
    try {
      const res = await call<{ org: TeamOrgSummary }>("POST", "/api/v1/orgs", { name });
      setNewName("");
      props.onNotice(`Created team "${res.org.name}".`);
      await refreshOrgs(res.org.slug);
    } catch (err) {
      props.onError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  }

  async function addMember(e: Event) {
    e.preventDefault();
    const org = selectedOrg();
    const username = addMemberName().trim();
    if (!org || !username) return;
    try {
      await call("POST", `/api/v1/orgs/${encodeURIComponent(org.slug)}/members`, {
        username,
        role: addMemberRole(),
      });
      setAddMemberName("");
      props.onNotice(`Added ${username} to ${org.name}.`);
      await refreshOrgs(org.slug);
    } catch (err) {
      props.onError(err instanceof Error ? err.message : String(err));
    }
  }

  async function removeMember(m: TeamOrgMember) {
    const org = selectedOrg();
    if (!org) return;
    try {
      await call("DELETE", `/api/v1/orgs/${encodeURIComponent(org.slug)}/members/${m.user_id}`);
      props.onNotice(`Removed ${m.username} from ${org.name}.`);
      await refreshOrgs(org.slug);
    } catch (err) {
      props.onError(err instanceof Error ? err.message : String(err));
    }
  }

  async function attachVault(e: Event) {
    e.preventDefault();
    const org = selectedOrg();
    const vault = attachVaultName().trim();
    if (!org || !vault) return;
    try {
      await call("POST", `/api/v1/orgs/${encodeURIComponent(org.slug)}/vaults`, { vault });
      setAttachVaultName("");
      props.onNotice(`Attached vault "${vault}" to ${org.name} — all team members now have access.`);
      await refreshOrgs(org.slug);
    } catch (err) {
      props.onError(err instanceof Error ? err.message : String(err));
    }
  }

  async function detachVault(vault: string) {
    const org = selectedOrg();
    if (!org) return;
    try {
      await call(
        "DELETE",
        `/api/v1/orgs/${encodeURIComponent(org.slug)}/vaults/${encodeURIComponent(vault)}`,
      );
      props.onNotice(`Detached vault "${vault}" from ${org.name}.`);
      await refreshOrgs(org.slug);
    } catch (err) {
      props.onError(err instanceof Error ? err.message : String(err));
    }
  }

  async function createTeamInvite(e: Event) {
    e.preventDefault();
    const org = selectedOrg();
    if (!org) return;
    try {
      const email = inviteEmail().trim();
      const res = await call<{ code: string; invite_url: string; emailed: boolean }>(
        "POST",
        `/api/v1/orgs/${encodeURIComponent(org.slug)}/invites`,
        {
          email,
          max_uses: email ? 1 : 10,
        },
      );
      setInviteEmail("");
      setLastInviteUrl(res.invite_url);
      void navigator.clipboard?.writeText(res.invite_url).catch(() => undefined);
      props.onNotice(
        res.emailed
          ? `Sent team invite email to ${email} (link also copied).`
          : `Created team invite link and copied to clipboard.`,
      );
    } catch (err) {
      props.onError(err instanceof Error ? err.message : String(err));
    }
  }

  function requestDeleteOrg(org: TeamOrgSummary) {
    setPendingDeleteOrg(org);
  }

  async function confirmDeleteOrg(org: TeamOrgSummary) {
    setPendingDeleteOrg(null);
    try {
      await call("DELETE", `/api/v1/orgs/${encodeURIComponent(org.slug)}`);
      props.onNotice(`Deleted team "${org.name}".`);
      setSelectedSlug("");
      await refreshOrgs();
    } catch (err) {
      props.onError(err instanceof Error ? err.message : String(err));
    }
  }

  const canManageSelected = () => {
    const o = selectedOrg();
    return Boolean(o && (props.isAdmin || o.role === "owner" || o.role === "admin"));
  };

  const unattachedVaults = () => {
    const attached = new Set(selectedOrg()?.vaults ?? []);
    return props.vaults.filter((v) => !attached.has(v.name));
  };

  return (
    <div style="display: flex; flex-direction: column; gap: 12px">
      <form class="accounts-form" onSubmit={(e) => void createOrg(e)}>
        <input
          class="input compact"
          placeholder="New team / organization name (e.g. Acme Studio)"
          value={newName()}
          onInput={(e) => setNewName(e.currentTarget.value)}
        />
        <button type="submit" class="btn compact primary" disabled={!newName().trim() || creating()}>
          {creating() ? "Creating…" : "+ Create team"}
        </button>
      </form>

      <Show
        when={!loading() && orgs().length > 0}
        fallback={
          <div class="muted" style="font-size: 12.5px; padding: 8px 0">
            {loading()
              ? "Loading teams…"
              : "No teams yet. Create a team to share vaults across members and manage seats."}
          </div>
        }
      >
        <div class="row" style="gap: 6px; flex-wrap: wrap">
          <For each={orgs()}>
            {(o) => (
              <button
                type="button"
                class={selectedSlug() === o.slug ? "btn compact primary" : "btn compact"}
                onClick={() => void selectOrg(o.slug)}
              >
                {o.name} ({o.member_count}/{o.seats} seats)
              </button>
            )}
          </For>
        </div>

        <Show when={selectedOrg()}>
          {(org) => (
            <div class="surface-card">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap">
                <div>
                  <div style="font-weight: 600; font-size: 13.5px">{org().name}</div>
                  <div class="muted" style="font-size: 11.5px">
                    Slug: <code>{org().slug}</code> · {org().member_count} / {org().seats} seats · Your role:{" "}
                    <strong>{org().role || "admin"}</strong>
                  </div>
                </div>
                <Show when={canManageSelected()}>
                  <button
                    type="button"
                    class="btn compact"
                    onClick={() => requestDeleteOrg(org())}
                  >
                    Delete team
                  </button>
                </Show>
              </div>

              <div>
                <div class="accounts-section-title" style="margin-top: 0">
                  Team Vaults ({org().vaults.length})
                </div>
                <div class="muted" style="font-size: 11.5px; margin-bottom: 6px">
                  Vaults attached to this team are automatically shared with every team member.
                </div>
                <div class="row" style="gap: 6px; flex-wrap: wrap; margin-bottom: 6px">
                  <For
                    each={org().vaults}
                    fallback={<span class="muted" style="font-size: 12px">No vaults attached yet.</span>}
                  >
                    {(v) => (
                      <span class="subtle-tag" style="display: inline-flex; align-items: center; gap: 5px">
                        <span>{v}</span>
                        <Show when={canManageSelected()}>
                          <button
                            type="button"
                            class="icon-btn"
                            style="font-size: 11px; padding: 0 2px"
                            title="Detach vault"
                            onClick={() => void detachVault(v)}
                          ><IconX size={14} /></button>
                        </Show>
                      </span>
                    )}
                  </For>
                </div>
                <Show when={canManageSelected() && unattachedVaults().length > 0}>
                  <form class="accounts-form" onSubmit={(e) => void attachVault(e)}>
                    <select
                      class="input compact"
                      value={attachVaultName()}
                      onChange={(e) => setAttachVaultName(e.currentTarget.value)}
                    >
                      <option value="">Attach a vault to this team…</option>
                      <For each={unattachedVaults()}>
                        {(v) => <option value={v.name}>{v.title} ({v.name})</option>}
                      </For>
                    </select>
                    <button type="submit" class="btn compact" disabled={!attachVaultName()}>
                      Attach
                    </button>
                  </form>
                </Show>
              </div>

              <div>
                <div class="accounts-section-title" style="margin-top: 0">
                  Team Members ({members().length})
                </div>
                <table class="data-table accounts-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Role</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    <For each={members()}>
                      {(m) => (
                        <tr>
                          <td class="accounts-name">{m.username}</td>
                          <td class="muted" style="font-size: 12px">{m.role}</td>
                          <td class="accounts-actions">
                            <Show when={canManageSelected() && m.role !== "owner"}>
                              <button
                                type="button"
                                class="vault-link"
                                onClick={() => void removeMember(m)}
                              >
                                Remove
                              </button>
                            </Show>
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
                <Show when={canManageSelected()}>
                  <form class="accounts-form" style="margin-top: 6px" onSubmit={(e) => void addMember(e)}>
                    <input
                      class="input compact"
                      placeholder="Existing username"
                      value={addMemberName()}
                      onInput={(e) => setAddMemberName(e.currentTarget.value)}
                    />
                    <select
                      class="input compact"
                      style="max-width: 110px"
                      value={addMemberRole()}
                      onChange={(e) => setAddMemberRole(e.currentTarget.value as "member" | "admin" | "owner")}
                    >
                      <option value="member">Member</option>
                      <option value="admin">Admin</option>
                      <option value="owner">Owner</option>
                    </select>
                    <button type="submit" class="btn compact primary" disabled={!addMemberName().trim()}>
                      Add
                    </button>
                  </form>
                </Show>
              </div>

              <Show when={canManageSelected()}>
                <div>
                  <div class="accounts-section-title" style="margin-top: 0">
                    Invite New Teammate
                  </div>
                  <form class="accounts-form" onSubmit={(e) => void createTeamInvite(e)}>
                    <input
                      class="input compact"
                      type="email"
                      placeholder={
                        props.emailEnabled
                          ? "Teammate email (optional — emails link automatically)"
                          : "Optional email (generates shareable invite link)"
                      }
                      value={inviteEmail()}
                      onInput={(e) => setInviteEmail(e.currentTarget.value)}
                    />
                    <button type="submit" class="btn compact">
                      {inviteEmail().trim() && props.emailEnabled ? <><IconMail size={13} /> Send invite</> : <><IconLink size={13} /> Copy invite link</>}
                    </button>
                  </form>
                  <Show when={lastInviteUrl()}>
                    <div class="muted" style="font-size: 11px; margin-top: 4px; word-break: break-all">
                      Invite link: <code>{lastInviteUrl()}</code>
                    </div>
                  </Show>
                </div>
              </Show>
            </div>
          )}
        </Show>
      </Show>
      <Show when={pendingDeleteOrg()}>
        {(org) => (
          <ConfirmModal
            title={`Delete team "${org().name}"?`}
            message="Team membership and invite links will be removed. Vaults attached to this team will NOT be deleted."
            confirmLabel="Delete team"
            danger
            onCancel={() => setPendingDeleteOrg(null)}
            onConfirm={() => void confirmDeleteOrg(org())}
          />
        )}
      </Show>
    </div>
  );
}
