import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import type { File } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { authHeaders, TrackrHttpError, trackrApi, vaultApiBase } from "./api";
import { cleanupTempExportFile, writeTempExportFile } from "./cache";
import {
  IconAlertCircle,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconCopy,
  IconDatabase,
  IconDownload,
  IconEdit,
  IconExternalLink,
  IconLayers,
  IconLink,
  IconLock,
  IconLogout,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconServer,
  IconShield,
  IconTrash,
  IconX,
} from "./Icons";
import { MONO_FONT_FAMILY, useTheme } from "./theme";
import {
  formatRelativeDate,
  type SavedServer,
  type ServerMeta,
  type ServerUser,
  type ServerVault,
  type SyncDeviceInfo,
} from "./types";

export type ServerAdminTab = "account" | "vaults" | "users" | "backups" | "info";

export interface ServerAdminModalProps {
  visible: boolean;
  onClose: () => void;
  server: SavedServer | null;
  initialTab?: ServerAdminTab;
  onVaultsChanged?: (vaults: ServerVault[]) => void;
  onSwitchVault?: (vault: ServerVault) => void;
  onSignedOut?: () => void;
}

interface ServerSession {
  id: string;
  created_at: string;
  current: boolean;
}

interface ServerApiKey {
  name: string;
  created_at: string;
}

interface VaultMember {
  user_id: number;
  username: string;
  role: string;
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

interface BackupInfo {
  filename: string;
  path: string;
  size_bytes: number;
  created_at: string;
}

const ROLES = ["owner", "editor", "viewer"] as const;
const INVITE_USE_PRESETS = [
  { label: "1 use", value: 1 },
  { label: "5 uses", value: 5 },
  { label: "10 uses", value: 10 },
  { label: "Unlimited", value: 0 },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function resolveResetLinkUrl(rawUrl: string, origin: string): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const cleanOrigin = (origin || "").trim().replace(/\/+$/, "");
  if (!cleanOrigin) return trimmed;
  if (trimmed.startsWith("/")) return `${cleanOrigin}${trimmed}`;
  if (trimmed.startsWith("?")) return `${cleanOrigin}/${trimmed}`;
  return trimmed;
}

async function adminRequest<T>(
  baseUrl: string,
  token: string | undefined,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const headers = authHeaders(
    token,
    body !== undefined ? { "Content-Type": "application/json" } : undefined,
  );
  try {
    const res = await fetch(`${cleanBase}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text || `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(text) as { error?: string; login?: string; view_only?: boolean };
        throw new TrackrHttpError(
          parsed.error || msg,
          res.status,
          parsed.login,
          Boolean(parsed.view_only),
        );
      } catch (err) {
        if (err instanceof TrackrHttpError) throw err;
        throw new TrackrHttpError(msg, res.status);
      }
    }
    if (!text.trim()) return {} as T;
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timer);
  }
}

