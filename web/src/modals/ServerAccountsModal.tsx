// Accounts on the server this page came from: the admin's users table and a
// vault owner's members list. Both only call the server's account routes
// (/api/v1/users..., /api/v1/vaults/NAME/members...), signed in by cookie.

import "../styles/02-vault-switcher.css";
import "../styles/02-login-screen.css";
import "../styles/07-modals.css";
import "../styles/08-settings.css";
import { For, Show, createSignal, onSettled } from "solid-js";
import { IconX } from "../Icons";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import {
  foreignBearerFor,
  isForeignUrl,
  saveServerToken,
  serverCall,
  type PublicAuthProvider,
  type ServerUser,
  type ServerVault,
} from "../servers";

import { TeamsOrgsPanel } from "./TeamsOrgsPanel";
import { EnterpriseAuditPanel } from "./EnterpriseAuditPanel";
import { PlansBillingPanel, type PlansPayload } from "./PlansBillingPanel";
import { ServerVaultsAdminTab, type VaultMemberRow } from "./ServerVaultsAdminTab";
import {
  AccountSecurityTab,
  type LinkedIdentityRow,
  type ServerApiKeyRow,
  type ServerSessionRow,
} from "./AccountSecurityTab";

export type AccountsTab = "vaults" | "users" | "members" | "invites" | "teams" | "plans" | "enterprise" | "account";
export type AccountsSection = "personal" | "admin";

export function sectionForAccountsTab(tab: AccountsTab): AccountsSection {
  return tab === "vaults" || tab === "users" || tab === "invites" || tab === "enterprise" ? "admin" : "personal";
}

export function isServerBillingEnabled(pd: PlansPayload | null): boolean {
  return Boolean(
    pd && (pd.stripe_billing || pd.stripe_checkout || pd.has_customer_portal || pd.enforce_plans || pd.enforce_plans_forced),
  );
}

export function isServerEnterpriseEnabled(pd: PlansPayload | null): boolean {
  return Boolean(
    pd &&
      (pd.stripe_billing ||
        pd.stripe_checkout ||
        pd.enforce_plans ||
        pd.enforce_plans_forced ||
        pd.enterprise_license?.active ||
        pd.sso_only),
  );
}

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

type LinkedIdentity = LinkedIdentityRow;
type ServerApiKey = ServerApiKeyRow;
type ServerSession = ServerSessionRow;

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
  askConfirm?: (opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }) => Promise<boolean>;
}

