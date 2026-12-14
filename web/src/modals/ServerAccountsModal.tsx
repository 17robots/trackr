// Accounts on the server this page came from: the admin's users table and a
// vault owner's members list. Both only call the server's account routes
// (/api/v1/users..., /api/v1/vaults/NAME/members...), signed in by cookie.

import { For, Show, createSignal, onSettled } from "solid-js";
import {
  foreignBearerFor,
  isForeignUrl,
  oauthStartUrl,
  saveServerToken,
  serverCall,
  type PublicAuthProvider,
  type ServerUser,
  type ServerVault,
} from "../servers";

import { TeamsOrgsPanel } from "./TeamsOrgsPanel";
import { EnterpriseAuditPanel, type EnterpriseLicenseInfo } from "./EnterpriseAuditPanel";

export type AccountsTab = "vaults" | "users" | "members" | "invites" | "teams" | "plans" | "enterprise" | "account";

interface AdminAuthProvider {
  id: string;
  label: string;
  kind: string;
  issuer: string;
  client_id: string;
  has_secret: boolean;
  authorize_url: string;
  token_url: string;
  userinfo_url: string;
  scopes: string;
  enabled: boolean;
  allow_linking: boolean;
}

interface LinkedIdentity {
  id: number;
  provider: string;
  email: string;
  display_name: string;
  created_at: string;
}