export function ServerAdminModal({
  visible,
  onClose,
  server,
  initialTab,
  onVaultsChanged,
  onSwitchVault,
  onSignedOut,
}: ServerAdminModalProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [tab, setTab] = useState<ServerAdminTab>(initialTab ?? "account");
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Server capability detection
  const [serverMeta, setServerMeta] = useState<ServerMeta | null>(null);
  const [accountsSupported, setAccountsSupported] = useState(true);
  const [vaultsSupported, setVaultsSupported] = useState(true);

  // Account state
  const [me, setMe] = useState<ServerUser | null>(null);
  const [sessions, setSessions] = useState<ServerSession[]>([]);
  const [apiKeys, setApiKeys] = useState<ServerApiKey[]>([]);
  const [newKeyName, setNewKeyName] = useState("");
  const [createdKey, setCreatedKey] = useState<{ name: string; key: string } | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [accountEmail, setAccountEmail] = useState("");
  const [emailLoaded, setEmailLoaded] = useState(false);
  const [syncDevices, setSyncDevices] = useState<SyncDeviceInfo[]>([]);
  const [resetUserId, setResetUserId] = useState<number | null>(null);
  const [resetUserPassword, setResetUserPassword] = useState("");

  // Vaults & Members state
  const [vaults, setVaults] = useState<ServerVault[]>([]);
  const [newVaultName, setNewVaultName] = useState("");
  const [expandedVault, setExpandedVault] = useState<string | null>(null);
  const [membersByVault, setMembersByVault] = useState<Record<string, VaultMember[]>>({});
  const [memberDrafts, setMemberDrafts] = useState<Record<string, { username: string; role: string }>>({});
  const [renamingVault, setRenamingVault] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState("");

  // Users & Invites state (admin only)
  const [users, setUsers] = useState<ServerUser[]>([]);
  const [userSearch, setUserSearch] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserCanCreate, setNewUserCanCreate] = useState(false);
  const [invites, setInvites] = useState<ServerInvite[]>([]);
  const [allowSignup, setAllowSignup] = useState(false);
  const [allowSignupForced, setAllowSignupForced] = useState(false);
  const [inviteVault, setInviteVault] = useState("");
  const [inviteRole, setInviteRole] = useState<string>("editor");
  const [inviteMaxUses, setInviteMaxUses] = useState<number>(1);
  const [inviteCanCreate, setInviteCanCreate] = useState(true);

  // Backups state
  const [backupsDir, setBackupsDir] = useState("");
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [backupsError, setBackupsError] = useState("");
  const [downloadingBackup, setDownloadingBackup] = useState<string | null>(null);
  const [expandedBackup, setExpandedBackup] = useState<string | null>(null);

  const serverRef = useRef(server);
  serverRef.current = server;
  const onVaultsChangedRef = useRef(onVaultsChanged);
  onVaultsChangedRef.current = onVaultsChanged;
  const onSwitchVaultRef = useRef(onSwitchVault);
  onSwitchVaultRef.current = onSwitchVault;
  const onSignedOutRef = useRef(onSignedOut);
  onSignedOutRef.current = onSignedOut;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const serverId = server?.id ?? "";
  const serverUrl = server?.activeUrl ?? "";
  const serverVault = server?.activeVault ?? "";
  const serverMode = server?.mode ?? "single";
  const serverToken = server?.token ?? "";

  const origin = useMemo(() => serverUrl.replace(/\/+$/, ""), [serverUrl]);

  const serverCall = useCallback(
    <T,>(method: string, path: string, body?: unknown) => {
      const cur = serverRef.current;
      if (!cur) return Promise.reject(new Error("No active server"));
      return adminRequest<T>(origin, cur.token, method, path, body);
    },
    [origin, serverToken],
  );

  const vaultCall = useCallback(
    <T,>(method: string, path: string, body?: unknown) => {
      const cur = serverRef.current;
      if (!cur) return Promise.reject(new Error("No active server"));
      return adminRequest<T>(vaultApiBase(cur), cur.token, method, path, body);
    },
    [serverUrl, serverVault, serverMode, serverToken],
  );

  const copyText = useCallback(async (text: string, label: string) => {
    try {
      await Clipboard.setStringAsync(text);
      setNotice(`Copied ${label} to clipboard.`);
    } catch {
      setNotice(text);
    }
  }, []);

  const loadBackups = useCallback(async () => {
    if (!serverRef.current) return;
    setBackupsError("");
    try {
      const res = await vaultCall<{ directory?: string; backups?: BackupInfo[] }>(
        "GET",
        "/api/v1/backups",
      );
      setBackupsDir(res.directory || "");
      setBackups(Array.isArray(res.backups) ? res.backups : []);
    } catch (err) {
      if (err instanceof TrackrHttpError && (err.status === 404 || err.status === 403)) {
        setBackupsError("Backups are not available for your role or on this server.");
      } else {
        setBackupsError(err instanceof Error ? err.message : "Failed to load backups");
      }
    }
  }, [vaultCall]);

  const loadVaultMembers = useCallback(
    async (vaultName: string, opts?: { silentForbidden?: boolean }) => {
      try {
        const res = await serverCall<{ members?: VaultMember[] }>(
          "GET",
          `/api/v1/vaults/${encodeURIComponent(vaultName)}/members`,
        );
        setMembersByVault((prev) => ({
          ...prev,
          [vaultName]: Array.isArray(res.members) ? res.members : [],
        }));
      } catch (err) {
        if (opts?.silentForbidden && err instanceof TrackrHttpError && err.status === 403) {
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load vault members");
      }
    },
    [serverCall],
  );

  const loadAdminData = useCallback(async () => {
    const [uRes, invRes] = await Promise.all([
      serverCall<{ users?: ServerUser[] }>("GET", "/api/v1/users").catch(() => null),
      serverCall<{
        allow_signup?: boolean;
        allow_signup_forced?: boolean;
        invites?: ServerInvite[];
      }>("GET", "/api/v1/invites").catch(() => null),
    ]);
    if (uRes && Array.isArray(uRes.users)) {
      setUsers(uRes.users);
    }
    if (invRes) {
      setAllowSignup(Boolean(invRes.allow_signup));
      setAllowSignupForced(Boolean(invRes.allow_signup_forced));
      setInvites(Array.isArray(invRes.invites) ? invRes.invites : []);
    }
  }, [serverCall]);

  const loadAll = useCallback(async () => {
    const curServer = serverRef.current;
    if (!curServer) return;
    setLoading(true);
    setError("");
    setNotice("");

    try {
      // 1. Probe root meta
      const meta = await serverCall<ServerMeta>("GET", "/api/v1/meta?_live=1").catch(() => null);
      setServerMeta(meta);

      const isSingleVaultServer =
        curServer.mode === "single" ||
        (meta !== null && meta.mode !== "vaults" && !meta.accounts);

      // 2. Always load backups & synced devices
      void loadBackups();
      void trackrApi
        .listSyncDevices(curServer)
        .then((res) => setSyncDevices(Array.isArray(res.devices) ? res.devices : []))
        .catch(() => setSyncDevices([]));

      if (isSingleVaultServer) {
        setAccountsSupported(false);
        setVaultsSupported(false);
        setMe(null);
        setSessions([]);
        setApiKeys([]);
        setVaults([]);
        setEmailLoaded(false);
        setTab((prev) => (prev === "backups" || prev === "info" ? prev : "info"));
        return;
      }

      // 3. Probe /api/v1/auth/me (gracefully handle 404/401/403)
      let currentUser: ServerUser | null = null;
      let hasAccounts = false;
      let meBillingEmail: string | undefined;
      try {
        const meRes = await serverCall<{
          user?: ServerUser;
          account_plan?: { billing_email?: string };
        }>("GET", "/api/v1/auth/me");
        currentUser = meRes.user ?? null;
        hasAccounts = Boolean(currentUser);
        if (typeof meRes.account_plan?.billing_email === "string") {
          meBillingEmail = meRes.account_plan.billing_email;
        }
      } catch (err) {
        if (err instanceof TrackrHttpError && (err.status === 404 || err.status === 401 || err.status === 403)) {
          hasAccounts = false;
        } else {
          setError(err instanceof Error ? err.message : "Failed to load account info");
        }
      }

      setMe(currentUser);
      setAccountsSupported(hasAccounts);

      // 4. Load sessions, API keys, and recovery/billing email (/api/v1/plans) when authenticated
      if (hasAccounts && currentUser) {
        const [sessRes, keysRes, planRes] = await Promise.all([
          serverCall<{ sessions?: ServerSession[] }>("GET", "/api/v1/auth/sessions").catch(() => ({
            sessions: [],
          })),
          serverCall<{ keys?: ServerApiKey[] }>("GET", "/api/v1/auth/keys").catch(() => ({
            keys: [],
          })),
          trackrApi.getAccountPlan(curServer).catch(() => null),
        ]);
        setSessions(Array.isArray(sessRes.sessions) ? sessRes.sessions : []);
        setApiKeys(Array.isArray(keysRes.keys) ? keysRes.keys : []);
        if (planRes && planRes.account_plan && typeof planRes.account_plan.billing_email === "string") {
          setAccountEmail(planRes.account_plan.billing_email);
          setEmailLoaded(true);
        } else if (meBillingEmail !== undefined) {
          setAccountEmail(meBillingEmail);
          setEmailLoaded(true);
        }
      } else {
        setSessions([]);
        setApiKeys([]);
      }

      // 5. Load vaults
      try {
        const vRes = await serverCall<{ vaults?: ServerVault[] }>("GET", "/api/v1/vaults");
        const list = Array.isArray(vRes.vaults) ? vRes.vaults : [];
        setVaults(list);
        setVaultsSupported(true);

        // Only notify parent when vaults actually changed to avoid unnecessary SecureStore writes
        const prevVaults = curServer.vaults ?? [];
        const vaultsChanged =
          prevVaults.length !== list.length ||
          list.some((v, idx) => {
            const p = prevVaults[idx];
            return (
              !p ||
              p.name !== v.name ||
              p.title !== v.title ||
              p.path !== v.path ||
              p.role !== v.role
            );
          });
        if (vaultsChanged) {
          onVaultsChangedRef.current?.(list);
        }

        const activeVaultInfo = curServer.activeVault
          ? list.find((v) => v.name === curServer.activeVault)
          : undefined;
        if (activeVaultInfo) {
          const canManageMembers = Boolean(
            currentUser?.is_admin || activeVaultInfo.role === "owner",
          );
          if (canManageMembers) {
            setExpandedVault((prev) => prev ?? activeVaultInfo.name);
            void loadVaultMembers(activeVaultInfo.name, { silentForbidden: true });
          }
        }
      } catch (err) {
        if (err instanceof TrackrHttpError && (err.status === 404 || err.status === 401 || err.status === 403)) {
          setVaultsSupported(false);
          setVaults([]);
        }
      }

      // 6. Load admin users & invites if is_admin
      if (currentUser?.is_admin) {
        await loadAdminData();
      } else {
        setUsers([]);
        setInvites([]);
      }

      // Ensure selected tab is valid for current capabilities
      setTab((prev) => {
        if (!hasAccounts && (prev === "account" || prev === "users")) {
          return "info";
        }
        if (!currentUser?.is_admin && prev === "users") {
          return "account";
        }
        return prev;
      });
    } finally {
      setLoading(false);
    }
  }, [serverId, serverCall, loadBackups, loadVaultMembers, loadAdminData]);

  // Clear one-time created API key only when the modal closes (never during background refreshes)
  useEffect(() => {
    if (!visible) {
      setCreatedKey(null);
      setEmailLoaded(false);
    }
  }, [visible]);

  useEffect(() => {
    if (visible && serverId) {
      if (initialTab) setTab(initialTab);
      void loadAll();
    }
  }, [visible, serverId, serverVault, initialTab, loadAll]);

  const runAction = useCallback(async (tag: string, fn: () => Promise<void>) => {
    setBusyAction(tag);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction("");
    }
  }, []);

  // --- Account handlers ---

  const handleChangeOwnPassword = () => {
    if (!server || !currentPassword || nextPassword.length < 8) {
      setError("Enter your current password and a new password (8+ chars).");
      return;
    }
    void runAction("change_pw", async () => {
      const res = await trackrApi.changePassword(server, currentPassword, nextPassword);
      setCurrentPassword("");
      setNextPassword("");
      if (res.signed_out) {
        Alert.alert(
          "Password Updated",
          "Your password was changed and active sessions were signed out. Please sign in again with your new password.",
          [
            {
              text: "OK",
              onPress: () => {
                onSignedOutRef.current?.();
                onCloseRef.current();
              },
            },
          ],
          { cancelable: false },
        );
        return;
      }
      setNotice("Password updated.");
    });
  };

  const handleUpdateEmail = () => {
    if (!server) return;
    if (!emailLoaded && !accountEmail.trim()) {
      setError("Recovery email has not loaded yet. Enter an email address or refresh first.");
      return;
    }
    void runAction("update_email", async () => {
      await trackrApi.updateEmail(server, accountEmail);
      setEmailLoaded(true);
      setNotice("Account recovery email updated.");
    });
  };

  const handleRevokeSyncDevice = (d: SyncDeviceInfo) => {
    if (!server) return;
    Alert.alert("Revoke Synced Device?", `Device "${d.name || `#${d.device}`}" will stop syncing.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Revoke",
        style: "destructive",
        onPress: () => {
          void runAction(`dev_${d.device}`, async () => {
            await trackrApi.revokeSyncDevice(server, d.device);
            const res = await trackrApi.listSyncDevices(server).catch(() => ({ devices: [] }));
            setSyncDevices(res.devices ?? []);
            setNotice(`Revoked device "${d.name || `#${d.device}`}".`);
          });
        },
      },
    ]);
  };

  const handleAdminResetPassword = (u: ServerUser) => {
    if (!server || resetUserPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    void runAction(`reset_pw_${u.id}`, async () => {
      await trackrApi.adminSetUserPassword(server, u.id, resetUserPassword);
      setResetUserId(null);
      setResetUserPassword("");
      setNotice(`Updated password for "${u.username}".`);
    });
  };

  const handleAdminCopyResetLink = (u: ServerUser) => {
    if (!server) return;
    void runAction(`reset_link_${u.id}`, async () => {
      const res = await trackrApi.adminCreateResetLink(server, u.id);
      const val = res.reset_url ? resolveResetLinkUrl(res.reset_url, origin) : res.token || "";
      if (val) {
        await copyText(val, `reset link for ${u.username}`);
      } else {
        setNotice(`Generated password reset for ${u.username}.`);
      }
    });
  };

  const handleRevokeSession = (s: ServerSession) => {
    const title = s.current ? "Sign out current session?" : "Revoke session?";
    const msg = s.current
      ? "Revoking your active session will sign you out on this device."
      : "This device or browser will be signed out immediately.";
    Alert.alert(title, msg, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Revoke",
        style: "destructive",
        onPress: () => {
          void runAction(`sess_${s.id}`, async () => {
            await serverCall("DELETE", `/api/v1/auth/sessions/${encodeURIComponent(s.id)}`);
            if (s.current) {
              onSignedOut?.();
              onClose();
              return;
            }
            const res = await serverCall<{ sessions?: ServerSession[] }>("GET", "/api/v1/auth/sessions");
            setSessions(res.sessions ?? []);
            setNotice("Session revoked.");
          });
        },
      },
    ]);
  };

  const handleRevokeOtherSessions = () => {
    Alert.alert(
      "Revoke all other sessions?",
      "Every other signed-in browser or device will be logged out.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Revoke others",
          style: "destructive",
          onPress: () => {
            void runAction("sess_others", async () => {
              await serverCall("DELETE", "/api/v1/auth/sessions");
              const res = await serverCall<{ sessions?: ServerSession[] }>("GET", "/api/v1/auth/sessions");
              setSessions(res.sessions ?? []);
              setNotice("Signed out all other sessions.");
            });
          },
        },
      ],
    );
  };

  const handleCreateApiKey = () => {
    const name = newKeyName.trim();
    if (!name) return;
    void runAction("create_key", async () => {
      const res = await serverCall<{ name: string; key: string }>("POST", "/api/v1/auth/keys", {
        name,
      });
      setCreatedKey(res);
      setNewKeyName("");
      const kRes = await serverCall<{ keys?: ServerApiKey[] }>("GET", "/api/v1/auth/keys");
      setApiKeys(kRes.keys ?? []);
      setNotice(`Created API key "${res.name}". Copy it now — it will not be shown again.`);
    });
  };

  const handleRevokeApiKey = (name: string) => {
    Alert.alert("Revoke API key?", `Scripts using "${name}" will lose access.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Revoke",
        style: "destructive",
        onPress: () => {
          void runAction(`key_${name}`, async () => {
            await serverCall("DELETE", "/api/v1/auth/keys", { name });
            if (createdKey?.name === name) setCreatedKey(null);
            const kRes = await serverCall<{ keys?: ServerApiKey[] }>("GET", "/api/v1/auth/keys");
            setApiKeys(kRes.keys ?? []);
            setNotice(`Revoked API key "${name}".`);
          });
        },
      },
    ]);
  };

  // --- Vaults & Members handlers ---

  const handleCreateVault = () => {
    const name = newVaultName.trim();
    if (!name) return;
    void runAction("create_vault", async () => {
      await serverCall("POST", "/api/v1/vaults", { name });
      setNewVaultName("");
      const vRes = await serverCall<{ vaults?: ServerVault[] }>("GET", "/api/v1/vaults");
      const list = vRes.vaults ?? [];
      setVaults(list);
      onVaultsChangedRef.current?.(list);
      setNotice(`Created vault "${name}".`);
    });
  };

  const handleRenameVault = (vaultName: string) => {
    const title = renameTitle.trim();
    if (!title) return;
    void runAction(`rename_${vaultName}`, async () => {
      await serverCall("PATCH", `/api/v1/vaults/${encodeURIComponent(vaultName)}`, { title });
      setRenamingVault(null);
      setRenameTitle("");
      const vRes = await serverCall<{ vaults?: ServerVault[] }>("GET", "/api/v1/vaults");
      const list = vRes.vaults ?? [];
      setVaults(list);
      onVaultsChangedRef.current?.(list);
      setNotice(`Renamed vault to "${title}".`);
    });
  };

  const handleDeleteVault = (v: ServerVault) => {
    Alert.alert(
      `Archive "${v.title || v.name}"?`,
      "This removes the vault from active access on the server.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Archive",
          style: "destructive",
          onPress: () => {
            void runAction(`del_vault_${v.name}`, async () => {
              await serverCall("DELETE", `/api/v1/vaults/${encodeURIComponent(v.name)}`);
              if (expandedVault === v.name) setExpandedVault(null);
              const vRes = await serverCall<{ vaults?: ServerVault[] }>("GET", "/api/v1/vaults");
              const list = vRes.vaults ?? [];
              setVaults(list);
              onVaultsChangedRef.current?.(list);
              if (serverRef.current && v.name === serverRef.current.activeVault) {
                const fallbackVault = list.find((item) => item.name !== v.name);
                if (fallbackVault) {
                  onSwitchVaultRef.current?.(fallbackVault);
                }
              }
              setNotice(`Archived vault "${v.title || v.name}".`);
            });
          },
        },
      ],
    );
  };

  const handleToggleExpandVault = (vaultName: string) => {
    if (expandedVault === vaultName) {
      setExpandedVault(null);
    } else {
      setExpandedVault(vaultName);
      const v = vaults.find((item) => item.name === vaultName);
      const canManage = Boolean(me?.is_admin || v?.role === "owner");
      void loadVaultMembers(vaultName, { silentForbidden: !canManage });
    }
  };

  const handlePutMember = (vaultName: string, username: string, role: string) => {
    const clean = username.trim();
    if (!clean) return;
    void runAction(`put_mem_${vaultName}`, async () => {
      const res = await serverCall<{ members?: VaultMember[] }>(
        "PUT",
        `/api/v1/vaults/${encodeURIComponent(vaultName)}/members`,
        { username: clean, role },
      );
      setMembersByVault((prev) => ({ ...prev, [vaultName]: res.members ?? [] }));
      setMemberDrafts((prev) => ({ ...prev, [vaultName]: { username: "", role } }));
      setNotice(`Updated member "${clean}" (${role}).`);
    });
  };

  const handleRemoveMember = (vaultName: string, m: VaultMember) => {
    Alert.alert("Remove member?", `Remove "${m.username}" from this vault?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => {
          void runAction(`rm_mem_${m.user_id}`, async () => {
            const res = await serverCall<{ members?: VaultMember[] }>(
              "DELETE",
              `/api/v1/vaults/${encodeURIComponent(vaultName)}/members/${m.user_id}`,
            );
            setMembersByVault((prev) => ({ ...prev, [vaultName]: res.members ?? [] }));
            setNotice(`Removed "${m.username}".`);
          });
        },
      },
    ]);
  };

  // --- Users & Invites handlers ---

  const handleCreateUser = () => {
    const username = newUsername.trim();
    if (!username || !newUserPassword) return;
    void runAction("create_user", async () => {
      await serverCall("POST", "/api/v1/users", {
        username,
        password: newUserPassword,
        can_create_vaults: newUserCanCreate,
      });
      setNewUsername("");
      setNewUserPassword("");
      setNewUserCanCreate(false);
      await loadAdminData();
      setNotice(`Created user "${username}".`);
    });
  };

  const isCurrentAdminUser = (u: ServerUser): boolean => {
    if (me) {
      return u.id === me.id || u.username.toLowerCase() === me.username.toLowerCase();
    }
    if (server?.username) {
      return u.username.toLowerCase() === server.username.toLowerCase();
    }
    return false;
  };

  const executeToggleUserFlag = (
    u: ServerUser,
    key: "is_admin" | "disabled" | "can_create_vaults" | "mcp_allowed",
    nextVal: boolean,
  ) => {
    void runAction(`uflag_${u.id}_${key}`, async () => {
      await serverCall("PATCH", `/api/v1/users/${u.id}`, { [key]: nextVal });
      const res = await serverCall<{ users?: ServerUser[] }>("GET", "/api/v1/users").catch(
        () => null,
      );
      if (res?.users) setUsers(res.users);
    });
  };

  const handleToggleUserFlag = (
    u: ServerUser,
    key: "is_admin" | "disabled" | "can_create_vaults" | "mcp_allowed",
    nextVal: boolean,
  ) => {
    if (
      isCurrentAdminUser(u) &&
      ((key === "is_admin" && !nextVal) || (key === "disabled" && nextVal))
    ) {
      Alert.alert(
        "Self-lockout prevented",
        "You cannot remove your own admin privileges or disable your own account.",
      );
      return;
    }
    if (key === "is_admin") {
      Alert.alert(
        nextVal ? `Grant Admin to "${u.username}"?` : `Remove Admin from "${u.username}"?`,
        nextVal
          ? "Server administrators can manage all users, vaults, invites, and backups."
          : "This user will lose server administrator privileges.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: nextVal ? "Grant Admin" : "Remove Admin",
            style: nextVal ? "default" : "destructive",
            onPress: () => executeToggleUserFlag(u, key, nextVal),
          },
        ],
      );
      return;
    }
    if (key === "disabled") {
      Alert.alert(
        nextVal ? `Disable "${u.username}"?` : `Re-enable "${u.username}"?`,
        nextVal
          ? "This user will be locked out and unable to sign in or sync until re-enabled."
          : "This user will be able to sign in and access their vaults again.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: nextVal ? "Disable User" : "Re-enable",
            style: nextVal ? "destructive" : "default",
            onPress: () => executeToggleUserFlag(u, key, nextVal),
          },
        ],
      );
      return;
    }
    executeToggleUserFlag(u, key, nextVal);
  };

  const backupDownloadUrl = (filename: string): string => {
    const cur = serverRef.current;
    if (!cur) return `/api/v1/backups/${encodeURIComponent(filename)}`;
    return `${vaultApiBase(cur).replace(/\/+$/, "")}/api/v1/backups/${encodeURIComponent(filename)}`;
  };

  const buildBackupRestoreCommand = (b: BackupInfo): string => {
    const srcPath =
      b.path || (backupsDir ? `${backupsDir.replace(/\/+$/, "")}/${b.filename}` : b.filename);
    return `# Stop the Trackr server first, then restore:\ncp "${srcPath}" /path/to/your-vault.trackr`;
  };

  const handleDownloadBackup = async (b: BackupInfo) => {
    const cur = serverRef.current;
    if (!cur || downloadingBackup) return;
    setDownloadingBackup(b.filename);
    setError("");
    let out: File | null = null;
    try {
      const url = backupDownloadUrl(b.filename);
      const bytes = await trackrApi.downloadAuthenticatedBlob(cur, url);
      out = await writeTempExportFile("backup", b.filename, bytes);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(out.uri, {
          mimeType: "application/octet-stream",
          dialogTitle: b.filename,
        });
      } else {
        await Share.share({ url: out.uri, title: b.filename });
      }
      setNotice(`Downloaded "${b.filename}".`);
    } catch (err) {
      Alert.alert(
        "Download failed",
        err instanceof Error ? err.message : "Could not download backup snapshot.",
      );
    } finally {
      cleanupTempExportFile(out);
      setDownloadingBackup(null);
    }
  };

  const handleToggleAllowSignup = (nextVal: boolean) => {
    void runAction("toggle_signup", async () => {
      const res = await serverCall<{ allow_signup: boolean; allow_signup_forced?: boolean }>(
        "PATCH",
        "/api/v1/server/settings",
        { allow_signup: nextVal },
      );
      setAllowSignup(Boolean(res.allow_signup));
      setAllowSignupForced(Boolean(res.allow_signup_forced));
      setNotice(
        res.allow_signup
          ? "Open self-registration enabled."
          : "Open self-registration disabled.",
      );
    });
  };

  const handleCreateInvite = () => {
    void runAction("create_invite", async () => {
      const created = await serverCall<ServerInvite>("POST", "/api/v1/invites", {
        vault: inviteVault,
        role: inviteVault ? inviteRole : "",
        can_create_vaults: inviteCanCreate,
        max_uses: inviteMaxUses,
      });
      await loadAdminData();
      setNotice(`Created invite code ${created.code}.`);
    });
  };

  const handleRevokeInvite = (code: string) => {
    void runAction(`inv_${code}`, async () => {
      await serverCall("DELETE", `/api/v1/invites/${encodeURIComponent(code)}`);
      await loadAdminData();
      setNotice(`Revoked invite ${code}.`);
    });
  };

  // --- Backups handlers ---

  const handleCreateBackup = () => {
    void runAction("create_backup", async () => {
      const res = await vaultCall<{ backup?: BackupInfo }>("POST", "/api/v1/backups");
      await loadBackups();
      setNotice(
        res.backup
          ? `Backup created: ${res.backup.filename} (${formatBytes(res.backup.size_bytes)})`
          : "Backup created.",
      );
    });
  };

  const availableTabs = useMemo<{ id: ServerAdminTab; label: string }[]>(() => {
    if (!accountsSupported && !vaultsSupported) {
      return [
        { id: "info", label: "Server Info" },
        { id: "backups", label: "Backups" },
      ];
    }
    const list: { id: ServerAdminTab; label: string }[] = [];
    if (accountsSupported) list.push({ id: "account", label: "Account" });
    else list.push({ id: "info", label: "Server Info" });
    if (vaultsSupported) list.push({ id: "vaults", label: "Vaults & Members" });
    if (me?.is_admin) list.push({ id: "users", label: "Users & Invites" });
    list.push({ id: "backups", label: "Backups" });
    return list;
  }, [accountsSupported, vaultsSupported, me?.is_admin]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) => u.username.toLowerCase().includes(q));
  }, [users, userSearch]);

  const canCreateVaults = !accountsSupported || Boolean(me?.is_admin || me?.can_create_vaults);
  const activeVaultInfo = useMemo(
    () => (server?.activeVault ? vaults.find((v) => v.name === server.activeVault) : undefined),
    [vaults, server?.activeVault],
  );
  const canManageActiveVault =
    !accountsSupported ||
    Boolean(me?.is_admin || !activeVaultInfo?.role || activeVaultInfo.role === "owner");

  if (!visible || !server) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[
          styles.root,
          {
            backgroundColor: theme.bg,
            paddingTop: insets.top,
            paddingBottom: Math.max(8, insets.bottom),
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* Top Bar */}
        <View style={[styles.topBar, { borderBottomColor: theme.border }]}>
          <View style={[styles.topIconBox, { backgroundColor: theme.accentBg }]}>
            <IconServer size={18} color={theme.accent} />
          </View>
          <View style={styles.flex1}>
            <Text style={[styles.topTitle, { color: theme.text }]} numberOfLines={1}>
              {server.name || "Server Admin"}
            </Text>
            <Text style={[styles.topSub, { color: theme.textMuted }]} numberOfLines={1}>
              {origin}
              {server.activeVault ? ` · ${server.activeVaultTitle || server.activeVault}` : ""}
            </Text>
          </View>
          <Pressable
            onPress={() => void loadAll()}
            disabled={loading}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Refresh"
            style={({ pressed }) => [
              styles.iconBtn,
              { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
            ]}
          >
            {loading ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <IconRefresh size={16} color={theme.textSoft} />
            )}
          </Pressable>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Close"
            style={({ pressed }) => [
              styles.iconBtn,
              { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
            ]}
          >
            <IconX size={16} color={theme.textSoft} />
          </Pressable>
        </View>

        {/* Tab Bar */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={[styles.tabBar, { borderBottomColor: theme.border, backgroundColor: theme.sidebar }]}
          contentContainerStyle={styles.tabBarContent}
        >
          {availableTabs.map((t) => {
            const active = tab === t.id;
            return (
              <Pressable
                key={t.id}
                onPress={() => {
                  setTab(t.id);
                  setError("");
                  setNotice("");
                }}
                style={[
                  styles.tabChip,
                  {
                    backgroundColor: active ? theme.accentBg : "transparent",
                    borderColor: active ? theme.accentBorder : theme.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.tabChipText,
                    { color: active ? theme.accent : theme.textSoft },
                  ]}
                >
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Notice / Error Banners */}
        {error ? (
          <View style={[styles.banner, { backgroundColor: theme.errBg, borderColor: theme.err }]}>
            <IconAlertCircle size={15} color={theme.err} />
            <Text style={[styles.bannerText, { color: theme.err }]}>{error}</Text>
            <Pressable onPress={() => setError("")} hitSlop={8}>
              <IconX size={14} color={theme.err} />
            </Pressable>
          </View>
        ) : null}

        {notice ? (
          <View style={[styles.banner, { backgroundColor: theme.okBg, borderColor: theme.ok }]}>
            <IconCheck size={15} color={theme.ok} />
            <Text style={[styles.bannerText, { color: theme.ok }]}>{notice}</Text>
            <Pressable onPress={() => setNotice("")} hitSlop={8}>
              <IconX size={14} color={theme.ok} />
            </Pressable>
          </View>
        ) : null}

        {/* Content */}
        <ScrollView
          style={styles.flex1}
          contentContainerStyle={styles.scrollPad}
          keyboardShouldPersistTaps="handled"
        >
          {/* ---------------- SERVER INFO (Single-vault / Non-auth) ---------------- */}
          {tab === "info" ? (
            <View style={styles.sectionStack}>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.cardTitleRow}>
                  <IconServer size={16} color={theme.accent} />
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    Single-Vault Server
                  </Text>
                </View>
                <Text style={[styles.bodyMuted, { color: theme.textMuted }]}>
                  This Trackr instance runs without multi-user accounts or vault management. Server metadata and vault backups are available below.
                </Text>

                <View style={[styles.kvList, { borderTopColor: theme.border }]}>
                  <View style={styles.kvRow}>
                    <Text style={[styles.kvKey, { color: theme.textMuted }]}>Name</Text>
                    <Text style={[styles.kvVal, { color: theme.text }]}>
                      {serverMeta?.name || server.name || "Trackr"}
                    </Text>
                  </View>
                  <View style={styles.kvRow}>
                    <Text style={[styles.kvKey, { color: theme.textMuted }]}>Endpoint</Text>
                    <Text style={[styles.kvVal, { color: theme.text }]} numberOfLines={1}>
                      {origin}
                    </Text>
                  </View>
                  <View style={styles.kvRow}>
                    <Text style={[styles.kvKey, { color: theme.textMuted }]}>Mode</Text>
                    <Text style={[styles.kvVal, { color: theme.text }]}>
                      {serverMeta?.mode || server.mode || "single"}
                    </Text>
                  </View>
                  {serverMeta?.version ? (
                    <View style={styles.kvRow}>
                      <Text style={[styles.kvKey, { color: theme.textMuted }]}>Version</Text>
                      <Text style={[styles.kvVal, { color: theme.text }]}>
                        {serverMeta.version}
                      </Text>
                    </View>
                  ) : null}
                  {serverMeta?.protocol ? (
                    <View style={styles.kvRow}>
                      <Text style={[styles.kvKey, { color: theme.textMuted }]}>Protocol</Text>
                      <Text style={[styles.kvVal, { color: theme.text }]}>
                        {serverMeta.protocol}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </View>
          ) : null}

          {/* ---------------- ACCOUNT TAB ---------------- */}
          {tab === "account" ? (
            <View style={styles.sectionStack}>
              {me ? (
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <View style={styles.rowBetween}>
                    <View style={styles.rowGap}>
                      <View style={[styles.avatarCircle, { backgroundColor: theme.accentBg }]}>
                        <Text style={[styles.avatarText, { color: theme.accent }]}>
                          {(me.username || "?").slice(0, 1).toUpperCase()}
                        </Text>
                      </View>
                      <View>
                        <Text style={[styles.cardTitle, { color: theme.text }]}>
                          {me.username}
                        </Text>
                        <Text style={[styles.subText, { color: theme.textMuted }]}>
                          {[
                            me.is_admin ? "Administrator" : "Member",
                            me.can_create_vaults ? "Can create vaults" : null,
                            me.mcp_allowed ? "API keys enabled" : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                      </View>
                    </View>
                    <View
                      style={[
                        styles.roleBadge,
                        { backgroundColor: me.is_admin ? theme.accentBg : theme.pillBg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.roleBadgeText,
                          { color: me.is_admin ? theme.accent : theme.textSoft },
                        ]}
                      >
                        {me.is_admin ? "ADMIN" : "USER"}
                      </Text>
                    </View>
                  </View>
                </View>
              ) : null}

              {/* Change Password & Recovery Email */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.cardTitleRow}>
                  <IconLock size={15} color={theme.accent} />
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    Password &amp; Recovery Email
                  </Text>
                </View>

                <View style={styles.inlineForm}>
                  <TextInput
                    keyboardAppearance={theme.mode}
                    value={accountEmail}
                    onChangeText={setAccountEmail}
                    placeholder="Recovery email (e.g. you@example.com)"
                    placeholderTextColor={theme.textDim}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    style={[
                      styles.input,
                      styles.flex1,
                      {
                        backgroundColor: theme.bgInput,
                        borderColor: theme.border,
                        color: theme.text,
                      },
                    ]}
                  />
                  <Pressable
                    onPress={handleUpdateEmail}
                    disabled={busyAction === "update_email" || (!emailLoaded && !accountEmail.trim())}
                    style={[
                      styles.primaryBtn,
                      {
                        backgroundColor: theme.accent,
                        opacity: !emailLoaded && !accountEmail.trim() ? 0.5 : 1,
                      },
                    ]}
                  >
                    {busyAction === "update_email" ? (
                      <ActivityIndicator size="small" color={theme.accentText} />
                    ) : (
                      <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>Save</Text>
                    )}
                  </Pressable>
                </View>

                <TextInput
                  keyboardAppearance={theme.mode}
                  value={currentPassword}
                  onChangeText={setCurrentPassword}
                  placeholder="Current password"
                  placeholderTextColor={theme.textDim}
                  secureTextEntry
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.bgInput,
                      borderColor: theme.border,
                      color: theme.text,
                    },
                  ]}
                />
                <View style={styles.inlineForm}>
                  <TextInput
                    keyboardAppearance={theme.mode}
                    value={nextPassword}
                    onChangeText={setNextPassword}
                    placeholder="New password (8+ chars)"
                    placeholderTextColor={theme.textDim}
                    secureTextEntry
                    style={[
                      styles.input,
                      styles.flex1,
                      {
                        backgroundColor: theme.bgInput,
                        borderColor: theme.border,
                        color: theme.text,
                      },
                    ]}
                  />
                  <Pressable
                    onPress={handleChangeOwnPassword}
                    disabled={!currentPassword || nextPassword.length < 8 || busyAction === "change_pw"}
                    style={[
                      styles.primaryBtn,
                      {
                        backgroundColor: theme.accent,
                        opacity: !currentPassword || nextPassword.length < 8 ? 0.5 : 1,
                      },
                    ]}
                  >
                    {busyAction === "change_pw" ? (
                      <ActivityIndicator size="small" color={theme.accentText} />
                    ) : (
                      <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>Update</Text>
                    )}
                  </Pressable>
                </View>
              </View>

              {/* Synced Devices */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.cardTitleRow}>
                  <IconServer size={15} color={theme.accent} />
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    Synced Devices ({syncDevices.length})
                  </Text>
                </View>
                {syncDevices.length === 0 ? (
                  <Text style={[styles.bodyMuted, { color: theme.textMuted }]}>
                    No synced replica devices registered for this vault.
                  </Text>
                ) : (
                  syncDevices.map((d) => (
                    <View key={d.device} style={[styles.listRow, { borderTopColor: theme.rowSep }]}>
                      <View style={styles.flex1}>
                        <Text style={[styles.itemTitle, { color: theme.text }]} numberOfLines={1}>
                          {d.name || `Device #${d.device}`}
                        </Text>
                        <Text style={[styles.subText, { color: theme.textMuted }]}>
                          {d.last_seen ? `Last seen ${formatRelativeDate(d.last_seen)}` : `ID #${d.device}`}
                          {d.revoked ? " · Revoked" : ""}
                        </Text>
                      </View>
                      {!d.revoked && canManageActiveVault && (
                        <Pressable
                          onPress={() => handleRevokeSyncDevice(d)}
                          disabled={busyAction === `dev_${d.device}`}
                          style={[styles.smallOutlineBtn, { borderColor: theme.borderStrong }]}
                        >
                          <IconTrash size={13} color={theme.err} />
                          <Text style={[styles.smallBtnText, { color: theme.err }]}>Revoke</Text>
                        </Pressable>
                      )}
                    </View>
                  ))
                )}
              </View>

              {/* Active Sessions */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.rowBetween}>
                  <View style={styles.rowGap}>
                    <IconLock size={15} color={theme.accent} />
                    <Text style={[styles.cardTitle, { color: theme.text }]}>
                      Active Sessions ({sessions.length})
                    </Text>
                  </View>
                  {sessions.filter((s) => !s.current).length > 0 ? (
                    <Pressable
                      onPress={handleRevokeOtherSessions}
                      disabled={busyAction === "sess_others"}
                      style={[styles.smallDangerBtn, { backgroundColor: theme.errBg }]}
                    >
                      <Text style={[styles.smallDangerText, { color: theme.err }]}>
                        Revoke others
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {sessions.length === 0 ? (
                  <Text style={[styles.bodyMuted, { color: theme.textMuted }]}>
                    No active sessions returned by the server.
                  </Text>
                ) : (
                  sessions.map((s) => (
                    <View
                      key={s.id}
                      style={[styles.listRow, { borderTopColor: theme.rowSep }]}
                    >
                      <View style={styles.flex1}>
                        <View style={styles.rowGap}>
                          <Text style={[styles.itemTitle, { color: theme.text }]} numberOfLines={1}>
                            {s.id.slice(0, 12)}
                          </Text>
                          {s.current ? (
                            <Text
                              style={[
                                styles.pillTag,
                                { color: theme.ok, backgroundColor: theme.okBg },
                              ]}
                            >
                              Current
                            </Text>
                          ) : null}
                        </View>
                        <Text style={[styles.subText, { color: theme.textMuted }]}>
                          Started {formatRelativeDate(s.created_at)}
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => handleRevokeSession(s)}
                        disabled={busyAction === `sess_${s.id}`}
                        style={[styles.smallOutlineBtn, { borderColor: theme.borderStrong }]}
                      >
                        <IconLogout size={13} color={theme.err} />
                        <Text style={[styles.smallBtnText, { color: theme.err }]}>Revoke</Text>
                      </Pressable>
                    </View>
                  ))
                )}
              </View>

              {/* API Keys */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.cardTitleRow}>
                  <IconShield size={15} color={theme.accent} />
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    API Keys ({apiKeys.length})
                  </Text>
                </View>

                {me && !me.mcp_allowed ? (
                  <Text style={[styles.bodyMuted, { color: theme.textMuted }]}>
                    API key creation is disabled for this account. Ask an administrator to enable MCP / API key access.
                  </Text>
                ) : (
                  <>
                    <View style={styles.inlineForm}>
                      <TextInput
                        keyboardAppearance={theme.mode}
                        value={newKeyName}
                        onChangeText={setNewKeyName}
                        placeholder="New key label (e.g. CLI script)"
                        placeholderTextColor={theme.textDim}
                        style={[
                          styles.input,
                          styles.flex1,
                          {
                            backgroundColor: theme.bgInput,
                            borderColor: theme.border,
                            color: theme.text,
                          },
                        ]}
                      />
                      <Pressable
                        onPress={handleCreateApiKey}
                        disabled={!newKeyName.trim() || busyAction === "create_key"}
                        style={[
                          styles.primaryBtn,
                          {
                            backgroundColor: theme.accent,
                            opacity: !newKeyName.trim() ? 0.5 : 1,
                          },
                        ]}
                      >
                        {busyAction === "create_key" ? (
                          <ActivityIndicator size="small" color={theme.accentText} />
                        ) : (
                          <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                            Create
                          </Text>
                        )}
                      </Pressable>
                    </View>

                    {createdKey ? (
                      <View
                        style={[
                          styles.secretBox,
                          { backgroundColor: theme.okBg, borderColor: theme.ok },
                        ]}
                      >
                        <View style={styles.rowBetween}>
                          <Text style={[styles.secretTitle, { color: theme.ok }]}>
                            New key: {createdKey.name}
                          </Text>
                          <View style={styles.rowGap}>
                            <Pressable
                              onPress={() => void copyText(createdKey.key, "API key")}
                              style={[styles.smallOutlineBtn, { borderColor: theme.ok }]}
                            >
                              <IconCopy size={13} color={theme.ok} />
                              <Text style={[styles.smallBtnText, { color: theme.ok }]}>Copy</Text>
                            </Pressable>
                            <Pressable onPress={() => setCreatedKey(null)} hitSlop={8}>
                              <IconX size={14} color={theme.ok} />
                            </Pressable>
                          </View>
                        </View>
                        <Text
                          selectable
                          style={[styles.monoText, { color: theme.text }]}
                        >
                          {createdKey.key}
                        </Text>
                      </View>
                    ) : null}

                    {apiKeys.length === 0 ? (
                      <Text style={[styles.bodyMuted, { color: theme.textMuted }]}>
                        No API keys created yet.
                      </Text>
                    ) : (
                      apiKeys.map((k) => (
                        <View
                          key={k.name}
                          style={[styles.listRow, { borderTopColor: theme.rowSep }]}
                        >
                          <View style={styles.flex1}>
                            <Text style={[styles.itemTitle, { color: theme.text }]}>
                              {k.name}
                            </Text>
                            <Text style={[styles.subText, { color: theme.textMuted }]}>
                              Created {formatRelativeDate(k.created_at)}
                            </Text>
                          </View>
                          <Pressable
                            onPress={() => handleRevokeApiKey(k.name)}
                            disabled={busyAction === `key_${k.name}`}
                            style={[styles.smallOutlineBtn, { borderColor: theme.borderStrong }]}
                          >
                            <IconTrash size={13} color={theme.err} />
                            <Text style={[styles.smallBtnText, { color: theme.err }]}>Revoke</Text>
                          </Pressable>
                        </View>
                      ))
                    )}
                  </>
                )}
              </View>
            </View>
          ) : null}

          {/* ---------------- VAULTS & MEMBERS TAB ---------------- */}
          {tab === "vaults" ? (
            <View style={styles.sectionStack}>
              {/* Create new vault */}
              {canCreateVaults ? (
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <View style={styles.cardTitleRow}>
                    <IconPlus size={15} color={theme.accent} />
                    <Text style={[styles.cardTitle, { color: theme.text }]}>Create Vault</Text>
                  </View>
                  <View style={styles.inlineForm}>
                    <TextInput
                      keyboardAppearance={theme.mode}
                      value={newVaultName}
                      onChangeText={setNewVaultName}
                      placeholder="Vault name..."
                      placeholderTextColor={theme.textDim}
                      style={[
                        styles.input,
                        styles.flex1,
                        {
                          backgroundColor: theme.bgInput,
                          borderColor: theme.border,
                          color: theme.text,
                        },
                      ]}
                    />
                    <Pressable
                      onPress={handleCreateVault}
                      disabled={!newVaultName.trim() || busyAction === "create_vault"}
                      style={[
                        styles.primaryBtn,
                        {
                          backgroundColor: theme.accent,
                          opacity: !newVaultName.trim() ? 0.5 : 1,
                        },
                      ]}
                    >
                      {busyAction === "create_vault" ? (
                        <ActivityIndicator size="small" color={theme.accentText} />
                      ) : (
                        <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                          Create
                        </Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              ) : null}

              {/* Vaults list */}
              {vaults.length === 0 ? (
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <Text style={[styles.bodyMuted, { color: theme.textMuted }]}>
                    No vaults found on this server.
                  </Text>
                </View>
              ) : (
                vaults.map((v) => {
                  const isCurrent = server.activeVault === v.name;
                  const canManageVault = Boolean(me?.is_admin || v.role === "owner");
                  const isExpanded = canManageVault && expandedVault === v.name;
                  const isRenaming = canManageVault && renamingVault === v.name;
                  const vMembers = membersByVault[v.name] ?? [];
                  const draft = memberDrafts[v.name] ?? { username: "", role: "editor" };

                  return (
                    <View
                      key={v.name}
                      style={[
                        styles.card,
                        {
                          backgroundColor: theme.bgCard,
                          borderColor: isCurrent ? theme.accentBorder : theme.border,
                        },
                      ]}
                    >
                      {isRenaming ? (
                        <View style={styles.inlineForm}>
                          <TextInput
                            keyboardAppearance={theme.mode}
                            value={renameTitle}
                            onChangeText={setRenameTitle}
                            autoFocus
                            style={[
                              styles.input,
                              styles.flex1,
                              {
                                backgroundColor: theme.bgInput,
                                borderColor: theme.accentBorder,
                                color: theme.text,
                              },
                            ]}
                          />
                          <Pressable
                            onPress={() => handleRenameVault(v.name)}
                            style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                          >
                            <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                              Save
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              setRenamingVault(null);
                              setRenameTitle("");
                            }}
                            style={[styles.smallOutlineBtn, { borderColor: theme.borderStrong }]}
                          >
                            <IconX size={14} color={theme.textSoft} />
                          </Pressable>
                        </View>
                      ) : (
                        <View style={styles.rowBetween}>
                          <Pressable
                            disabled={!canManageVault}
                            onPress={() => {
                              if (canManageVault) handleToggleExpandVault(v.name);
                            }}
                            style={[styles.rowGap, styles.flex1]}
                          >
                            {canManageVault ? (
                              isExpanded ? (
                                <IconChevronDown size={15} color={theme.textSoft} />
                              ) : (
                                <IconChevronRight size={15} color={theme.textSoft} />
                              )
                            ) : null}
                            <IconLayers size={16} color={isCurrent ? theme.accent : theme.textSoft} />
                            <View style={styles.flex1}>
                              <View style={styles.rowGap}>
                                <Text style={[styles.itemTitle, { color: theme.text }]} numberOfLines={1}>
                                  {v.title || v.name}
                                </Text>
                                {isCurrent ? (
                                  <Text
                                    style={[
                                      styles.pillTag,
                                      { color: theme.accent, backgroundColor: theme.accentBg },
                                    ]}
                                  >
                                    Active
                                  </Text>
                                ) : null}
                              </View>
                              <Text style={[styles.subText, { color: theme.textMuted }]}>
                                {v.path}
                                {v.role ? ` · ${v.role}` : ""}
                              </Text>
                            </View>
                          </Pressable>

                          <View style={styles.actionIcons}>
                            {onSwitchVault && !isCurrent ? (
                              <Pressable
                                onPress={() => {
                                  onSwitchVault(v);
                                  onClose();
                                }}
                                hitSlop={6}
                                style={[styles.iconBtnSmall, { backgroundColor: theme.accentBg }]}
                              >
                                <IconExternalLink size={14} color={theme.accent} />
                              </Pressable>
                            ) : null}
                            {canManageVault ? (
                              <>
                                <Pressable
                                  onPress={() => {
                                    setRenamingVault(v.name);
                                    setRenameTitle(v.title || v.name);
                                  }}
                                  hitSlop={6}
                                  style={[styles.iconBtnSmall, { backgroundColor: theme.pillBg }]}
                                >
                                  <IconEdit size={14} color={theme.textSoft} />
                                </Pressable>
                                <Pressable
                                  onPress={() => handleDeleteVault(v)}
                                  hitSlop={6}
                                  style={[styles.iconBtnSmall, { backgroundColor: theme.errBg }]}
                                >
                                  <IconTrash size={14} color={theme.err} />
                                </Pressable>
                              </>
                            ) : null}
                          </View>
                        </View>
                      )}

                      {isExpanded ? (
                        <View style={[styles.membersBox, { borderTopColor: theme.border }]}>
                          <Text style={[styles.miniHeading, { color: theme.textMuted }]}>
                            VAULT MEMBERS ({vMembers.length})
                          </Text>

                          {/* Add member */}
                          <View style={styles.inlineForm}>
                            <TextInput
                              keyboardAppearance={theme.mode}
                              value={draft.username}
                              onChangeText={(val) =>
                                setMemberDrafts((prev) => ({
                                  ...prev,
                                  [v.name]: { ...draft, username: val },
                                }))
                              }
                              placeholder="Username..."
                              placeholderTextColor={theme.textDim}
                              autoCapitalize="none"
                              style={[
                                styles.input,
                                styles.flex1,
                                {
                                  backgroundColor: theme.bgInput,
                                  borderColor: theme.border,
                                  color: theme.text,
                                },
                              ]}
                            />
                            <Pressable
                              onPress={() =>
                                handlePutMember(v.name, draft.username, draft.role)
                              }
                              disabled={!draft.username.trim()}
                              style={[
                                styles.primaryBtn,
                                {
                                  backgroundColor: theme.accent,
                                  opacity: !draft.username.trim() ? 0.5 : 1,
                                },
                              ]}
                            >
                              <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                                Add
                              </Text>
                            </Pressable>
                          </View>

                          {/* Role picker for new member */}
                          <View style={styles.rolePickerRow}>
                            {ROLES.map((r) => {
                              const sel = draft.role === r;
                              return (
                                <Pressable
                                  key={r}
                                  onPress={() =>
                                    setMemberDrafts((prev) => ({
                                      ...prev,
                                      [v.name]: { ...draft, role: r },
                                    }))
                                  }
                                  style={[
                                    styles.roleChip,
                                    {
                                      backgroundColor: sel ? theme.accentBg : theme.pillBg,
                                      borderColor: sel ? theme.accentBorder : "transparent",
                                    },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.roleChipText,
                                      { color: sel ? theme.accent : theme.textSoft },
                                    ]}
                                  >
                                    {r}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>

                          {/* Members list */}
                          {vMembers.map((m) => (
                            <View
                              key={m.user_id}
                              style={[styles.memberRow, { borderTopColor: theme.rowSep }]}
                            >
                              <Text style={[styles.itemTitle, { color: theme.text, flex: 1 }]}>
                                {m.username}
                              </Text>
                              <View style={styles.rolePickerRow}>
                                {ROLES.map((r) => {
                                  const active = m.role === r;
                                  return (
                                    <Pressable
                                      key={r}
                                      onPress={() => {
                                        if (!active) handlePutMember(v.name, m.username, r);
                                      }}
                                      style={[
                                        styles.roleChipTiny,
                                        {
                                          backgroundColor: active ? theme.accentBg : theme.pillBg,
                                          borderColor: active ? theme.accentBorder : "transparent",
                                        },
                                      ]}
                                    >
                                      <Text
                                        style={[
                                          styles.roleChipTinyText,
                                          { color: active ? theme.accent : theme.textMuted },
                                        ]}
                                      >
                                        {r}
                                      </Text>
                                    </Pressable>
                                  );
                                })}
                              </View>
                              <Pressable
                                onPress={() => handleRemoveMember(v.name, m)}
                                hitSlop={6}
                                style={[styles.iconBtnSmall, { backgroundColor: theme.errBg }]}
                              >
                                <IconTrash size={13} color={theme.err} />
                              </Pressable>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  );
                })
              )}
            </View>
          ) : null}

          {/* ---------------- USERS & INVITES TAB (Admin Only) ---------------- */}
          {tab === "users" && me?.is_admin ? (
            <View style={styles.sectionStack}>
              {/* Open Signup Toggle */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.rowBetween}>
                  <View style={styles.flex1}>
                    <Text style={[styles.cardTitle, { color: theme.text }]}>
                      Open Self-Registration
                    </Text>
                    <Text style={[styles.subText, { color: theme.textMuted }]}>
                      {allowSignupForced
                        ? "Controlled by server environment configuration."
                        : "Allow new accounts to sign up without an invite code."}
                    </Text>
                  </View>
                  <Switch
                    value={allowSignup}
                    disabled={allowSignupForced || busyAction === "toggle_signup"}
                    onValueChange={handleToggleAllowSignup}
                    trackColor={{ false: theme.pillBg, true: theme.accent }}
                  />
                </View>
              </View>

              {/* Invites Section */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.cardTitleRow}>
                  <IconLink size={15} color={theme.accent} />
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    Invite Links ({invites.length})
                  </Text>
                </View>

                {/* Target vault selector */}
                <Text style={[styles.miniHeading, { color: theme.textMuted }]}>
                  TARGET VAULT
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.rolePickerRow}
                >
                  <Pressable
                    onPress={() => setInviteVault("")}
                    style={[
                      styles.roleChip,
                      {
                        backgroundColor: inviteVault === "" ? theme.accentBg : theme.pillBg,
                        borderColor: inviteVault === "" ? theme.accentBorder : "transparent",
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.roleChipText,
                        { color: inviteVault === "" ? theme.accent : theme.textSoft },
                      ]}
                    >
                      New personal vault
                    </Text>
                  </Pressable>
                  {vaults.map((v) => {
                    const sel = inviteVault === v.name;
                    return (
                      <Pressable
                        key={v.name}
                        onPress={() => setInviteVault(v.name)}
                        style={[
                          styles.roleChip,
                          {
                            backgroundColor: sel ? theme.accentBg : theme.pillBg,
                            borderColor: sel ? theme.accentBorder : "transparent",
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.roleChipText,
                            { color: sel ? theme.accent : theme.textSoft },
                          ]}
                        >
                          Join {v.title || v.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {inviteVault ? (
                  <>
                    <Text style={[styles.miniHeading, { color: theme.textMuted }]}>ROLE</Text>
                    <View style={styles.rolePickerRow}>
                      {ROLES.map((r) => {
                        const sel = inviteRole === r;
                        return (
                          <Pressable
                            key={r}
                            onPress={() => setInviteRole(r)}
                            style={[
                              styles.roleChip,
                              {
                                backgroundColor: sel ? theme.accentBg : theme.pillBg,
                                borderColor: sel ? theme.accentBorder : "transparent",
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.roleChipText,
                                { color: sel ? theme.accent : theme.textSoft },
                              ]}
                            >
                              {r}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </>
                ) : null}

                <Text style={[styles.miniHeading, { color: theme.textMuted }]}>MAX USES</Text>
                <View style={styles.rolePickerRow}>
                  {INVITE_USE_PRESETS.map((p) => {
                    const sel = inviteMaxUses === p.value;
                    return (
                      <Pressable
                        key={p.label}
                        onPress={() => setInviteMaxUses(p.value)}
                        style={[
                          styles.roleChip,
                          {
                            backgroundColor: sel ? theme.accentBg : theme.pillBg,
                            borderColor: sel ? theme.accentBorder : "transparent",
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.roleChipText,
                            { color: sel ? theme.accent : theme.textSoft },
                          ]}
                        >
                          {p.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.rowBetween}>
                  <Text style={[styles.subText, { color: theme.textSoft }]}>
                    Allow creating new vaults
                  </Text>
                  <Switch
                    value={inviteCanCreate}
                    onValueChange={setInviteCanCreate}
                    trackColor={{ false: theme.pillBg, true: theme.accent }}
                  />
                </View>

                <Pressable
                  onPress={handleCreateInvite}
                  disabled={busyAction === "create_invite"}
                  style={[styles.primaryBtnFull, { backgroundColor: theme.accent }]}
                >
                  {busyAction === "create_invite" ? (
                    <ActivityIndicator size="small" color={theme.accentText} />
                  ) : (
                    <>
                      <IconPlus size={15} color={theme.accentText} />
                      <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                        Create invite link
                      </Text>
                    </>
                  )}
                </Pressable>

                {invites.map((inv) => {
                  const link = `${origin}/#invite=${encodeURIComponent(inv.code)}`;
                  const vaultLabel = inv.vault
                    ? `${vaults.find((v) => v.name === inv.vault)?.title || inv.vault} (${inv.role})`
                    : "New personal vault";
                  return (
                    <View
                      key={inv.code}
                      style={[styles.inviteItem, { borderTopColor: theme.rowSep }]}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={[styles.monoBold, { color: theme.text }]}>{inv.code}</Text>
                        <Text style={[styles.subText, { color: theme.textMuted }]}>
                          {inv.max_uses === 0
                            ? `${inv.uses} / unlimited`
                            : `${inv.uses} / ${inv.max_uses} uses`}
                        </Text>
                      </View>
                      <Text style={[styles.subText, { color: theme.textMuted }]}>
                        {vaultLabel}
                        {inv.can_create_vaults ? " · Can create vaults" : ""}
                      </Text>
                      <View style={styles.inviteBtnRow}>
                        <Pressable
                          onPress={() => void copyText(link, "invite link")}
                          style={[styles.smallOutlineBtn, { borderColor: theme.accentBorder }]}
                        >
                          <IconCopy size={13} color={theme.accent} />
                          <Text style={[styles.smallBtnText, { color: theme.accent }]}>
                            Copy link
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void copyText(inv.code, "invite code")}
                          style={[styles.smallOutlineBtn, { borderColor: theme.borderStrong }]}
                        >
                          <Text style={[styles.smallBtnText, { color: theme.textSoft }]}>
                            Copy code
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => handleRevokeInvite(inv.code)}
                          style={[styles.smallOutlineBtn, { borderColor: theme.err }]}
                        >
                          <IconTrash size={13} color={theme.err} />
                          <Text style={[styles.smallBtnText, { color: theme.err }]}>Revoke</Text>
                        </Pressable>
                      </View>
                    </View>
                  );
                })}
              </View>

              {/* Create User */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.cardTitleRow}>
                  <IconPlus size={15} color={theme.accent} />
                  <Text style={[styles.cardTitle, { color: theme.text }]}>Create User</Text>
                </View>
                <TextInput
                  keyboardAppearance={theme.mode}
                  value={newUsername}
                  onChangeText={setNewUsername}
                  placeholder="Username"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.bgInput,
                      borderColor: theme.border,
                      color: theme.text,
                    },
                  ]}
                />
                <TextInput
                  keyboardAppearance={theme.mode}
                  value={newUserPassword}
                  onChangeText={setNewUserPassword}
                  placeholder="Initial password (8+ chars)"
                  placeholderTextColor={theme.textDim}
                  secureTextEntry
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.bgInput,
                      borderColor: theme.border,
                      color: theme.text,
                    },
                  ]}
                />
                <View style={styles.rowBetween}>
                  <Text style={[styles.subText, { color: theme.textSoft }]}>
                    Can create vaults
                  </Text>
                  <Switch
                    value={newUserCanCreate}
                    onValueChange={setNewUserCanCreate}
                    trackColor={{ false: theme.pillBg, true: theme.accent }}
                  />
                </View>
                <Pressable
                  onPress={handleCreateUser}
                  disabled={!newUsername.trim() || !newUserPassword || busyAction === "create_user"}
                  style={[
                    styles.primaryBtnFull,
                    {
                      backgroundColor: theme.accent,
                      opacity: !newUsername.trim() || !newUserPassword ? 0.5 : 1,
                    },
                  ]}
                >
                  {busyAction === "create_user" ? (
                    <ActivityIndicator size="small" color={theme.accentText} />
                  ) : (
                    <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                      Add user
                    </Text>
                  )}
                </Pressable>
              </View>

              {/* Users List */}
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.cardTitleRow}>
                  <IconShield size={15} color={theme.accent} />
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    Users ({users.length})
                  </Text>
                </View>
                <View
                  style={[
                    styles.searchBox,
                    { backgroundColor: theme.bgInput, borderColor: theme.border },
                  ]}
                >
                  <IconSearch size={14} color={theme.textMuted} />
                  <TextInput
                    keyboardAppearance={theme.mode}
                    value={userSearch}
                    onChangeText={setUserSearch}
                    placeholder="Filter users..."
                    placeholderTextColor={theme.textDim}
                    autoCapitalize="none"
                    style={[styles.searchBoxInput, { color: theme.text }]}
                  />
                </View>

                {filteredUsers.map((u) => {
                  const selfUser = isCurrentAdminUser(u);
                  return (
                  <View
                    key={u.id}
                    style={[styles.userCardRow, { borderTopColor: theme.rowSep }]}
                  >
                    <View style={styles.rowBetween}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                        <Text style={[styles.itemTitle, { color: theme.text }]}>
                          {u.username}
                        </Text>
                        {selfUser ? (
                          <Text
                            style={[
                              styles.pillTag,
                              { color: theme.textSoft, backgroundColor: theme.pillBg },
                            ]}
                          >
                            You
                          </Text>
                        ) : null}
                      </View>
                      {u.disabled ? (
                        <Text
                          style={[
                            styles.pillTag,
                            { color: theme.err, backgroundColor: theme.errBg },
                          ]}
                        >
                          Disabled
                        </Text>
                      ) : u.is_admin ? (
                        <Text
                          style={[
                            styles.pillTag,
                            { color: theme.accent, backgroundColor: theme.accentBg },
                          ]}
                        >
                          Admin
                        </Text>
                      ) : null}
                    </View>
                    {selfUser ? (
                      <Text style={[styles.subText, { color: theme.textMuted }]}>
                        You (cannot self-demote/disable)
                      </Text>
                    ) : null}

                    <View style={styles.flagChipsRow}>
                      {(
                        [
                          { key: "is_admin", label: "Admin", val: u.is_admin },
                          { key: "disabled", label: "Disabled", val: u.disabled },
                          { key: "can_create_vaults", label: "New vaults", val: u.can_create_vaults },
                          { key: "mcp_allowed", label: "API / MCP", val: u.mcp_allowed },
                        ] as const
                      ).map((flag) => {
                        const isErrFlag = flag.key === "disabled";
                        const activeBg = isErrFlag ? theme.errBg : theme.accentBg;
                        const activeColor = isErrFlag ? theme.err : theme.accent;
                        const isSelfBlocked =
                          selfUser &&
                          ((flag.key === "is_admin" && flag.val) ||
                            (flag.key === "disabled" && !flag.val));
                        return (
                          <Pressable
                            key={flag.key}
                            disabled={isSelfBlocked}
                            accessibilityRole="button"
                            accessibilityState={{ disabled: isSelfBlocked, selected: flag.val }}
                            onPress={() => handleToggleUserFlag(u, flag.key, !flag.val)}
                            style={[
                              styles.flagPill,
                              {
                                backgroundColor: flag.val ? activeBg : theme.pillBg,
                                borderColor: flag.val ? activeColor : "transparent",
                                opacity: isSelfBlocked ? 0.45 : 1,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.flagPillText,
                                { color: flag.val ? activeColor : theme.textMuted },
                              ]}
                            >
                              {flag.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                      <Pressable
                        onPress={() => {
                          setResetUserId(resetUserId === u.id ? null : u.id);
                          setResetUserPassword("");
                        }}
                        style={[styles.flagPill, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                      >
                        <Text style={[styles.flagPillText, { color: theme.textSoft }]}>
                          Set password
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => handleAdminCopyResetLink(u)}
                        disabled={busyAction === `reset_link_${u.id}`}
                        style={[styles.flagPill, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                      >
                        <Text style={[styles.flagPillText, { color: theme.accent }]}>
                          Reset link
                        </Text>
                      </Pressable>
                    </View>

                    {resetUserId === u.id ? (
                      <View style={[styles.inlineForm, { marginTop: 8 }]}>
                        <TextInput
                          keyboardAppearance={theme.mode}
                          value={resetUserPassword}
                          onChangeText={setResetUserPassword}
                          placeholder="New password (8+ chars)"
                          placeholderTextColor={theme.textDim}
                          secureTextEntry
                          style={[
                            styles.input,
                            styles.flex1,
                            {
                              backgroundColor: theme.bgInput,
                              borderColor: theme.border,
                              color: theme.text,
                            },
                          ]}
                        />
                        <Pressable
                          onPress={() => handleAdminResetPassword(u)}
                          disabled={resetUserPassword.length < 8 || busyAction === `reset_pw_${u.id}`}
                          style={[
                            styles.primaryBtn,
                            {
                              backgroundColor: theme.accent,
                              opacity: resetUserPassword.length < 8 ? 0.5 : 1,
                            },
                          ]}
                        >
                          <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>Set</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                  );
                })}
              </View>
            </View>
          ) : null}

          {/* ---------------- BACKUPS TAB ---------------- */}
          {tab === "backups" ? (
            <View style={styles.sectionStack}>
              <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <View style={styles.cardTitleRow}>
                  <IconDatabase size={16} color={theme.accent} />
                  <Text style={[styles.cardTitle, { color: theme.text }]}>
                    Vault Backups
                  </Text>
                </View>
                {backupsDir ? (
                  <Text style={[styles.subText, { color: theme.textMuted }]} numberOfLines={2}>
                    Directory: {backupsDir}
                  </Text>
                ) : null}

                {canManageActiveVault ? (
                  <Pressable
                    onPress={handleCreateBackup}
                    disabled={busyAction === "create_backup"}
                    style={[styles.primaryBtnFull, { backgroundColor: theme.accent }]}
                  >
                    {busyAction === "create_backup" ? (
                      <ActivityIndicator size="small" color={theme.accentText} />
                    ) : (
                      <>
                        <IconDownload size={15} color={theme.accentText} />
                        <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                          Create backup now
                        </Text>
                      </>
                    )}
                  </Pressable>
                ) : (
                  <Text style={[styles.bodyMuted, { color: theme.textMuted }]}>
                    Only vault owners and server administrators can create backups.
                  </Text>
                )}
              </View>

              {backupsError ? (
                <View
                  style={[
                    styles.card,
                    { backgroundColor: theme.warnBg, borderColor: theme.warn },
                  ]}
                >
                  <Text style={[styles.bodyMuted, { color: theme.warn }]}>
                    {backupsError}
                  </Text>
                </View>
              ) : (
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <View style={styles.rowBetween}>
                    <Text style={[styles.cardTitle, { color: theme.text }]}>
                      Snapshots ({backups.length})
                    </Text>
                    <Pressable
                      onPress={() => void loadBackups()}
                      hitSlop={8}
                      style={[styles.iconBtnSmall, { backgroundColor: theme.pillBg }]}
                    >
                      <IconRefresh size={14} color={theme.textSoft} />
                    </Pressable>
                  </View>

                  {backups.length === 0 ? (
                    <Text style={[styles.bodyMuted, { color: theme.textMuted }]}>
                      No backups found yet. Tap "Create backup now" to save a snapshot.
                    </Text>
                  ) : (
                    backups.map((b) => {
                      const isDownloading = downloadingBackup === b.filename;
                      const isExpanded = expandedBackup === b.filename;
                      const downloadUrl = backupDownloadUrl(b.filename);
                      const restoreCmd = buildBackupRestoreCommand(b);
                      const curlCmd = `curl -H "Authorization: Bearer <API_KEY>" -o "${b.filename}" "${downloadUrl}"`;
                      return (
                        <View
                          key={b.filename}
                          style={[styles.backupRowCard, { borderTopColor: theme.rowSep }]}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                            <View style={[styles.topIconBox, { backgroundColor: theme.pillBg }]}>
                              <IconClock size={15} color={theme.textSoft} />
                            </View>
                            <View style={styles.flex1}>
                              <Text style={[styles.itemTitle, { color: theme.text }]} numberOfLines={1}>
                                {b.filename}
                              </Text>
                              <Text style={[styles.subText, { color: theme.textMuted }]}>
                                {formatBytes(b.size_bytes)} · {formatRelativeDate(b.created_at)}
                              </Text>
                            </View>
                          </View>

                          <View style={styles.flagChipsRow}>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Download backup ${b.filename}`}
                              disabled={Boolean(downloadingBackup)}
                              onPress={() => void handleDownloadBackup(b)}
                              style={[
                                styles.backupActionBtn,
                                {
                                  backgroundColor: theme.accentBg,
                                  borderColor: theme.accentBorder,
                                  opacity: downloadingBackup && !isDownloading ? 0.5 : 1,
                                },
                              ]}
                            >
                              {isDownloading ? (
                                <ActivityIndicator size="small" color={theme.accent} />
                              ) : (
                                <IconDownload size={12} color={theme.accent} />
                              )}
                              <Text style={[styles.flagPillText, { color: theme.accent }]}>
                                {isDownloading ? "Downloading…" : "Download"}
                              </Text>
                            </Pressable>

                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Copy download URL for ${b.filename}`}
                              onPress={() => void copyText(downloadUrl, "backup download URL")}
                              style={[
                                styles.backupActionBtn,
                                { backgroundColor: theme.pillBg, borderColor: theme.border },
                              ]}
                            >
                              <IconLink size={12} color={theme.textSoft} />
                              <Text style={[styles.flagPillText, { color: theme.textSoft }]}>
                                Copy URL
                              </Text>
                            </Pressable>

                            <Pressable
                              accessibilityRole="button"
                              accessibilityState={{ expanded: isExpanded }}
                              accessibilityLabel={`Restore instructions for ${b.filename}`}
                              onPress={() =>
                                setExpandedBackup(isExpanded ? null : b.filename)
                              }
                              style={[
                                styles.backupActionBtn,
                                {
                                  backgroundColor: isExpanded ? theme.accentBg : theme.pillBg,
                                  borderColor: isExpanded ? theme.accentBorder : theme.border,
                                },
                              ]}
                            >
                              {isExpanded ? (
                                <IconChevronDown size={12} color={theme.accent} />
                              ) : (
                                <IconChevronRight size={12} color={theme.textSoft} />
                              )}
                              <Text
                                style={[
                                  styles.flagPillText,
                                  { color: isExpanded ? theme.accent : theme.textSoft },
                                ]}
                              >
                                Restore guide
                              </Text>
                            </Pressable>
                          </View>

                          {isExpanded ? (
                            <View
                              style={[
                                styles.restoreBox,
                                { backgroundColor: theme.bgElevated, borderColor: theme.border },
                              ]}
                            >
                              <Text style={[styles.subText, { color: theme.textSoft, lineHeight: 17 }]}>
                                To restore this snapshot safely on your server: stop Trackr, copy the snapshot over your vault&apos;s .trackr database file, then restart Trackr.
                              </Text>
                              <View
                                style={[
                                  styles.restoreCodeBox,
                                  { backgroundColor: theme.bgCode, borderColor: theme.border },
                                ]}
                              >
                                <Text
                                  selectable
                                  style={{
                                    fontFamily: MONO_FONT_FAMILY,
                                    fontSize: 11,
                                    color: theme.text,
                                    lineHeight: 16,
                                  }}
                                >
                                  {restoreCmd}
                                </Text>
                              </View>
                              <View style={styles.flagChipsRow}>
                                <Pressable
                                  accessibilityRole="button"
                                  onPress={() => void copyText(restoreCmd, "restore command")}
                                  style={[
                                    styles.backupActionBtn,
                                    { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                                  ]}
                                >
                                  <IconCopy size={12} color={theme.accent} />
                                  <Text style={[styles.flagPillText, { color: theme.accent }]}>
                                    Copy restore command
                                  </Text>
                                </Pressable>
                                <Pressable
                                  accessibilityRole="button"
                                  onPress={() => void copyText(curlCmd, "curl download command")}
                                  style={[
                                    styles.backupActionBtn,
                                    { backgroundColor: theme.pillBg, borderColor: theme.border },
                                  ]}
                                >
                                  <IconCopy size={12} color={theme.textSoft} />
                                  <Text style={[styles.flagPillText, { color: theme.textSoft }]}>
                                    Copy curl command
                                  </Text>
                                </Pressable>
                              </View>
                            </View>
                          ) : null}
                        </View>
                      );
                    })
                  )}
                </View>
              )}
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  flex1: {
    flex: 1,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topIconBox: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  topTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  topSub: {
    fontSize: 12,
    marginTop: 1,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  iconBtnSmall: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  tabBar: {
    maxHeight: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabBarContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  tabChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  tabChipText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  bannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "500",
  },
  scrollPad: {
    padding: 14,
    paddingBottom: 32,
  },
  sectionStack: {
    gap: 12,
  },
  card: {
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 10,
  },
  cardTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  bodyMuted: {
    fontSize: 13,
    lineHeight: 19,
  },
  kvList: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 8,
  },
  kvRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  kvKey: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  kvVal: {
    fontSize: 13,
    fontWeight: "500",
    flexShrink: 1,
    textAlign: "right",
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  rowGap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  avatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontSize: 16,
    fontWeight: "700",
  },
  roleBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
  },
  roleBadgeText: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  subText: {
    fontSize: 12,
    marginTop: 1,
  },
  pillTag: {
    fontSize: 10.5,
    fontWeight: "700",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    overflow: "hidden",
  },
  inlineForm: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  primaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9.5,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnFull: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingVertical: 11,
    borderRadius: 10,
  },
  primaryBtnText: {
    fontSize: 13.5,
    fontWeight: "700",
  },
  smallOutlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  smallBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
  smallDangerBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
  },
  smallDangerText: {
    fontSize: 11.5,
    fontWeight: "700",
  },
  secretBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 6,
  },
  secretTitle: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  monoText: {
    fontSize: 12,
    fontFamily: MONO_FONT_FAMILY,
  },
  monoBold: {
    fontSize: 13,
    fontWeight: "700",
    fontFamily: MONO_FONT_FAMILY,
  },
  actionIcons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  membersBox: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 8,
  },
  miniHeading: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.7,
  },
  rolePickerRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  roleChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  roleChipText: {
    fontSize: 12,
    fontWeight: "600",
  },
  roleChipTiny: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  roleChipTinyText: {
    fontSize: 11,
    fontWeight: "600",
  },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  inviteItem: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 6,
  },
  inviteBtnRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 2,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  searchBoxInput: {
    flex: 1,
    fontSize: 13.5,
    paddingVertical: 0,
  },
  userCardRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 8,
  },
  flagChipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  flagPill: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  flagPillText: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  backupRowCard: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 8,
  },
  backupActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: 1,
  },
  restoreBox: {
    borderWidth: 1,
    borderRadius: 9,
    padding: 10,
    gap: 8,
  },
  restoreCodeBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 7,
    padding: 8,
  },
});