type Member = VaultMemberRow;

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
  const resolvedInitialTab: AccountsTab = (() => {
    const req = props.initialTab ?? (canMembers() ? "members" : "account");
    if (sectionForAccountsTab(req) === "admin" && !props.isAdmin) {
      return canMembers() ? "members" : "account";
    }
    return req;
  })();
  const [tab, setTab] = createSignal<AccountsTab>(resolvedInitialTab);
  const [section, setSection] = createSignal<AccountsSection>(
    props.isAdmin ? sectionForAccountsTab(resolvedInitialTab) : "personal",
  );
  const [lastPersonalTab, setLastPersonalTab] = createSignal<AccountsTab>(
    sectionForAccountsTab(resolvedInitialTab) === "personal"
      ? resolvedInitialTab
      : canMembers()
        ? "members"
        : "account",
  );
  const [lastAdminTab, setLastAdminTab] = createSignal<AccountsTab>(
    sectionForAccountsTab(resolvedInitialTab) === "admin" ? resolvedInitialTab : "vaults",
  );

  function selectTab(next: AccountsTab) {
    const nextSec = sectionForAccountsTab(next);
    if (nextSec === "admin" && !props.isAdmin) return;
    setTab(next);
    setSection(nextSec);
    if (nextSec === "admin") setLastAdminTab(next);
    else setLastPersonalTab(next);
  }

  function switchSection(next: AccountsSection) {
    if (next === "admin" && !props.isAdmin) return;
    setSection(next);
    if (next === "admin") {
      const target = lastAdminTab();
      setTab(target === "enterprise" && !enterpriseEnabled() ? "vaults" : target);
    } else {
      const target = lastPersonalTab();
      if (target === "plans" && !billingEnabled()) {
        setTab(canMembers() ? "members" : "account");
      } else if (target === "members" && !canMembers()) {
        setTab("account");
      } else {
        setTab(target);
      }
    }
  }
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
  const billingEnabled = () => isServerBillingEnabled(plansData());
  const enterpriseEnabled = () => isServerEnterpriseEnabled(plansData());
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
        if (tab() === "plans" && !isServerBillingEnabled(r)) {
          selectTab(canMembers() ? "members" : "account");
        } else if (tab() === "enterprise" && !isServerEnterpriseEnabled(r)) {
          selectTab("vaults");
        }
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

  const isDirty = () =>
    newVaultTitle().trim().length > 0 ||
    renamingVaultName() !== null ||
    Object.values(vaultMemberDraft()).some((d) => d.username.trim().length > 0) ||
    newKeyName().trim().length > 0 ||
    curPassword().length > 0 ||
    nextPassword().length > 0 ||
    accountEmailTouched() ||
    newUser().trim().length > 0 ||
    newPassword().length > 0 ||
    (resetId() !== null && resetPassword().length > 0) ||
    memberName().trim().length > 0 ||
    (provFormOpen() &&
      (provClientId().trim().length > 0 ||
        provClientSecret().trim().length > 0 ||
        provLabel().trim() !== "Trackr Account")) ||
    Object.values(planSeatDraft()).some((v) => v.trim().length > 0);

  let closingPrompt = false;
  async function requestClose() {
    if (closingPrompt) return;
    if (isDirty() && props.askConfirm) {
      closingPrompt = true;
      try {
        const ok = await props.askConfirm({
          title: "Discard unsaved changes?",
          message: "You have unsaved form edits in this dialog. Discard them and close?",
          confirmLabel: "Discard",
          danger: true,
        });
        if (!ok) return;
      } finally {
        closingPrompt = false;
      }
    }
    props.onClose();
  }

  function handleEscape() {
    if (confirmArchiveVault() !== null) {
      setConfirmArchiveVault(null);
      return;
    }
    if (renamingVaultName() !== null) {
      setRenamingVaultName(null);
      setRenameVaultTitle("");
      return;
    }
    if (resetId() !== null) {
      setResetId(null);
      setResetPassword("");
      return;
    }
    if (provFormOpen()) {
      setProvFormOpen(false);
      return;
    }
    void requestClose();
  }

  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef, { onEscape: handleEscape });

  onSettled(() => {
    void loadMe();
    void loadUsers();
    void loadInvites();
    void loadVaults();
    void loadMembers();
    void loadPlans();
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
    <div class="modal-backdrop" {...backdropCloser(() => void requestClose())}>
      <div
        ref={dialogRef}
        class="modal accounts-modal admin-portal-modal"
        role="dialog"
        aria-modal="true"
        aria-label={section() === "admin" && props.isAdmin ? "Server Admin" : "Account & Sharing"}
        style="max-width: 860px; width: min(860px, 95vw)"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <div>
            <h3>{section() === "admin" && props.isAdmin ? "Server Admin" : "Account & Sharing"}</h3>
            <div class="muted" style="margin-top: 2px; font-size: 12px">
              {props.origin.replace(/^https?:\/\//, "")}
            </div>
          </div>
          <div class="row" style="gap: 8px; align-items: center">
            <Show when={props.isAdmin}>
              <div class="segmented accounts-mode-switch" role="tablist" aria-label="Account and admin sections">
                <button
                  type="button"
                  role="tab"
                  aria-selected={section() === "personal" ? "true" : "false"}
                  class={section() === "personal" ? "active" : ""}
                  data-section="personal"
                  onClick={() => switchSection("personal")}
                >
                  Account &amp; Sharing
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={section() === "admin" ? "true" : "false"}
                  class={section() === "admin" ? "active" : ""}
                  data-section="admin"
                  onClick={() => switchSection("admin")}
                >
                  Server Admin
                </button>
              </div>
            </Show>
            <button type="button" class="icon-btn" aria-label="Close" onClick={() => void requestClose()}><IconX size={14} /></button>
          </div>
        </div>

        <Show when={props.isAdmin && section() === "admin"}>
          <div class="admin-stats-strip">
            <button type="button" class="admin-stat-card" onClick={() => selectTab("vaults")}>
              <span class="admin-stat-num">{serverVaults().length}</span>
              <span class="admin-stat-label">Vaults</span>
            </button>
            <button type="button" class="admin-stat-card" onClick={() => selectTab("users")}>
              <span class="admin-stat-num">{users().length}</span>
              <span class="admin-stat-label">Users</span>
            </button>
            <button type="button" class="admin-stat-card" onClick={() => selectTab("invites")}>
              <span class="admin-stat-num">{invites().length}</span>
              <span class="admin-stat-label">Active Invites</span>
            </button>
            <button type="button" class="admin-stat-card" onClick={() => selectTab("invites")}>
              <span class="admin-stat-num">{allowSignup() ? "Open" : invites().length > 0 ? "Invite" : "Closed"}</span>
              <span class="admin-stat-label">Registration</span>
            </button>
          </div>
        </Show>

        <div class="accounts-tabs" role="tablist">
          <Show
            when={props.isAdmin && section() === "admin"}
            fallback={
              <>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab() === "account" ? "true" : "false"}
                  class={tab() === "account" ? "btn compact primary" : "btn compact"}
                  data-tab="account"
                  onClick={() => selectTab("account")}
                >
                  My Account
                </button>
                <Show when={canMembers()}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab() === "members" ? "true" : "false"}
                    class={tab() === "members" ? "btn compact primary" : "btn compact"}
                    data-tab="members"
                    onClick={() => selectTab("members")}
                  >
                    Members of {props.vault.title}
                  </button>
                </Show>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab() === "teams" ? "true" : "false"}
                  class={tab() === "teams" ? "btn compact primary" : "btn compact"}
                  data-tab="teams"
                  onClick={() => selectTab("teams")}
                >
                  Teams
                </button>
                <Show when={billingEnabled()}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab() === "plans" ? "true" : "false"}
                    class={tab() === "plans" ? "btn compact primary" : "btn compact"}
                    data-tab="plans"
                    onClick={() => selectTab("plans")}
                  >
                    Plans &amp; Billing
                  </button>
                </Show>
              </>
            }
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab() === "vaults" ? "true" : "false"}
              class={tab() === "vaults" ? "btn compact primary" : "btn compact"}
              data-tab="vaults"
              onClick={() => selectTab("vaults")}
            >
              Vaults ({serverVaults().length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab() === "users" ? "true" : "false"}
              class={tab() === "users" ? "btn compact primary" : "btn compact"}
              data-tab="users"
              onClick={() => selectTab("users")}
            >
              Users ({users().length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab() === "invites" ? "true" : "false"}
              class={tab() === "invites" ? "btn compact primary" : "btn compact"}
              data-tab="invites"
              onClick={() => selectTab("invites")}
            >
              Signup &amp; Invites
            </button>
            <Show when={enterpriseEnabled()}>
              <button
                type="button"
                role="tab"
                aria-selected={tab() === "enterprise" ? "true" : "false"}
                class={tab() === "enterprise" ? "btn compact primary" : "btn compact"}
                data-tab="enterprise"
                onClick={() => selectTab("enterprise")}
              >
                Enterprise &amp; Audit
              </button>
            </Show>
          </Show>
        </div>

        <Show when={tab() === "vaults" && props.isAdmin}>
          <ServerVaultsAdminTab
            origin={props.origin}
            activeVaultName={props.vault.name}
            vaultSearch={vaultSearch()}
            onChangeVaultSearch={setVaultSearch}
            newVaultTitle={newVaultTitle()}
            onChangeNewVaultTitle={setNewVaultTitle}
            onCreateVault={createServerVault}
            filteredVaults={filteredVaults()}
            users={users()}
            roles={ROLES}
            expandedVaultName={expandedVaultName()}
            onToggleExpandVault={(name) => {
              if (expandedVaultName() === name) {
                setExpandedVaultName(null);
              } else {
                setExpandedVaultName(name);
                void loadVaultMembers(name);
              }
            }}
            renamingVaultName={renamingVaultName()}
            renameVaultTitle={renameVaultTitle()}
            onStartRenameVault={(name, title) => {
              setRenamingVaultName(name);
              setRenameVaultTitle(title);
            }}
            onChangeRenameVaultTitle={setRenameVaultTitle}
            onSubmitRenameVault={(name) => void submitRenameVault(name)}
            onCancelRenameVault={() => setRenamingVaultName(null)}
            confirmArchiveVault={confirmArchiveVault()}
            onSetConfirmArchiveVault={setConfirmArchiveVault}
            onArchiveVault={(name) => void archiveServerVault(name)}
            vaultMembersMap={vaultMembersMap()}
            vaultMemberDraft={vaultMemberDraft()}
            onChangeVaultMemberDraft={(vaultName, patch) =>
              setVaultMemberDraft((prev) => ({
                ...prev,
                [vaultName]: { ...(prev[vaultName] ?? { username: "", role: "editor" }), ...patch },
              }))
            }
            onPutVaultMember={(vaultName, username, role) => putVaultMember(vaultName, username, role)}
            onRemoveVaultMember={(vaultName, userId) => void removeVaultMember(vaultName, userId)}
            onOpenVault={props.onOpenVault}
            onCloseModal={props.onClose}
          />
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
                ? "Open registration is locked on by your server startup settings and cannot be toggled here. New accounts start with their own private vault."
                : "New accounts start with their own private vault and cannot see existing vaults unless invited via Members."}
            </div>
            <Show when={allowSignupForced()}>
              <details class="accounts-cli-hint">
                <summary>Server startup option</summary>
                <div class="muted" style="font-size: 11px; margin-top: 4px">
                  Configured via <code>--allow-signup</code> when starting the server. Remove that startup flag to manage open registration from this screen.
                </div>
              </details>
            </Show>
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

          <details class="accounts-sso-disclosure" style="margin-top: 16px" open={adminProviders().length > 0 || provFormOpen()}>
            <summary class="accounts-section-title" style="cursor: pointer; list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 8px">
              <span>Single Sign-On &amp; External Providers</span>
              <span class="muted" style="font-size: 11px; font-weight: 400">
                {adminProviders().length > 0 ? `${adminProviders().length} configured` : "Optional · Trackr, Google, OIDC"}
              </span>
            </summary>
            <div style="margin-top: 8px">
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
                style="font-family: var(--font-mono); font-size: 11.5px"
              />
              <div class="row" style="gap: 6px">
                <input
                  class="input compact"
                  placeholder="OAuth Client ID"
                  value={provClientId()}
                  onInput={(e) => setProvClientId(e.currentTarget.value)}
                  style="flex: 1; font-family: var(--font-mono); font-size: 11.5px"
                />
                <input
                  class="input compact"
                  type="password"
                  placeholder="Client Secret (leave blank to keep)"
                  value={provClientSecret()}
                  onInput={(e) => setProvClientSecret(e.currentTarget.value)}
                  style="flex: 1; font-family: var(--font-mono); font-size: 11.5px"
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
            </div>
          </details>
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
          <AccountSecurityTab
            origin={props.origin}
            me={me()}
            accountEmailDraft={accountEmailDraft()}
            onChangeAccountEmail={(val) => {
              setAccountEmailTouched(true);
              setAccountEmailDraft(val);
            }}
            onSaveAccountEmail={saveAccountEmail}
            curPassword={curPassword()}
            nextPassword={nextPassword()}
            onChangeCurPassword={setCurPassword}
            onChangeNextPassword={setNextPassword}
            onChangeOwnPassword={changeOwnPassword}
            linkedIdentities={linkedIdentities()}
            publicProviders={publicProviders()}
            onUnlinkIdentity={(provider) => void unlinkIdentity(provider)}
            createdKey={createdKey()}
            apiKeys={apiKeys()}
            newKeyName={newKeyName()}
            onChangeNewKeyName={setNewKeyName}
            onCreateKey={createKey}
            onRevokeKey={(name) => void revokeKey(name)}
            onCopyText={copyText}
            sessions={sessions()}
            onRevokeOtherSessions={() => void revokeOtherSessions()}
            onRevokeSession={(s) => void revokeSession(s)}
          />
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

        <Show when={tab() === "enterprise" && props.isAdmin && enterpriseEnabled()}>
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

        <Show when={tab() === "plans" && billingEnabled()}>
          <PlansBillingPanel
            plansData={plansData()}
            isAdmin={props.isAdmin}
            users={users()}
            billingBusy={billingBusy()}
            offboxBusy={offboxBusy()}
            planSeatDraft={planSeatDraft()}
            onOpenBillingPortal={() => void openBillingPortal()}
            onStartCheckout={(plan, seats) => void startCheckout(plan, seats)}
            onToggleEnforcePlans={(checked) => void toggleEnforcePlans(checked)}
            onRunOffboxBackup={() => void runOffboxBackup()}
            onAssignUserPlan={(uid, plan, seats) => void assignUserPlan(uid, plan, seats)}
            onChangeSeatDraft={(uid, val) => setPlanSeatDraft((prev) => ({ ...prev, [uid]: val }))}
          />
        </Show>

        {notice() && <div class="accounts-notice muted">{notice()}</div>}
        {error() && <div class="login-error accounts-error">{error()}</div>}
      </div>
    </div>
  );
}