interface PlanSpec {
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

interface AccountPlanInfo {
  user_id: number;
  plan: "free" | "pro" | "team" | "enterprise";
  seats: number;
  quota_bytes: number;
  max_vaults: number;
  max_members: number;
  billing_email: string;
  updated_at: string;
}

interface PlansPayload {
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

function formatBytesGiB(bytes: number): string {
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(0)} TiB`;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(0)} GiB`;
  return `${Math.round(bytes / (1024 * 1024))} MiB`;
}

function formatPlanPrice(sp: PlanSpec): string {
  if (sp.id === "enterprise") return "Custom";
  if (sp.monthly_cents <= 0) return "$0";
  const dollars = (sp.monthly_cents / 100).toFixed(0);
  return sp.per_seat ? `$${dollars}/seat/mo` : `$${dollars}/mo`;
}

interface ServerApiKey {
  name: string;
  created_at: string;
}

interface ServerSession {
  id: string;
  created_at: string;
  current: boolean;
}

interface SyncedDevice {
  device: number;
  name: string;
  created_at: string;
  last_seen: string;
  revoked: boolean;
}

interface ServerInvite {
  code: string;
  vault: string;
  role: string;
  can_create_vaults: boolean;
  max_uses: number;
  uses: number;
  created_at: string;
}

export interface ServerAccountsModalProps {
  origin: string;
  vault: { name: string; title: string };
  isAdmin: boolean;
  initialTab: AccountsTab;
  onClose: () => void;
  onSignedOut?: () => void;
  onOpenVault?: (vaultUrl: string) => void;
}

interface Member {
  user_id: number;
  username: string;
  role: string;
}

const ROLES = ["owner", "editor", "viewer"] as const;
type UserFlag = "is_admin" | "can_create_vaults" | "mcp_allowed" | "disabled";
const FLAGS: { key: UserFlag; label: string; title: string }[] = [
  { key: "is_admin", label: "Admin", title: "Manages accounts and sees every vault" },
  { key: "can_create_vaults", label: "New vaults", title: "May create vaults" },
  { key: "mcp_allowed", label: "MCP", title: "May make API keys for MCP and scripts" },
  { key: "disabled", label: "Disabled", title: "Can't sign in" },
];

export function ServerAccountsModal(props: ServerAccountsModalProps) {
  const canMembers = () => props.vault.name.length > 0;
  const [tab, setTab] = createSignal<AccountsTab>(
    (props.initialTab === "users" || props.initialTab === "invites" || props.initialTab === "vaults") && !props.isAdmin
      ? canMembers()
        ? "members"
        : "account"
      : props.initialTab,
  );
  const [userSearch, setUserSearch] = createSignal("");
  const [vaultSearch, setVaultSearch] = createSignal("");
  const [newVaultTitle, setNewVaultTitle] = createSignal("");
  const [expandedVaultName, setExpandedVaultName] = createSignal<string | null>(null);
  const [vaultMembersMap, setVaultMembersMap] = createSignal<Record<string, Member[]>>({});
  const [vaultMemberDraft, setVaultMemberDraft] = createSignal<Record<string, { username: string; role: string }>>({});
  const [renamingVaultName, setRenamingVaultName] = createSignal<string | null>(null);
  const [renameVaultTitle, setRenameVaultTitle] = createSignal("");
  const [confirmArchiveVault, setConfirmArchiveVault] = createSignal<string | null>(null);
  const [me, setMe] = createSignal<ServerUser | null>(null);
  const [sessions, setSessions] = createSignal<ServerSession[]>([]);
  const [devices, setDevices] = createSignal<SyncedDevice[]>([]);
  const [apiKeys, setApiKeys] = createSignal<ServerApiKey[]>([]);
  const [newKeyName, setNewKeyName] = createSignal("");
  const [createdKey, setCreatedKey] = createSignal<{ name: string; key: string } | null>(null);
  const [curPassword, setCurPassword] = createSignal("");
  const [nextPassword, setNextPassword] = createSignal("");
  const [accountEmailDraft, setAccountEmailDraft] = createSignal("");
  const [accountEmailTouched, setAccountEmailTouched] = createSignal(false);
  const [users, setUsers] = createSignal<ServerUser[]>([]);
  const [members, setMembers] = createSignal<Member[]>([]);
  const [serverVaults, setServerVaults] = createSignal<ServerVault[]>([]);
  const [invites, setInvites] = createSignal<ServerInvite[]>([]);
  const [allowSignup, setAllowSignup] = createSignal(false);
  const [allowSignupForced, setAllowSignupForced] = createSignal(false);
  const [plansData, setPlansData] = createSignal<PlansPayload | null>(null);
  const [offboxBusy, setOffboxBusy] = createSignal(false);
  const [planSeatDraft, setPlanSeatDraft] = createSignal<Record<number, string>>({});
  const [inviteVault, setInviteVault] = createSignal("");
  const [inviteRole, setInviteRole] = createSignal("editor");
  const [inviteUses, setInviteUses] = createSignal("1");
  const [inviteCanCreate, setInviteCanCreate] = createSignal(true);
  const [error, setError] = createSignal("");
  const [newUser, setNewUser] = createSignal("");
  const [newPassword, setNewPassword] = createSignal("");
  const [newCanCreate, setNewCanCreate] = createSignal(false);
  const [resetId, setResetId] = createSignal<number | null>(null);
  const [resetPassword, setResetPassword] = createSignal("");
  const [memberName, setMemberName] = createSignal("");
  const [memberRole, setMemberRole] = createSignal<string>("editor");
  const [notice, setNotice] = createSignal("");
  const [linkedIdentities, setLinkedIdentities] = createSignal<LinkedIdentity[]>([]);
  const [publicProviders, setPublicProviders] = createSignal<PublicAuthProvider[]>([]);
  const [adminProviders, setAdminProviders] = createSignal<AdminAuthProvider[]>([]);
  const [provFormOpen, setProvFormOpen] = createSignal(false);
  const [provId, setProvId] = createSignal("trackr");
  const [provLabel, setProvLabel] = createSignal("Trackr Account");
  const [provKind, setProvKind] = createSignal("trackr");
  const [provIssuer, setProvIssuer] = createSignal("https://cloud.trackr.app");
  const [provClientId, setProvClientId] = createSignal("");
  const [provClientSecret, setProvClientSecret] = createSignal("");
  const [provEnabled, setProvEnabled] = createSignal(true);
  const [provAllowLinking, setProvAllowLinking] = createSignal(true);

  const call = <T,>(method: string, path: string, body?: unknown) =>
    serverCall<T>(props.origin, method, path, { token: foreignBearerFor(props.origin) || undefined, body });
  const membersPath = () => `/api/v1/vaults/${encodeURIComponent(props.vault.name)}/members`;

  /** Runs fn, showing its failure; true when it worked. */
  async function attempt(fn: () => Promise<unknown>): Promise<boolean> {
    setError("");
    setNotice("");
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  const loadMe = () =>
    attempt(async () => {
      const [res, sessRes, idRes, pubProvRes] = await Promise.all([
        call<{ user: ServerUser }>("GET", "/api/v1/auth/me"),
        call<{ sessions: ServerSession[] }>("GET", "/api/v1/auth/sessions").catch(() => ({ sessions: [] })),
        call<{ identities: LinkedIdentity[] }>("GET", "/api/v1/auth/identities").catch(() => ({ identities: [] })),
        call<{ providers: PublicAuthProvider[] }>("GET", "/api/v1/auth/providers").catch(() => ({ providers: [] })),
      ]);
      setMe(res.user);
      setSessions(sessRes.sessions ?? []);
      setLinkedIdentities(idRes.identities ?? []);
      setPublicProviders(pubProvRes.providers ?? []);
      if (res.user?.mcp_allowed) {
        const k = await call<{ keys: ServerApiKey[] }>("GET", "/api/v1/auth/keys").catch(() => ({ keys: [] }));
        setApiKeys(k.keys ?? []);
      } else {
        setApiKeys([]);
      }
    });
  const loadUsers = () =>
    attempt(async () => {
      if (!props.isAdmin) return;
      setUsers((await call<{ users: ServerUser[] }>("GET", "/api/v1/users")).users);
    });
  const loadInvites = () =>
    attempt(async () => {
      if (!props.isAdmin) return;
      const [invRes, vRes, apRes] = await Promise.all([
        call<{ allow_signup: boolean; allow_signup_forced?: boolean; invites: ServerInvite[] }>("GET", "/api/v1/invites"),
        call<{ vaults: ServerVault[] }>("GET", "/api/v1/vaults").catch(() => ({ vaults: [] })),
        call<{ providers: AdminAuthProvider[] }>("GET", "/api/v1/server/auth-providers").catch(() => ({ providers: [] })),
      ]);
      setAllowSignup(!!invRes.allow_signup);
      setAllowSignupForced(!!invRes.allow_signup_forced);
      setInvites(invRes.invites ?? []);
      setServerVaults(vRes.vaults ?? []);
      setAdminProviders(apRes.providers ?? []);
    });

  async function saveAuthProvider(e: Event) {
    e.preventDefault();
    const ok = await attempt(async () => {
      await call("POST", "/api/v1/server/auth-providers", {
        id: provId().trim(),
        label: provLabel().trim(),
        kind: provKind().trim(),
        issuer: provIssuer().trim(),
        client_id: provClientId().trim(),
        client_secret: provClientSecret().trim(),
        enabled: provEnabled(),
        allow_linking: provAllowLinking(),
      });
    });
    if (ok) {
      setProvClientSecret("");
      setProvFormOpen(false);
      await loadInvites();
      await loadMe();
      setNotice(`Saved sign-in provider "${provLabel().trim() || provId().trim()}".`);
    }
  }

  async function removeAuthProvider(id: string) {
    const ok = await attempt(async () => {
      await call("DELETE", `/api/v1/server/auth-providers/${encodeURIComponent(id)}`);
    });
    if (ok) {
      await loadInvites();
      await loadMe();
      setNotice(`Removed sign-in provider "${id}".`);
    }
  }

  async function unlinkIdentity(provider: string) {
    const ok = await attempt(async () => {
      await call("DELETE", `/api/v1/auth/identities/${encodeURIComponent(provider)}`);
    });
    if (ok) {
      await loadMe();
      setNotice(`Unlinked "${provider}" sign-in.`);
    }
  }
  const loadMembers = () =>
    attempt(async () => {
      if (!canMembers()) return;
      const [mRes, sRes] = await Promise.all([
        call<{ members: Member[] }>("GET", membersPath()),
        call<{ devices?: SyncedDevice[] }>("GET", `/v/${encodeURIComponent(props.vault.name)}/api/v1/sync/status`).catch(() => ({
          devices: [],
        })),
      ]);
      setMembers(mRes.members);
      setDevices(sRes.devices ?? []);
    });

  const loadVaults = () =>
    attempt(async () => {
      const vRes = await call<{ vaults: ServerVault[] }>("GET", "/api/v1/vaults").catch(() => ({ vaults: [] }));
      setServerVaults(vRes.vaults ?? []);
    });
  const loadVaultMembers = (vaultName: string) =>
    attempt(async () => {
      const res = await call<{ members: Member[] }>(
        "GET",
        `/api/v1/vaults/${encodeURIComponent(vaultName)}/members`,
      );
      setVaultMembersMap((prev) => ({ ...prev, [vaultName]: res.members ?? [] }));
    });
  const createServerVault = (e: Event) => {
    e.preventDefault();
    const title = newVaultTitle().trim();
    if (!title) return;
    void attempt(async () => {
      await call("POST", "/api/v1/vaults", { name: title });
      setNewVaultTitle("");
      setNotice(`Created vault "${title}".`);
      await loadVaults();
    });
  };
  const submitRenameVault = (vaultName: string) => {
    const title = renameVaultTitle().trim();
    if (!title) return;
    void attempt(async () => {
      await call("PATCH", `/api/v1/vaults/${encodeURIComponent(vaultName)}`, { title });
      setRenamingVaultName(null);
      setRenameVaultTitle("");
      setNotice(`Renamed vault to "${title}".`);
      await loadVaults();
    });
  };
  const archiveServerVault = (vaultName: string) =>
    attempt(async () => {
      await call("DELETE", `/api/v1/vaults/${encodeURIComponent(vaultName)}`);
      setConfirmArchiveVault(null);
      if (expandedVaultName() === vaultName) setExpandedVaultName(null);
      if (vaultName === props.vault.name) {
        window.location.href = `${props.origin}/`;
        return;
      }
      setNotice(`Archived vault "${vaultName}".`);
      await loadVaults();
    });
  const putVaultMember = (vaultName: string, username: string, role: string) =>
    attempt(async () => {
      const res = await call<{ members: Member[] }>(
        "PUT",
        `/api/v1/vaults/${encodeURIComponent(vaultName)}/members`,
        { username, role },
      );
      setVaultMembersMap((prev) => ({ ...prev, [vaultName]: res.members ?? [] }));
      if (vaultName === props.vault.name) setMembers(res.members ?? []);
    });
  const removeVaultMember = (vaultName: string, userId: number) =>
    attempt(async () => {
      const res = await call<{ members: Member[] }>(
        "DELETE",
        `/api/v1/vaults/${encodeURIComponent(vaultName)}/members/${userId}`,
      );
      setVaultMembersMap((prev) => ({ ...prev, [vaultName]: res.members ?? [] }));
      if (vaultName === props.vault.name) setMembers(res.members ?? []);
    });

  const filteredUsers = () => {
    const q = userSearch().trim().toLowerCase();
    if (!q) return users();
    return users().filter((u) => u.username.toLowerCase().includes(q));
  };
  const filteredVaults = () => {
    const q = vaultSearch().trim().toLowerCase();
    if (!q) return serverVaults();
    return serverVaults().filter(
      (v) => v.title.toLowerCase().includes(q) || v.name.toLowerCase().includes(q),
    );
  };

  const loadPlans = () =>
    call<PlansPayload>("GET", "/api/v1/plans")
      .then((r) => {
        setPlansData(r);
        if (!accountEmailTouched()) setAccountEmailDraft(r.account_plan?.billing_email ?? "");
      })
      .catch(() => {});

  const saveAccountEmail = (e: Event) => {
    e.preventDefault();
    void attempt(async () => {
      const email = accountEmailDraft().trim();
      await call("PATCH", "/api/v1/auth/email", { email });
      setAccountEmailTouched(false);
      setNotice(email ? `Saved account email (${email}) for password resets & billing.` : "Cleared account email.");
      await loadPlans();
    });
  };

  const toggleEnforcePlans = (next: boolean) =>
    attempt(async () => {
      await call("PATCH", "/api/v1/server/settings", { enforce_plans: next });
      setNotice(next ? "Plan quotas enabled for vaults & members." : "Plan quotas disabled (unrestricted self-host mode).");
      await loadPlans();
    });

  const toggleSsoOnly = (next: boolean) =>
    attempt(async () => {
      await call("PATCH", "/api/v1/server/settings", { sso_only: next });
      setNotice(next ? "Enforced SSO-only sign-in for non-admin users." : "Password sign-in re-enabled.");
      await loadPlans();
    });

  const [billingBusy, setBillingBusy] = createSignal("");
  const startCheckout = (plan: "pro" | "team", seats = 1) =>
    attempt(async () => {
      setBillingBusy(plan);
      try {
        const res = await call<{ url: string }>("POST", "/api/v1/billing/checkout", { plan, seats });
        if (res.url) window.open(res.url, "_blank", "noopener,noreferrer");
      } finally {
        setBillingBusy("");
      }
    });

  const openBillingPortal = () =>
    attempt(async () => {
      setBillingBusy("portal");
      try {
        const res = await call<{ url: string }>("POST", "/api/v1/billing/portal", {});
        if (res.url) window.open(res.url, "_blank", "noopener,noreferrer");
      } finally {
        setBillingBusy("");
      }
    });

  const assignUserPlan = (userId: number, plan: string, seatsRaw?: string) =>
    attempt(async () => {
      const seats = Math.max(1, Number.parseInt(seatsRaw || "1", 10) || 1);
      await call("PATCH", `/api/v1/users/${userId}/plan`, { plan, seats });
      setNotice(`Updated plan to ${plan.toUpperCase()} (${seats} ${seats === 1 ? "seat" : "seats"}).`);
      await loadPlans();
    });

  const runOffboxBackup = () =>
    attempt(async () => {
      setOffboxBusy(true);
      try {
        const res = await call<{ s3_enabled: boolean; uploaded: number; failed: number; date?: string }>(
          "POST",
          "/api/v1/server/backup-offbox",
        );
        if (!res.s3_enabled) {
          setNotice("Off-box S3/R2 backups are not configured (set TRACKR_BACKUP_S3_* env vars).");
        } else {
          setNotice(`Off-box backup complete: ${res.uploaded} uploaded, ${res.failed} failed (${res.date ?? "today"}).`);
        }
      } finally {
        setOffboxBusy(false);
      }
    });

  onSettled(() => {
    void loadMe();
    void loadUsers();
    void loadInvites();
    void loadVaults();
    void loadMembers();
    void loadPlans();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      props.onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const addUser = (e: Event) => {
    e.preventDefault();
    void attempt(async () => {
      await call("POST", "/api/v1/users", {
        username: newUser().trim(),
        password: newPassword(),
        can_create_vaults: newCanCreate(),
      });
      setNotice(`Added ${newUser().trim()}.`);
      setNewUser("");
      setNewPassword("");
      setNewCanCreate(false);
      await loadUsers();
    });
  };

  // A refused change (the last admin) still reloads, so the box shows the truth.
  const setFlag = async (u: ServerUser, key: UserFlag, on: boolean) => {
    await attempt(() => call("PATCH", `/api/v1/users/${u.id}`, { [key]: on }));
    const list = await call<{ users: ServerUser[] }>("GET", "/api/v1/users").catch(() => null);
    if (list) setUsers(list.users);
  };

  const submitReset = (e: Event) => {
    e.preventDefault();
    const id = resetId();
    if (id === null) return;
    void attempt(async () => {
      await call("POST", `/api/v1/users/${id}/password`, { password: resetPassword() });
      setNotice("Password changed; that account is signed out everywhere.");
      setResetId(null);
      setResetPassword("");
    });
  };

  const removeUser = (u: ServerUser) =>
    attempt(async () => {
      await call("DELETE", `/api/v1/users/${u.id}`);
      await loadUsers();
      await loadMembers();
    });

  const putMember = (username: string, role: string) =>
    attempt(async () => {
      setMembers((await call<{ members: Member[] }>("PUT", membersPath(), { username, role })).members);
    });

  const addMember = (e: Event) => {
    e.preventDefault();
    const name = memberName().trim();
    if (!name) return;
    void putMember(name, memberRole()).then((ok) => {
      if (ok) setMemberName("");
    });
  };

  const removeMember = (m: Member) =>
    attempt(async () => {
      setMembers((await call<{ members: Member[] }>("DELETE", `${membersPath()}/${m.user_id}`)).members);
    });

  const toggleOpenSignup = (enabled: boolean) =>
    attempt(async () => {
      const res = await call<{ allow_signup: boolean; allow_signup_forced?: boolean }>("PATCH", "/api/v1/server/settings", {
        allow_signup: enabled,
      });
      setAllowSignup(!!res.allow_signup);
      setAllowSignupForced(!!res.allow_signup_forced);
      setNotice(res.allow_signup ? "Open self-registration enabled." : "Open self-registration disabled.");
    });

  const createInvite = (e: Event) => {
    e.preventDefault();
    void attempt(async () => {
      const created = await call<ServerInvite>("POST", "/api/v1/invites", {
        vault: inviteVault(),
        role: inviteVault() ? inviteRole() : "",
        can_create_vaults: inviteCanCreate(),
        max_uses: Number(inviteUses()) || 0,
      });
      setNotice(`Created invite code ${created.code}.`);
      await loadInvites();
    });
  };

  const revokeInvite = (code: string) =>
    attempt(async () => {
      await call("DELETE", `/api/v1/invites/${encodeURIComponent(code)}`);
      setNotice(`Revoked invite ${code}.`);
      await loadInvites();
    });

  const copyText = (text: string, label: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => setNotice(`Copied ${label}.`),
      () => setNotice(text),
    );
  };

  const changeOwnPassword = (e: Event) => {
    e.preventDefault();
    if (!curPassword() || !nextPassword()) return;
    void attempt(async () => {
      await call("POST", "/api/v1/auth/password", {
        current: curPassword(),
        password: nextPassword(),
      });
      setCurPassword("");
      setNextPassword("");
      if (isForeignUrl(props.origin)) {
        saveServerToken(props.origin, "");
        props.onSignedOut?.();
        setNotice("Password updated. Sign in again to this server with your new password.");
      } else {
        window.location.reload();
      }
    });
  };

  const createKey = (e: Event) => {
    e.preventDefault();
    const name = newKeyName().trim();
    if (!name) return;
    void attempt(async () => {
      const res = await call<{ name: string; key: string }>("POST", "/api/v1/auth/keys", { name });
      setCreatedKey(res);
      setNewKeyName("");
      setNotice(`Created API key "${res.name}". Copy it now — it will not be shown again.`);
      const k = await call<{ keys: ServerApiKey[] }>("GET", "/api/v1/auth/keys");
      setApiKeys(k.keys ?? []);
    });
  };

  const revokeKey = (name: string) =>
    attempt(async () => {
      await call("DELETE", "/api/v1/auth/keys", { name });
      if (createdKey()?.name === name) setCreatedKey(null);
      setNotice(`Revoked API key "${name}".`);
      const k = await call<{ keys: ServerApiKey[] }>("GET", "/api/v1/auth/keys");
      setApiKeys(k.keys ?? []);
    });

  const revokeSession = (s: ServerSession) =>
    attempt(async () => {
      await call("DELETE", `/api/v1/auth/sessions/${encodeURIComponent(s.id)}`);
      if (s.current) {
        if (isForeignUrl(props.origin)) {
          saveServerToken(props.origin, "");
          props.onSignedOut?.();
          props.onClose();
        } else {
          window.location.reload();
        }
        return;
      }
      setNotice("Signed out that session.");
      const sessRes = await call<{ sessions: ServerSession[] }>("GET", "/api/v1/auth/sessions");
      setSessions(sessRes.sessions ?? []);
    });

  const revokeOtherSessions = () =>
    attempt(async () => {
      await call("DELETE", "/api/v1/auth/sessions");
      setNotice("Signed out all other sessions.");
      const sessRes = await call<{ sessions: ServerSession[] }>("GET", "/api/v1/auth/sessions");
      setSessions(sessRes.sessions ?? []);
    });

  const revokeDevice = (d: SyncedDevice) =>
    attempt(async () => {
      await call("DELETE", `/v/${encodeURIComponent(props.vault.name)}/api/v1/sync/devices/${d.device}`);
      setNotice(`Revoked synced device "${d.name}".`);
      await loadMembers();
    });

  return (
    <div class="modal-backdrop" onClick={() => props.onClose()}>
      <div class="modal accounts-modal admin-portal-modal" style="max-width: 860px; width: min(860px, 95vw)" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <div>
            <h3>{props.isAdmin ? "Admin Portal" : "Accounts"}</h3>
            <div class="muted" style="margin-top: 2px; font-size: 12px">
              {props.origin.replace(/^https?:\/\//, "")}
            </div>
          </div>
          <button type="button" class="icon-btn" aria-label="Close" onClick={() => props.onClose()}>
            ×
          </button>
        </div>

        <Show when={props.isAdmin}>
          <div class="admin-stats-strip">
            <button type="button" class="admin-stat-card" onClick={() => setTab("vaults")}>
              <span class="admin-stat-num">{serverVaults().length}</span>
              <span class="admin-stat-label">Vaults</span>
            </button>
            <button type="button" class="admin-stat-card" onClick={() => setTab("users")}>
              <span class="admin-stat-num">{users().length}</span>
              <span class="admin-stat-label">Users</span>
            </button>
            <button type="button" class="admin-stat-card" onClick={() => setTab("invites")}>
              <span class="admin-stat-num">{invites().length}</span>
              <span class="admin-stat-label">Active Invites</span>
            </button>
            <button type="button" class="admin-stat-card" onClick={() => setTab("invites")}>
              <span class="admin-stat-num">{allowSignup() ? "Open" : invites().length > 0 ? "Invite" : "Closed"}</span>
              <span class="admin-stat-label">Registration</span>
            </button>
          </div>
        </Show>

        <div class="accounts-tabs">
          <Show when={props.isAdmin}>
            <button type="button" class={tab() === "vaults" ? "btn compact primary" : "btn compact"} data-tab="vaults" onClick={() => setTab("vaults")}>
              Vaults ({serverVaults().length})
            </button>
            <button type="button" class={tab() === "users" ? "btn compact primary" : "btn compact"} data-tab="users" onClick={() => setTab("users")}>
              Users ({users().length})
            </button>
            <button type="button" class={tab() === "invites" ? "btn compact primary" : "btn compact"} data-tab="invites" onClick={() => setTab("invites")}>
              Signup &amp; Invites
            </button>
          </Show>
          <Show when={canMembers()}>
            <button type="button" class={tab() === "members" ? "btn compact primary" : "btn compact"} data-tab="members" onClick={() => setTab("members")}>
              Members of {props.vault.title}
            </button>
          </Show>
          <button type="button" class={tab() === "teams" ? "btn compact primary" : "btn compact"} data-tab="teams" onClick={() => setTab("teams")}>
            Teams
          </button>
          <button type="button" class={tab() === "plans" ? "btn compact primary" : "btn compact"} data-tab="plans" onClick={() => setTab("plans")}>
            Plans &amp; Billing
          </button>
          <Show when={props.isAdmin}>
            <button type="button" class={tab() === "enterprise" ? "btn compact primary" : "btn compact"} data-tab="enterprise" onClick={() => setTab("enterprise")}>
              Enterprise &amp; Audit
            </button>
          </Show>
          <button type="button" class={tab() === "account" ? "btn compact primary" : "btn compact"} data-tab="account" onClick={() => setTab("account")}>
            My Account
          </button>
        </div>

        <Show when={tab() === "vaults" && props.isAdmin}>
          <div class="admin-toolbar-row">
            <input
              class="input compact"
              placeholder="Filter vaults…"
              value={vaultSearch()}
              onInput={(e) => setVaultSearch(e.currentTarget.value)}
            />
            <form class="admin-inline-create" onSubmit={createServerVault}>
              <input
                class="input compact admin-new-vault-input"
                placeholder="New vault name…"
                value={newVaultTitle()}
                onInput={(e) => setNewVaultTitle(e.currentTarget.value)}
              />
              <button type="submit" class="btn compact primary" disabled={!newVaultTitle().trim()}>
                + New vault
              </button>
            </form>
          </div>
          <div class="admin-vault-list">
            <Show
              when={filteredVaults().length > 0}
              fallback={<div class="muted" style="font-size: 12.5px; padding: 12px 4px">No vaults found.</div>}
            >
              <For each={filteredVaults()}>
                {(v) => {
                  const isExpanded = () => expandedVaultName() === v.name;
                  const isRenaming = () => renamingVaultName() === v.name;
                  const isConfirmingArchive = () => confirmArchiveVault() === v.name;
                  const vMembers = () => vaultMembersMap()[v.name] ?? [];
                  const draft = () => vaultMemberDraft()[v.name] ?? { username: "", role: "editor" };
                  const setDraft = (patch: Partial<{ username: string; role: string }>) =>
                    setVaultMemberDraft((prev) => ({
                      ...prev,
                      [v.name]: { ...(prev[v.name] ?? { username: "", role: "editor" }), ...patch },
                    }));
                  return (
                    <div class="admin-vault-card" data-admin-vault={v.name}>
                      <div class="admin-vault-card-head">
                        <div class="admin-vault-meta">
                          <Show
                            when={!isRenaming()}
                            fallback={
                              <form
                                class="row"
                                style="gap: 6px; align-items: center"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  submitRenameVault(v.name);
                                }}
                              >
                                <input
                                  class="input compact"
                                  value={renameVaultTitle()}
                                  onInput={(e) => setRenameVaultTitle(e.currentTarget.value)}
                                  autofocus
                                />
                                <button type="submit" class="btn compact primary">Save</button>
                                <button type="button" class="btn compact" onClick={() => setRenamingVaultName(null)}>Cancel</button>
                              </form>
                            }
                          >
                            <div class="admin-vault-title-row">
                              <strong>{v.title}</strong>
                              <code class="accounts-invite-code">/v/{v.name}</code>
                              <Show when={v.name === props.vault.name}>
                                <span class="subtle-tag">Active</span>
                              </Show>
                              <Show when={v.role}>
                                <span class="subtle-tag">{v.role}</span>
                              </Show>
                            </div>
                          </Show>
                        </div>
                        <div class="admin-vault-actions">
                          <Show when={props.onOpenVault && v.name !== props.vault.name}>
                            <button
                              type="button"
                              class="btn compact"
                              onClick={() => {
                                props.onClose();
                                props.onOpenVault?.(`${props.origin}/v/${encodeURIComponent(v.name)}`);
                              }}
                            >
                              Open
                            </button>
                          </Show>
                          <button
                            type="button"
                            class={isExpanded() ? "btn compact primary" : "btn compact"}
                            onClick={() => {
                              if (isExpanded()) {
                                setExpandedVaultName(null);
                              } else {
                                setExpandedVaultName(v.name);
                                void loadVaultMembers(v.name);
                              }
                            }}
                          >
                            Members{vaultMembersMap()[v.name] ? ` (${vMembers().length})` : ""}
                          </button>
                          <button
                            type="button"
                            class="btn compact"
                            onClick={() => {
                              setRenamingVaultName(v.name);
                              setRenameVaultTitle(v.title);
                            }}
                          >
                            Rename
                          </button>
                          <Show
                            when={isConfirmingArchive()}
                            fallback={
                              <button
                                type="button"
                                class="btn compact danger-hover"
                                onClick={() => setConfirmArchiveVault(v.name)}
                              >
                                Archive
                              </button>
                            }
                          >
                            <button
                              type="button"
                              class="btn compact danger"
                              onClick={() => void archiveServerVault(v.name)}
                            >
                              Confirm archive
                            </button>
                            <button
                              type="button"
                              class="btn compact"
                              onClick={() => setConfirmArchiveVault(null)}
                            >
                              Cancel
                            </button>
                          </Show>
                        </div>
                      </div>
                      <Show when={isExpanded()}>
                        <div class="admin-vault-members-box">
                          <Show
                            when={vMembers().length > 0}
                            fallback={<div class="muted" style="font-size: 12px; padding: 4px 0">No explicit members yet (admins always have access).</div>}
                          >
                            <div class="admin-vault-member-rows">
                              <For each={vMembers()}>
                                {(m) => (
                                  <div class="admin-vault-member-row">
                                    <span class="accounts-name">{m.username}</span>
                                    <div class="row" style="gap: 6px; align-items: center">
                                      <select
                                        class="input compact"
                                        value={m.role}
                                        onChange={(e) => void putVaultMember(v.name, m.username, e.currentTarget.value)}
                                      >
                                        <For each={ROLES}>{(r) => <option value={r}>{r}</option>}</For>
                                      </select>
                                      <button
                                        type="button"
                                        class="vault-link"
                                        onClick={() => void removeVaultMember(v.name, m.user_id)}
                                      >
                                        Remove
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </For>
                            </div>
                          </Show>
                          <form
                            class="accounts-form"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const uname = draft().username.trim();
                              if (!uname) return;
                              void putVaultMember(v.name, uname, draft().role).then((ok) => {
                                if (ok) setDraft({ username: "" });
                              });
                            }}
                          >
                            <input
                              class="input compact"
                              list={`admin-users-dl-${v.name}`}
                              placeholder="Add username…"
                              value={draft().username}
                              onInput={(e) => setDraft({ username: e.currentTarget.value })}
                            />
                            <datalist id={`admin-users-dl-${v.name}`}>
                              <For each={users()}>{(u) => <option value={u.username} />}</For>
                            </datalist>
                            <select
                              class="input compact"
                              value={draft().role}
                              onChange={(e) => setDraft({ role: e.currentTarget.value })}
                            >
                              <For each={ROLES}>{(r) => <option value={r}>{r}</option>}</For>
                            </select>
                            <button type="submit" class="btn compact primary" disabled={!draft().username.trim()}>
                              Grant access
                            </button>
                          </form>
                        </div>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </Show>
          </div>
        </Show>

        <Show when={tab() === "users" && props.isAdmin}>
          <Show when={users().length > 4}>
            <div class="admin-toolbar-row">
              <input
                class="input compact"
                placeholder="Filter users…"
                value={userSearch()}
                onInput={(e) => setUserSearch(e.currentTarget.value)}
              />
            </div>
          </Show>
          <table class="data-table accounts-table">
            <thead>
              <tr>
                <th>Username</th>
                <For each={FLAGS}>{(f) => <th title={f.title}>{f.label}</th>}</For>
                <th />
              </tr>
            </thead>
            <tbody>
              <For each={filteredUsers()}>
                {(u) => (
                  <tr data-user={u.username}>
                    <td class="accounts-name" data-label="User">{u.username}</td>
                    <For each={FLAGS}>
                      {(f) => (
                        <td data-label={f.label}>
                          <input
                            type="checkbox"
                            class={`accounts-flag flag-${f.key}`}
                            checked={u[f.key]}
                            title={f.title}
                            onChange={(e) => void setFlag(u, f.key, e.currentTarget.checked)}
                          />
                        </td>
                      )}
                    </For>
                    <td class="accounts-actions" data-label="Actions">
                      <button type="button" class="vault-link accounts-reset" onClick={() => setResetId(resetId() === u.id ? null : u.id)}>
                        Reset password
                      </button>
                      <button
                        type="button"
                        class="vault-link"
                        title="Generate a 1-hour single-use password reset link"
                        onClick={() => {
                          void attempt(async () => {
                            const res = await call<{ reset_url: string }>("POST", `/api/v1/users/${u.id}/reset-link`);
                            if (res.reset_url) copyText(res.reset_url, `1-hour reset link for ${u.username}`);
                          });
                        }}
                      >
                        Reset link
                      </button>
                      <button type="button" class="vault-link accounts-remove" onClick={() => void removeUser(u)}>
                        Remove
                      </button>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
          <Show when={resetId() !== null}>
            <form class="accounts-form" onSubmit={submitReset}>
              <span class="muted">New password for {users().find((u) => u.id === resetId())?.username}</span>
              <input
                class="input compact accounts-reset-password"
                type="password"
                placeholder="8+ characters"
                value={resetPassword()}
                onInput={(e) => setResetPassword(e.currentTarget.value)}
                autofocus
              />
              <button type="submit" class="btn compact primary">
                Set
              </button>
            </form>
          </Show>
          <form class="accounts-form accounts-add-user" onSubmit={addUser}>
            <input class="input compact accounts-new-name" placeholder="Username" value={newUser()} onInput={(e) => setNewUser(e.currentTarget.value)} />
            <input
              class="input compact accounts-new-password"
              type="password"
              placeholder="Password (8+ characters)"
              value={newPassword()}
              onInput={(e) => setNewPassword(e.currentTarget.value)}
            />
            <label class="accounts-check">
              <input type="checkbox" checked={newCanCreate()} onChange={(e) => setNewCanCreate(e.currentTarget.checked)} />
              New vaults
            </label>
            <button type="submit" class="btn compact primary" disabled={!newUser().trim() || !newPassword()}>
              Add user
            </button>
          </form>
        </Show>

        <Show when={tab() === "invites" && props.isAdmin}>
          <div class="accounts-signup-box">
            <label class="accounts-check" style="font-weight: 500">
              <input
                type="checkbox"
                class="accounts-allow-signup"
                checked={allowSignup()}
                disabled={allowSignupForced()}
                onChange={(e) => void toggleOpenSignup(e.currentTarget.checked)}
              />
              Allow anyone to create an account
            </label>
            <div class="muted" style="font-size: 11.5px; margin-top: 4px">
              {allowSignupForced()
                ? "Enabled by the server's --allow-signup flag. New accounts start with their own private vault."
                : "New accounts start with their own private vault and cannot see existing vaults unless invited via Members."}
            </div>
          </div>

          <Show
            when={invites().length > 0}
            fallback={<div class="muted" style="font-size: 12px; padding: 6px 0">No active invite codes yet.</div>}
          >
            <table class="data-table accounts-table">
              <thead>
                <tr>
                  <th>Invite code</th>
                  <th>Access</th>
                  <th>Uses</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <For each={invites()}>
                  {(inv) => {
                    const vaultTitle = () =>
                      serverVaults().find((v) => v.name === inv.vault)?.title || inv.vault;
                    const inviteLink = () => `${props.origin}/#invite=${encodeURIComponent(inv.code)}`;
                    return (
                      <tr data-invite={inv.code}>
                        <td>
                          <code class="accounts-invite-code">{inv.code}</code>
                        </td>
                        <td>
                          {inv.vault ? `${vaultTitle()} (${inv.role})` : "New personal vault"}
                          {inv.can_create_vaults ? " · +vaults" : ""}
                        </td>
                        <td>{inv.max_uses === 0 ? `${inv.uses} / ∞` : `${inv.uses} / ${inv.max_uses}`}</td>
                        <td class="accounts-actions">
                          <button type="button" class="vault-link" onClick={() => copyText(inviteLink(), "invite link")}>
                            Copy link
                          </button>
                          <button type="button" class="vault-link" onClick={() => copyText(inv.code, "invite code")}>
                            Copy code
                          </button>
                          <button type="button" class="vault-link accounts-revoke-invite" onClick={() => void revokeInvite(inv.code)}>
                            Revoke
                          </button>
                        </td>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </Show>

          <form class="accounts-form accounts-add-invite" onSubmit={createInvite}>
            <select
              class="input compact accounts-invite-vault"
              value={inviteVault()}
              onChange={(e) => setInviteVault(e.currentTarget.value)}
            >
              <option value="">New personal vault</option>
              <For each={serverVaults()}>{(v) => <option value={v.name}>Join {v.title}</option>}</For>
            </select>
            <Show when={inviteVault().length > 0}>
              <select
                class="input compact accounts-invite-role"
                value={inviteRole()}
                onChange={(e) => setInviteRole(e.currentTarget.value)}
              >
                <For each={ROLES}>{(r) => <option value={r}>{r}</option>}</For>
              </select>
            </Show>
            <select
              class="input compact accounts-invite-uses"
              value={inviteUses()}
              onChange={(e) => setInviteUses(e.currentTarget.value)}
            >
              <option value="1">1 use</option>
              <option value="5">5 uses</option>
              <option value="10">10 uses</option>
              <option value="0">Unlimited</option>
            </select>
            <label class="accounts-check">
              <input type="checkbox" checked={inviteCanCreate()} onChange={(e) => setInviteCanCreate(e.currentTarget.checked)} />
              New vaults
            </label>
            <button type="submit" class="btn compact primary accounts-create-invite-btn">
              Create invite
            </button>
          </form>

          <div class="accounts-section-title" style="margin-top: 16px">
            External Sign-In Providers (Trackr Account / Google / OIDC)
          </div>
          <div class="muted" style="font-size: 11.5px; margin-bottom: 8px; line-height: 1.4">
            Optionally let invited users sign up or link their login with their Trackr Account, Google, or a custom OIDC provider alongside passwords.
          </div>
          <div class="row" style="gap: 6px; margin-bottom: 8px; flex-wrap: wrap">
            <button
              type="button"
              class="btn compact"
              onClick={() => {
                setProvId("trackr");
                setProvLabel("Trackr Account");
                setProvKind("trackr");
                setProvIssuer("https://cloud.trackr.app");
                setProvClientId("");
                setProvClientSecret("");
                setProvEnabled(true);
                setProvAllowLinking(true);
                setProvFormOpen(true);
              }}
            >
              + Trackr Account
            </button>
            <button
              type="button"
              class="btn compact"
              onClick={() => {
                setProvId("google");
                setProvLabel("Google");
                setProvKind("google");
                setProvIssuer("https://accounts.google.com");
                setProvClientId("");
                setProvClientSecret("");
                setProvEnabled(true);
                setProvAllowLinking(true);
                setProvFormOpen(true);
              }}
            >
              + Google
            </button>
            <button
              type="button"
              class="btn compact"
              onClick={() => {
                setProvId("oidc");
                setProvLabel("Company SSO");
                setProvKind("oidc");
                setProvIssuer("");
                setProvClientId("");
                setProvClientSecret("");
                setProvEnabled(true);
                setProvAllowLinking(true);
                setProvFormOpen(true);
              }}
            >
              + Custom OIDC
            </button>
          </div>
          <Show when={adminProviders().length > 0}>
            <table class="data-table accounts-table" style="margin-bottom: 8px">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Status</th>
                  <th>Callback URL</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <For each={adminProviders()}>
                  {(p) => {
                    const cbUrl = () =>
                      `${(props.origin || (typeof window !== "undefined" ? window.location.origin : "")).replace(/\/+$/, "")}/api/v1/auth/oauth/${p.id}/callback`;
                    return (
                      <tr data-provider={p.id}>
                        <td class="accounts-name">{p.label}</td>
                        <td class="muted" style="font-size: 11.5px">
                          {p.enabled ? "Enabled" : "Off"}
                          {p.allow_linking ? " · Linking on" : ""}
                        </td>
                        <td>
                          <button
                            type="button"
                            class="vault-link"
                            title={cbUrl()}
                            onClick={() => copyText(cbUrl(), "Callback URL")}
                          >
                            Copy callback URL
                          </button>
                        </td>
                        <td class="accounts-actions">
                          <button
                            type="button"
                            class="vault-link"
                            onClick={() => {
                              setProvId(p.id);
                              setProvLabel(p.label);
                              setProvKind(p.kind);
                              setProvIssuer(p.issuer);
                              setProvClientId(p.client_id);
                              setProvClientSecret("");
                              setProvEnabled(p.enabled);
                              setProvAllowLinking(p.allow_linking);
                              setProvFormOpen(true);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            class="vault-link accounts-remove"
                            onClick={() => void removeAuthProvider(p.id)}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </Show>
          <Show when={provFormOpen()}>
            <form
              class="accounts-form accounts-provider-form"
              style="flex-direction: column; align-items: stretch; gap: 6px; padding: 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--subtle-bg)"
              onSubmit={(e) => void saveAuthProvider(e)}
            >
              <div class="row" style="gap: 6px">
                <input
                  class="input compact"
                  placeholder="ID (e.g. trackr, google, okta)"
                  value={provId()}
                  onInput={(e) => setProvId(e.currentTarget.value)}
                  style="width: 130px"
                />
                <input
                  class="input compact"
                  placeholder="Display label"
                  value={provLabel()}
                  onInput={(e) => setProvLabel(e.currentTarget.value)}
                  style="flex: 1"
                />
              </div>
              <input
                class="input compact"
                placeholder="Issuer URL (e.g. https://cloud.trackr.app or https://accounts.google.com)"
                value={provIssuer()}
                onInput={(e) => setProvIssuer(e.currentTarget.value)}
                style="font-family: var(--mono); font-size: 11.5px"
              />
              <div class="row" style="gap: 6px">
                <input
                  class="input compact"
                  placeholder="OAuth Client ID"
                  value={provClientId()}
                  onInput={(e) => setProvClientId(e.currentTarget.value)}
                  style="flex: 1; font-family: var(--mono); font-size: 11.5px"
                />
                <input
                  class="input compact"
                  type="password"
                  placeholder="Client Secret (leave blank to keep)"
                  value={provClientSecret()}
                  onInput={(e) => setProvClientSecret(e.currentTarget.value)}
                  style="flex: 1; font-family: var(--mono); font-size: 11.5px"
                />
              </div>
              <div class="row" style="justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap">
                <div class="row" style="gap: 10px">
                  <label class="accounts-check">
                    <input type="checkbox" checked={provEnabled()} onChange={(e) => setProvEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <label class="accounts-check">
                    <input
                      type="checkbox"
                      checked={provAllowLinking()}
                      onChange={(e) => setProvAllowLinking(e.currentTarget.checked)}
                    />
                    Allow account linking
                  </label>
                </div>
                <div class="row" style="gap: 6px">
                  <button type="button" class="btn compact" onClick={() => setProvFormOpen(false)}>
                    Cancel
                  </button>
                  <button type="submit" class="btn compact primary" disabled={!provId().trim() || !provClientId().trim()}>
                    Save provider
                  </button>
                </div>
              </div>
            </form>
          </Show>
        </Show>

        <Show when={tab() === "members" && canMembers()}>
          <table class="data-table accounts-table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <For each={members()}>
                {(m) => (
                  <tr data-member={m.username}>
                    <td class="accounts-name">{m.username}</td>
                    <td>
                      <select class="input compact accounts-role" value={m.role} onChange={(e) => void putMember(m.username, e.currentTarget.value)}>
                        <For each={ROLES}>{(r) => <option value={r}>{r}</option>}</For>
                      </select>
                    </td>
                    <td class="accounts-actions">
                      <button type="button" class="vault-link accounts-remove" onClick={() => void removeMember(m)}>
                        Remove
                      </button>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
          <form class="accounts-form accounts-add-member" onSubmit={addMember}>
            <input
              class="input compact accounts-member-name"
              placeholder="Username"
              list="accounts-usernames"
              value={memberName()}
              onInput={(e) => setMemberName(e.currentTarget.value)}
            />
            <datalist id="accounts-usernames">
              <For each={users().filter((u) => !members().some((m) => m.user_id === u.id))}>{(u) => <option value={u.username} />}</For>
            </datalist>
            <select class="input compact accounts-member-role" value={memberRole()} onChange={(e) => setMemberRole(e.currentTarget.value)}>
              <For each={ROLES}>{(r) => <option value={r}>{r}</option>}</For>
            </select>
            <button type="submit" class="btn compact primary" disabled={!memberName().trim()}>
              Add member
            </button>
          </form>
          <div class="muted" style="font-size: 11.5px">
            Owners manage members; editors change pages; viewers only read.
          </div>

          <div class="accounts-section-title" style="margin-top: 14px">Synced offline devices</div>
          <Show
            when={devices().length > 0}
            fallback={<div class="muted" style="font-size: 12px">No offline copies are syncing with this vault.</div>}
          >
            <table class="data-table accounts-table">
              <thead>
                <tr>
                  <th>Device</th>
                  <th>Last synced</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <For each={devices()}>
                  {(d) => (
                    <tr data-device={d.device}>
                      <td class="accounts-name">{d.name}</td>
                      <td class="muted" style="font-size: 11.5px">{d.last_seen ? d.last_seen.slice(0, 16).replace("T", " ") : "Never"}</td>
                      <td class="muted" style="font-size: 11.5px">{d.revoked ? "Revoked" : "Active"}</td>
                      <td class="accounts-actions">
                        <Show when={!d.revoked}>
                          <button type="button" class="vault-link accounts-revoke-device" onClick={() => void revokeDevice(d)}>
                            Revoke
                          </button>
                        </Show>
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </Show>
        </Show>

        <Show when={tab() === "account"}>
          <Show when={me()}>
            {(u) => (
              <div class="accounts-signup-box">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
                  <strong>{u().username}</strong>
                  <span class="muted" style="font-size: 11.5px">
                    {[
                      u().is_admin ? "Admin" : "Member",
                      u().can_create_vaults ? "Can create vaults" : "",
                      u().mcp_allowed ? "MCP enabled" : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
              </div>
            )}
          </Show>

          <div class="accounts-section-title">Recovery &amp; billing email</div>
          <form class="accounts-form" onSubmit={saveAccountEmail}>
            <input
              class="input compact"
              type="email"
              placeholder="you@example.com (for password reset & receipts)"
              autocomplete="email"
              value={accountEmailDraft()}
              onInput={(e) => {
                setAccountEmailTouched(true);
                setAccountEmailDraft(e.currentTarget.value);
              }}
            />
            <button type="submit" class="btn compact primary">
              Save email
            </button>
          </form>

          <div class="accounts-section-title" style="margin-top: 14px">Change password</div>
          <form class="accounts-form accounts-change-password" onSubmit={changeOwnPassword}>
            <input
              class="input compact accounts-cur-password"
              type="password"
              placeholder="Current password"
              autocomplete="current-password"
              value={curPassword()}
              onInput={(e) => setCurPassword(e.currentTarget.value)}
            />
            <input
              class="input compact accounts-next-password"
              type="password"
              placeholder="New password (8+ chars)"
              autocomplete="new-password"
              value={nextPassword()}
              onInput={(e) => setNextPassword(e.currentTarget.value)}
            />
            <button type="submit" class="btn compact primary" disabled={!curPassword() || nextPassword().length < 8}>
              Update password
            </button>
          </form>
          <div class="muted" style="font-size: 11.5px; margin-bottom: 14px">
            Changing your password signs out all active sessions on this server.
          </div>

          <Show when={linkedIdentities().length > 0 || publicProviders().some((p) => p.allow_linking)}>
            <div class="accounts-section-title">Linked Sign-In Methods</div>
            <Show when={linkedIdentities().length > 0}>
              <table class="data-table accounts-table" style="margin-bottom: 8px">
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>Account</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  <For each={linkedIdentities()}>
                    {(ident) => (
                      <tr data-linked-provider={ident.provider}>
                        <td class="accounts-name">{ident.provider}</td>
                        <td class="muted" style="font-size: 12px">
                          {ident.email || ident.display_name || "Linked"}
                        </td>
                        <td class="accounts-actions">
                          <button
                            type="button"
                            class="vault-link accounts-remove"
                            onClick={() => void unlinkIdentity(ident.provider)}
                          >
                            Unlink
                          </button>
                        </td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </Show>
            <div class="row" style="gap: 6px; margin-bottom: 14px; flex-wrap: wrap">
              <For each={publicProviders().filter((p) => p.allow_linking && !linkedIdentities().some((i) => i.provider === p.id))}>
                {(prov) => (
                  <a
                    class="btn compact"
                    style="text-decoration: none"
                    href={oauthStartUrl(props.origin, prov.id, {
                      mode: "link",
                      returnTo: typeof window !== "undefined" ? window.location.pathname : "/",
                    })}
                  >
                    Link {prov.label}
                  </a>
                )}
              </For>
            </div>
          </Show>

          <div class="accounts-section-title">MCP &amp; API keys</div>
          <Show
            when={me()?.mcp_allowed}
            fallback={
              <div class="muted" style="font-size: 12px">
                API keys for MCP and scripts are disabled on your account. Ask an admin to enable <strong>MCP</strong> under Users.
              </div>
            }
          >
            <Show when={createdKey()}>
              {(k) => {
                const mcpJson = () =>
                  JSON.stringify(
                    {
                      mcpServers: {
                        trackr: {
                          command: "trackr",
                          args: ["mcp", "--url", props.origin, "--token", k().key],
                        },
                      },
                    },
                    null,
                    2,
                  );
                return (
                  <div class="accounts-created-key">
                    <div style="font-size: 11.5px; margin-bottom: 4px">
                      New key <strong>{k().name}</strong> — copy it now, it won't be shown again:
                    </div>
                    <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap">
                      <code class="accounts-key-value">{k().key}</code>
                      <button type="button" class="btn compact primary" onClick={() => copyText(k().key, "API key")}>
                        Copy key
                      </button>
                      <button
                        type="button"
                        class="btn compact"
                        title="Copy ready-to-paste MCP client JSON config for Claude, Cursor, or T3 Code"
                        onClick={() => copyText(mcpJson(), "MCP JSON config")}
                      >
                        Copy MCP JSON
                      </button>
                    </div>
                  </div>
                );
              }}
            </Show>

            <Show
              when={apiKeys().length > 0}
              fallback={<div class="muted" style="font-size: 12px; padding: 4px 0">No API keys created yet.</div>}
            >
              <table class="data-table accounts-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Created</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  <For each={apiKeys()}>
                    {(k) => (
                      <tr data-key={k.name}>
                        <td class="accounts-name">{k.name}</td>
                        <td class="muted" style="font-size: 11.5px">{k.created_at.slice(0, 10)}</td>
                        <td class="accounts-actions">
                          <button type="button" class="vault-link accounts-revoke-key" onClick={() => void revokeKey(k.name)}>
                            Revoke
                          </button>
                        </td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </Show>

            <form class="accounts-form accounts-add-key" onSubmit={createKey}>
              <input
                class="input compact accounts-key-name"
                placeholder="Key name (e.g. laptop-mcp)"
                value={newKeyName()}
                onInput={(e) => setNewKeyName(e.currentTarget.value)}
              />
              <button type="submit" class="btn compact primary accounts-create-key-btn" disabled={!newKeyName().trim()}>
                Create key
              </button>
            </form>
          </Show>

          <div class="accounts-section-title" style="margin-top: 14px; display: flex; align-items: center; justify-content: space-between">
            <span>Active sessions ({sessions().length})</span>
            <Show when={sessions().length > 1}>
              <button type="button" class="vault-link accounts-revoke-other-sessions" onClick={() => void revokeOtherSessions()}>
                Sign out other sessions
              </button>
            </Show>
          </div>
          <Show
            when={sessions().length > 0}
            fallback={<div class="muted" style="font-size: 12px">No active sessions found.</div>}
          >
            <table class="data-table accounts-table">
              <thead>
                <tr>
                  <th>Session</th>
                  <th>Started</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <For each={sessions()}>
                  {(s) => (
                    <tr data-session={s.id}>
                      <td>
                        <code class="accounts-invite-code">{s.id}</code>
                        <Show when={s.current}>
                          <span class="muted" style="font-size: 11px; margin-left: 6px">This session</span>
                        </Show>
                      </td>
                      <td class="muted" style="font-size: 11.5px">{s.created_at.slice(0, 16).replace("T", " ")}</td>
                      <td class="accounts-actions">
                        <button type="button" class="vault-link accounts-revoke-session" onClick={() => void revokeSession(s)}>
                          {s.current ? "Log out" : "Revoke"}
                        </button>
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </Show>
        </Show>

        <Show when={tab() === "teams"}>
          <TeamsOrgsPanel
            origin={props.origin}
            isAdmin={props.isAdmin}
            vaults={serverVaults()}
            emailEnabled={Boolean(plansData()?.email_enabled)}
            onNotice={(m) => setNotice(m)}
            onError={(m) => setError(m)}
          />
        </Show>

        <Show when={tab() === "enterprise" && props.isAdmin}>
          <EnterpriseAuditPanel
            origin={props.origin}
            ssoOnly={Boolean(plansData()?.sso_only)}
            emailEnabled={Boolean(plansData()?.email_enabled)}
            stripeCheckout={Boolean(plansData()?.stripe_checkout)}
            license={plansData()?.enterprise_license}
            onToggleSsoOnly={toggleSsoOnly}
            onError={(m) => setError(m)}
          />
        </Show>

        <Show when={tab() === "plans"}>
          <Show
            when={plansData()}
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
                          disabled={billingBusy() === "portal"}
                          onClick={() => void openBillingPortal()}
                        >
                          {billingBusy() === "portal" ? "Opening…" : "Manage Billing ↗"}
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
                                disabled={!pd().stripe_checkout || billingBusy() === sp.id}
                                title={
                                  pd().stripe_checkout
                                    ? `Upgrade to ${sp.name} via Stripe Checkout`
                                    : "Configure TRACKR_STRIPE_SECRET_KEY & price IDs on the server to enable self-serve checkout"
                                }
                                onClick={() => void startCheckout(sp.id as "pro" | "team", sp.id === "team" ? 5 : 1)}
                              >
                                {billingBusy() === sp.id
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
                          onChange={(e) => void toggleEnforcePlans(e.currentTarget.checked)}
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
                        disabled={offboxBusy()}
                        onClick={() => void runOffboxBackup()}
                      >
                        {offboxBusy() ? "Uploading…" : "☁ Backup All Vaults to S3/R2"}
                      </button>
                    </div>

                    <div class="accounts-section-title" style="margin-top: 14px">
                      Account Plans &amp; Seats ({users().length})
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
                        <For each={users()}>
                          {(u) => {
                            const ap = () => userPlanById().get(u.id);
                            const curPlan = () => ap()?.plan ?? "free";
                            const curSeats = () => planSeatDraft()[u.id] ?? String(ap()?.seats ?? 1);
                            return (
                              <tr data-plan-user={u.username}>
                                <td class="accounts-name">{u.username}</td>
                                <td>
                                  <select
                                    class="input compact"
                                    value={curPlan()}
                                    onChange={(e) => void assignUserPlan(u.id, e.currentTarget.value, curSeats())}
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
                                    onInput={(e) =>
                                      setPlanSeatDraft((prev) => ({ ...prev, [u.id]: e.currentTarget.value }))
                                    }
                                    onBlur={() => void assignUserPlan(u.id, curPlan(), curSeats())}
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
        </Show>

        {notice() && <div class="accounts-notice muted">{notice()}</div>}
        {error() && <div class="login-error accounts-error">{error()}</div>}
      </div>
    </div>
  );
}
