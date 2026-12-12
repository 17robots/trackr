// The vault menu at the bottom of the sidebar: this server's vaults, then one
// group per other saved server, each with who is signed in there (or a
// sign-in form), + New vault where the account may make one, + Add server and
// settings. See servers.ts for how other servers are called and switched to.
//
// Offline copies: when this page's server is a local one ("This computer"),
// each vault of another server offers "Keep offline copy", which asks this
// computer's server to join it (POST /api/v1/copies). Copies are listed under
// This computer with ⇅, where they came from and their sync state; a vault
// that has a copy here opens the copy.

import { For, Show, createSignal, onSettled, type Accessor } from "solid-js";
import type { VaultConnection, Workspace } from "../api";
import { setVaultAccess } from "../app/access";
import {
  blockedByMixedContent,
  canCreateVaults,
  copiesByHome,
  handoffUrl,
  isLoopbackOrigin,
  keepsCopies,
  loadServerTokens,
  registerRemoteProxy,
  saveDesktopRemoteVault,
  saveServerToken,
  serverCall,
  ServerCallError,
  serverLabel,
  serverOrigin,
  otherServers,
  vaultAccessOf,
  vaultAddress,
  vaultMarkers,
  type ServerMeta,
  type ServerUser,
  type ServerVault,
} from "../servers";
import { copyState, homeHost } from "../syncStatus";
import { normalizeVaultUrl, pageVaultPrefix } from "../workspacePrefs";
import { AddServerForm } from "./AddServerForm";
import type { AccountsTab } from "./ServerAccountsModal";

export interface VaultSwitcherPopoverProps {
  vaults: VaultConnection[];
  activeUrl: string;
  connected: boolean;
  workspace: Workspace | null;
  serverWorkspaces: Workspace[];
  /** The open vault is a synced offline copy of a vault on another computer. */
  offlineCopy: boolean;
  onClose: () => void;
  onConnectTo: (url: string, workspaceId?: number) => void;
  onOpenVaultSettings: () => void;
  onAddServer: (label: string, url: string) => void;
  onRemoveServer: (url: string) => void;
  /** Opens the accounts window of a server on users, members, invites, or account. */
  onOpenAccounts: (tab: AccountsTab, vault: { name: string; title: string }, origin?: string) => void;
  /** Called after a vault is renamed so the active sidebar footer updates immediately. */
  onVaultRenamed?: (vaultUrl: string, newTitle: string) => void;
}

type GroupState = "loading" | "ready" | "token" | "unreachable" | "blocked";

/** What the groups share: this computer's copies, desktop mode, and whether it keeps them. */
interface CopiesHere {
  origin: string;
  copies: Accessor<Record<string, ServerVault>>;
  canKeep: Accessor<boolean>;
  isDesktop: Accessor<boolean>;
  set: (canKeep: boolean, copies: Record<string, ServerVault>, isDesktop: boolean) => void;
  reload: () => void;
  onReload: (fn: () => void) => void;
}

/** A copy being removed: asking first, then asking again when changes are unsent. */
interface Removing {
  name: string;
  pending: number;
  message: string;
}

function setInput(setter: (v: string) => void) {
  return (e: InputEvent & { currentTarget: HTMLInputElement }) => setter(e.currentTarget.value);
}

/** Navigates this tab, the way every switch to another vault page goes. */
function go(url: string) {
  window.location.assign(url);
}

interface ServerGroupProps {
  origin: string;
  label: string;
  current: boolean;
  autoPrompt?: boolean;
  popover: VaultSwitcherPopoverProps;
  here: CopiesHere;
}

function ServerGroup(props: ServerGroupProps) {
  const [state, setState] = createSignal<GroupState>("loading");
  const [meta, setMeta] = createSignal<ServerMeta | null>(null);
  // Read right after it changes (Solid batches signal writes), so a plain value.
  let token = props.current ? "" : (loadServerTokens()[props.origin] ?? "");
  const [hasToken, setHasToken] = createSignal(!!token);
  const setToken = (t: string) => {
    token = t;
    setHasToken(!!t);
    saveServerToken(props.origin, t);
  };
  const [signingIn, setSigningIn] = createSignal(false);
  const [registering, setRegistering] = createSignal(false);
  const [inviteCode, setInviteCode] = createSignal("");
  const [settingUp, setSettingUp] = createSignal(false);
  const [enteringToken, setEnteringToken] = createSignal(false);
  const [setupCode, setSetupCode] = createSignal("");
  const [accessToken, setAccessToken] = createSignal("");
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [creating, setCreating] = createSignal(false);
  const [newName, setNewName] = createSignal("");
  const [renaming, setRenaming] = createSignal<string | null>(null);
  const [renameTitle, setRenameTitle] = createSignal("");
  const [openingFile, setOpeningFile] = createSignal(false);
  const [openPath, setOpenPath] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [copying, setCopying] = createSignal("");
  const [removing, setRemoving] = createSignal<Removing | null>(null);

  const thisComputer = () => isLoopbackOrigin(props.origin);
  const user = (): ServerUser | null => meta()?.user ?? null;
  const vaultsMode = () => meta()?.mode === "vaults";
  const needsSetup = () => !props.current && vaultsMode() && !!meta()?.setup_needed;
  const needsSignIn = () => !props.current && vaultsMode() && !!meta()?.accounts && !user();
  const registrationMode = () => meta()?.registration ?? "closed";
  const canRegister = () => needsSignIn() && (registrationMode() === "open" || registrationMode() === "invite");
  const activeVaultNorm = () => normalizeVaultUrl(props.popover.activeUrl);
  const currentPath = () => (props.current ? pageVaultPrefix() : "");
  const isVaultActive = (v: ServerVault) => {
    const addr = normalizeVaultUrl(vaultAddress(props.origin, v.path));
    if (activeVaultNorm()) return addr === activeVaultNorm();
    return props.current && v.path === currentPath();
  };
  const currentVault = () => (meta()?.vaults ?? []).find((v) => isVaultActive(v)) ?? null;

  async function load() {
    if (!props.current && blockedByMixedContent(window.location.protocol, props.origin)) {
      setState("blocked");
      return;
    }
    try {
      const next = await Promise.race([
        serverCall<ServerMeta>(props.origin, "GET", "/api/v1/meta", { token: token || undefined }),
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), 4000)),
      ]);
      // A token the server no longer knows is forgotten; the group asks to sign in.
      if (!props.current && token && next.accounts && !next.user) setToken("");
      setMeta(next);
      setState("ready");
      if (props.current) {
        props.here.set(keepsCopies(props.origin, next), copiesByHome(next.vaults ?? []), !!next.desktop);
      } else if (props.autoPrompt) {
        if (next.mode === "vaults" && next.setup_needed) setSettingUp(true);
        else if (next.mode === "vaults" && next.accounts && !next.user) setSigningIn(true);
      }
    } catch (err) {
      if (!props.current && err instanceof ServerCallError && err.status === 401) {
        if (token) setToken("");
        setState("token");
        if (props.autoPrompt) setEnteringToken(true);
        return;
      }
      setState("unreachable");
    }
  }

  onSettled(() => {
    if (props.current) props.here.onReload(() => void load());
    void load();
  });

  async function signIn(e: Event) {
    e.preventDefault();
    if (busy() || !username().trim() || !password()) return;
    setBusy(true);
    setError("");
    try {
      const res = await serverCall<{ token: string }>(props.origin, "POST", "/api/v1/auth/login", {
        body: { username: username().trim(), password: password() },
      });
      setToken(res.token);
      setPassword("");
      setSigningIn(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function registerAccount(e: Event) {
    e.preventDefault();
    const needsCode = registrationMode() === "invite";
    if (busy() || !username().trim() || !password() || (needsCode && !inviteCode().trim())) return;
    setBusy(true);
    setError("");
    try {
      const body: Record<string, string> = { username: username().trim(), password: password() };
      if (inviteCode().trim()) body.invite = inviteCode().trim();
      const res = await serverCall<{ token: string }>(props.origin, "POST", "/api/v1/auth/register", { body });
      setToken(res.token);
      setPassword("");
      setInviteCode("");
      setRegistering(false);
      setSigningIn(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function setupAdmin(e: Event) {
    e.preventDefault();
    if (busy() || !setupCode().trim() || !username().trim() || !password()) return;
    setBusy(true);
    setError("");
    try {
      const res = await serverCall<{ token: string }>(props.origin, "POST", "/api/v1/setup", {
        body: { code: setupCode().trim(), username: username().trim(), password: password() },
      });
      if (res.token) setToken(res.token);
      setSetupCode("");
      setPassword("");
      setSettingUp(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function submitAccessToken(e: Event) {
    e.preventDefault();
    const tok = accessToken().trim();
    if (busy() || !tok) return;
    setBusy(true);
    setError("");
    try {
      await serverCall<ServerMeta>(props.origin, "GET", "/api/v1/meta", { token: tok });
      setToken(tok);
      setAccessToken("");
      setEnteringToken(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function signOut() {
    if (props.current) {
      await fetch("/api/v1/auth/logout", { method: "POST" }).catch(() => undefined);
      window.location.reload();
      return;
    }
    const viewingThisRemote =
      props.here.isDesktop() && serverOrigin(props.popover.activeUrl) === props.origin;
    if (token) {
      await serverCall(props.origin, "POST", "/api/v1/auth/logout", { token }).catch(() => undefined);
    }
    setToken("");
    if (viewingThisRemote) {
      saveDesktopRemoteVault("");
      setVaultAccess("");
      window.history.replaceState(null, "", "/");
      props.popover.onConnectTo(props.here.origin);
    }
    await load();
  }

  function removeServer() {
    if (props.here.isDesktop() && serverOrigin(props.popover.activeUrl) === props.origin) {
      saveDesktopRemoteVault("");
      setVaultAccess("");
      window.history.replaceState(null, "", "/");
      props.popover.onConnectTo(props.here.origin);
    }
    props.popover.onRemoveServer(props.origin);
  }
  // This computer's copy of a vault of this (other) server, if it keeps one.
  const localCopy = (v: ServerVault): ServerVault | null =>
    props.current ? null : (props.here.copies()[vaultAddress(props.origin, v.path)] ?? null);

  function openLocalInPlaceOrNav(vaultPath: string) {
    saveDesktopRemoteVault("");
    const addr = vaultAddress(props.here.origin, vaultPath);
    if (props.here.isDesktop() && serverOrigin(props.popover.activeUrl) !== props.here.origin) {
      window.history.replaceState(null, "", `${vaultPath.replace(/\/+$/, "")}/`);
      setVaultAccess("");
      props.popover.onConnectTo(addr);
      return;
    }
    if (vaultPath !== currentPath() || normalizeVaultUrl(addr) !== activeVaultNorm()) {
      go(handoffUrl(props.here.origin, vaultPath));
    }
  }

  function openRemoteInDesktop(vaultPath: string, role?: string) {
    const addr = vaultAddress(props.origin, vaultPath);
    saveDesktopRemoteVault(addr);
    setVaultAccess(role ?? "");
    void registerRemoteProxy(props.origin, token).then(() => {
      props.popover.onConnectTo(addr);
    });
  }

  function open(v: ServerVault) {
    props.popover.onClose();
    if (props.current) {
      openLocalInPlaceOrNav(v.path);
      return;
    }
    const copy = localCopy(v);
    if (copy) {
      openLocalInPlaceOrNav(copy.path);
      return;
    }
    if (props.here.isDesktop()) {
      openRemoteInDesktop(v.path, v.role);
      return;
    }
    const home = isLoopbackOrigin(props.here.origin) ? props.here.origin : "";
    go(handoffUrl(props.origin, v.path, token, home));
  }

  async function openExternalPath(pathStr: string) {
    const clean = pathStr.trim();
    if (busy() || !clean) return;
    setBusy(true);
    setError("");
    try {
      const res = await serverCall<{ vault: ServerVault }>(props.origin, "POST", "/api/v1/vaults/open", {
        body: { path: clean },
      });
      setOpenPath("");
      setOpeningFile(false);
      await load();
      if (res.vault?.path) {
        props.popover.onClose();
        openLocalInPlaceOrNav(res.vault.path);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function pickExternal(kind: "file" | "folder") {
    if (busy()) return;
    setBusy(true);
    setError("");
    try {
      const res = await serverCall<{ path?: string; cancelled?: boolean; unsupported?: boolean }>(
        props.origin,
        "POST",
        "/api/v1/desktop/pick",
        { body: { kind } },
      );
      if (res.path) {
        setBusy(false);
        await openExternalPath(res.path);
        return;
      }
      if (res.unsupported) {
        setError("No native picker found here — type a .trackr file or folder path below.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function unlinkExternal(v: ServerVault) {
    if (busy()) return;
    setBusy(true);
    setError("");
    try {
      await serverCall(props.origin, "DELETE", `/api/v1/vaults/unlink/${encodeURIComponent(v.name)}`);
      if (isVaultActive(v)) {
        props.popover.onClose();
        saveDesktopRemoteVault("");
        go(`${props.origin}/`);
      } else {
        await load();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function keepCopy(v: ServerVault) {
    if (copying()) return;
    setCopying(v.name);
    setError("");
    try {
      await serverCall<ServerVault>(props.here.origin, "POST", "/api/v1/copies", {
        body: { url: vaultAddress(props.origin, v.path), token, title: v.title },
      });
      props.here.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setCopying("");
  }

  async function removeCopy(r: Removing) {
    if (busy()) return;
    setBusy(true);
    setError("");
    try {
      await serverCall(props.origin, "DELETE", `/api/v1/copies/${encodeURIComponent(r.name)}`, { body: { force: r.pending > 0 } });
      setRemoving(null);
      if (`/v/${r.name}` === currentPath()) {
        props.popover.onClose();
        go(`${props.origin}/`);
      } else {
        await load();
      }
    } catch (err) {
      const body = err instanceof ServerCallError ? (err.body as { pending?: number } | null) : null;
      if (err instanceof ServerCallError && err.status === 409 && body?.pending) {
        setRemoving({ name: r.name, pending: body.pending, message: err.message });
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
    setBusy(false);
  }

  async function createVault(e: Event) {
    e.preventDefault();
    const name = newName().trim();
    if (busy() || !name) return;
    setBusy(true);
    setError("");
    try {
      const made = await serverCall<ServerVault>(props.origin, "POST", "/api/v1/vaults", {
        token: props.current ? undefined : token,
        body: { name },
      });
      props.popover.onClose();
      if (!props.current && props.here.isDesktop()) {
        openRemoteInDesktop(made.path, "owner");
      } else {
        const home = !props.current && isLoopbackOrigin(props.here.origin) ? props.here.origin : "";
        go(handoffUrl(props.origin, made.path, props.current ? "" : token, home));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  const canRenameVault = (v: ServerVault) => {
    if (vaultAccessOf(v) === "viewer") return false;
    if (meta()?.accounts) return !!user()?.is_admin || v.role === "owner";
    return true;
  };

  async function submitRenameVault(v: ServerVault, e: Event) {
    e.preventDefault();
    const next = renameTitle().trim();
    if (busy() || !next) return;
    if (next === v.title) {
      setRenaming(null);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const updated = await serverCall<{ name: string; title: string; path: string }>(
        props.origin,
        "PATCH",
        `/api/v1/vaults/${encodeURIComponent(v.name)}`,
        {
          token: props.current ? undefined : token,
          body: { title: next },
        },
      );
      setRenaming(null);
      setRenameTitle("");
      await load();
      props.popover.onVaultRenamed?.(vaultAddress(props.origin, v.path), updated.title || next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  const VaultRow = (v: ServerVault) => {
    const isCur = () => isVaultActive(v);
    const copy = () => localCopy(v);
    const m = () =>
      vaultMarkers(v, {
        thisComputer: thisComputer(),
        offlineCopy: !!v.copy_of || !!copy() || (isCur() && props.popover.offlineCopy),
      });
    const state = () => (v.copy_of && v.sync ? copyState(v.sync, homeHost(v.copy_of)) : null);
    const isRemoving = () => removing()?.name === v.name;
    const isRenaming = () => renaming() === v.name;
    return (
      <div class="vault-row-wrap">
        <div class="vault-row-line">
          <button
            type="button"
            class={isCur() ? "tree-item vault-row active" : "tree-item vault-row"}
            data-vault={v.name}
            title={copy() ? `${v.title} · offline copy on this computer` : `${v.title} · ${props.origin}${v.path}/`}
            onClick={() => open(v)}
          >
            <span class="vault-row-icon" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path d="M2.5 4.2A1.2 1.2 0 0 1 3.7 3h3.1l1.4 1.4h4.1a1.2 1.2 0 0 1 1.2 1.2v6.2a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2V4.2Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" />
              </svg>
            </span>
            <span class="vault-row-text">
              <span class="tree-label">{v.title}</span>
              <Show when={v.copy_of}>
                {(home) => (
                  <span class="vault-row-sub" title={state()?.title}>
                    from {homeHost(home())} · <span class={`vault-copy-state tone-${state()?.tone ?? "quiet"}`}>{state()?.label}</span>
                  </span>
                )}
              </Show>
              <Show when={!v.copy_of && v.external && v.file_path}>
                {(fp) => (
                  <span class="vault-row-sub" title={fp()}>
                    {fp()}
                  </span>
                )}
              </Show>
            </span>
            <span class="vault-marks">
              <Show when={m().offline}>
                <span class="vault-mark offline" title="Offline copy: kept on this computer and synced">
                  {v.copy_of ? "⇅ Copy" : "⇅ Synced"}
                </span>
              </Show>
              <Show when={m().online}>
                <span class="vault-mark online" title="Online: lives on this server">
                  <span class="vault-mark-dot" />
                  Online
                </span>
              </Show>
              <Show when={m().shared}>
                <span class="vault-mark shared" title="Shared with other accounts">Shared</span>
              </Show>
              <Show when={vaultAccessOf(v) === "viewer"}>
                <span class="vault-mark viewer" title="You can read this vault">View only</span>
              </Show>
            </span>
            <Show when={isCur()}>
              <span class="popover-check">✓</span>
            </Show>
          </button>
          <Show when={canRenameVault(v)}>
            <button
              type="button"
              class="vault-row-edit vault-rename"
              title={`Rename ${v.title}`}
              aria-label={`Rename ${v.title}`}
              onClick={(e) => {
                e.stopPropagation();
                setError("");
                if (isRenaming()) {
                  setRenaming(null);
                } else {
                  setRenameTitle(v.title);
                  setRenaming(v.name);
                }
              }}
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                <path d="M11.3 2.5a1.5 1.5 0 0 1 2.1 2.1l-7.5 7.5-3 .8.8-3 7.6-7.4Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" />
              </svg>
            </button>
          </Show>
        </div>
        <Show when={isRenaming()}>
          <form
            class="vault-inline-form vault-rename-form"
            onSubmit={(e) => void submitRenameVault(v, e)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setRenaming(null);
              }
            }}
          >
            <input
              class="input compact vault-rename-input"
              placeholder="Vault name"
              value={renameTitle()}
              onInput={setInput(setRenameTitle)}
              autofocus
            />
            <button type="submit" class="btn compact primary" disabled={busy() || !renameTitle().trim()}>
              Save
            </button>
            <button type="button" class="btn compact" onClick={() => setRenaming(null)}>
              Cancel
            </button>
          </form>
        </Show>
        <Show when={!props.current && !copy() && props.here.canKeep()}>
          <div class="vault-row-actions">
            <button type="button" class="vault-chip vault-keep-copy" disabled={!!copying()} onClick={() => void keepCopy(v)}>
              {copying() === v.name ? "Copying…" : "↓ Keep offline copy"}
            </button>
          </div>
        </Show>
        <Show when={props.current && v.external && !v.copy_of}>
          <div class="vault-row-actions">
            <button
              type="button"
              class="vault-chip vault-unlink"
              title="Remove from this list (keeps the .trackr file on disk)"
              disabled={busy()}
              onClick={() => void unlinkExternal(v)}
            >
              Unlink file
            </button>
          </div>
        </Show>
        <Show when={props.current && v.copy_of && !isRemoving()}>
          <div class="vault-row-actions">
            <button type="button" class="vault-chip danger-hover vault-remove-copy" onClick={() => setRemoving({ name: v.name, pending: 0, message: "" })}>
              Remove offline copy…
            </button>
          </div>
        </Show>
        <Show when={isRemoving() ? removing() : null}>
          {(r) => (
            <div class="vault-row-confirm" data-copy={v.name}>
              <span>
                {r().pending > 0
                  ? `${r().message}. Remove anyway? Those changes stay only in the removed file.`
                  : "Remove this offline copy? Its file moves to the .removed folder; the vault stays on its home."}
              </span>
              <span class="vault-row-confirm-buttons">
                <button type="button" class="btn compact danger vault-remove-copy-confirm" disabled={busy()} onClick={() => void removeCopy(r())}>
                  {r().pending > 0 ? "Remove anyway" : "Remove"}
                </button>
                <button type="button" class="btn compact" onClick={() => setRemoving(null)}>
                  Keep
                </button>
              </span>
            </div>
          )}
        </Show>
      </div>
    );
  };

  const hostAddr = () => props.origin.replace(/^https?:\/\//, "");
  const isLocalHere = () => props.current && thisComputer();
  const showHostSub = () => !props.current && props.label.trim().toLowerCase() !== hostAddr().toLowerCase();
  const isActiveServer = () => serverOrigin(props.popover.activeUrl) === props.origin;

  return (
    <div
      class={isActiveServer() ? "vault-server-group active-server" : "vault-server-group"}
      data-server={props.origin}
    >
      <div class="vault-server-heading">
        <span class="vault-server-kind-icon" aria-hidden="true" title={isLocalHere() ? "This computer" : "Remote server"}>
          <Show
            when={isLocalHere()}
            fallback={
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <rect x="2.2" y="2.5" width="11.6" height="4.4" rx="1.2" stroke="currentColor" stroke-width="1.35" />
                <rect x="2.2" y="9.1" width="11.6" height="4.4" rx="1.2" stroke="currentColor" stroke-width="1.35" />
                <circle cx="4.8" cy="4.7" r="0.8" fill="currentColor" />
                <circle cx="4.8" cy="11.3" r="0.8" fill="currentColor" />
              </svg>
            }
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
              <rect x="2.2" y="3" width="11.6" height="8" rx="1.2" stroke="currentColor" stroke-width="1.35" />
              <path d="M1.5 13h13" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" />
            </svg>
          </Show>
        </span>
        <span class={state() === "ready" ? "status-dot online" : "status-dot"} />
        <div class="vault-server-heading-main">
          <div class="vault-server-heading-title-row">
            <span class="vault-server-heading-label" title={props.origin}>
              {props.label}
            </span>
            <span class={isLocalHere() ? "vault-server-tag local" : "vault-server-tag remote"}>
              {isLocalHere() ? "Local" : "Server"}
            </span>
          </div>
          <Show when={showHostSub()}>
            <span class="vault-server-heading-addr" title={props.origin}>
              {hostAddr()}
            </span>
          </Show>
        </div>
        <span class="vault-server-heading-host">
          <Show
            when={user()}
            fallback={
              <>
                <Show when={needsSetup()}>
                  <button type="button" class="vault-action-pill primary vault-setup-btn" onClick={() => setSettingUp(true)}>
                    Set up…
                  </button>
                </Show>
                <Show when={needsSignIn()}>
                  <button
                    type="button"
                    class="vault-action-pill primary vault-sign-in"
                    onClick={() => {
                      setError("");
                      setRegistering(false);
                      setSigningIn(true);
                    }}
                  >
                    Sign in…
                  </button>
                </Show>
                <Show when={canRegister()}>
                  <button
                    type="button"
                    class="vault-action-pill vault-register-btn"
                    onClick={() => {
                      setError("");
                      setSigningIn(false);
                      setRegistering(true);
                    }}
                  >
                    Register
                  </button>
                </Show>
                <Show when={state() === "token"}>
                  <button type="button" class="vault-action-pill primary vault-token-btn" onClick={() => setEnteringToken(true)}>
                    Enter token…
                  </button>
                </Show>
              </>
            }
          >
            {(u) => (
              <button
                type="button"
                class="vault-server-user"
                title={`My Account (${u().username}) — password & API keys`}
                onClick={() => {
                  const v = currentVault();
                  props.popover.onClose();
                  props.popover.onOpenAccounts("account", { name: v?.name ?? "", title: v?.title ?? "" }, props.origin);
                }}
              >
                {u().username}
              </button>
            )}
          </Show>
        </span>
      </div>

      <Show when={state() === "loading"}>
        <div class="vault-server-note muted">Loading vaults…</div>
      </Show>
      <Show when={state() === "unreachable"}>
        <div class="vault-server-note muted">Can't reach this server.</div>
      </Show>
      <Show when={state() === "token" && !enteringToken()}>
        <div class="vault-server-note muted">Access token required to connect.</div>
      </Show>
      <Show when={needsSetup() && !settingUp()}>
        <div class="vault-server-note muted">First-time admin setup needed.</div>
      </Show>
      <Show when={needsSignIn() && !signingIn() && !registering()}>
        <div class="vault-server-note muted">Not signed in yet.</div>
      </Show>
      <Show when={state() === "blocked"}>
        <div class="vault-server-note vault-mixed-content">
          This page is on https, so it can't reach an http server.{" "}
          <a href={props.origin} target="_blank" rel="noreferrer">
            Open it at its own address
          </a>
          .
        </div>
      </Show>

      <Show when={settingUp() && needsSetup()}>
        <form class="vault-inline-form vault-setup-form" onSubmit={setupAdmin}>
          <input class="input compact vault-setup-code" placeholder="Setup code" value={setupCode()} onInput={setInput(setSetupCode)} autofocus />
          <input class="input compact vault-setup-user" placeholder="Admin username" autocomplete="username" value={username()} onInput={setInput(setUsername)} />
          <input class="input compact vault-setup-password" type="password" placeholder="Password (8+ chars)" autocomplete="new-password" value={password()} onInput={setInput(setPassword)} />
          <button type="submit" class="btn compact primary" disabled={busy() || !setupCode().trim() || !username().trim() || !password()}>
            {busy() ? "Setting up…" : "Create admin"}
          </button>
        </form>
      </Show>

      <Show when={signingIn() && needsSignIn()}>
        <form class="vault-inline-form vault-sign-in-form" onSubmit={signIn}>
          <input class="input compact vault-sign-in-user" placeholder="Username" autocomplete="username" value={username()} onInput={setInput(setUsername)} autofocus />
          <input class="input compact vault-sign-in-password" type="password" placeholder="Password" autocomplete="current-password" value={password()} onInput={setInput(setPassword)} />
          <button type="submit" class="btn compact primary" disabled={busy()}>
            {busy() ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </Show>

      <Show when={registering() && canRegister()}>
        <form class="vault-inline-form vault-register-form" onSubmit={registerAccount}>
          <Show when={registrationMode() === "invite"}>
            <input class="input compact vault-register-invite" placeholder="Invite code" value={inviteCode()} onInput={setInput(setInviteCode)} autofocus />
          </Show>
          <input
            class="input compact vault-register-user"
            placeholder="Username"
            autocomplete="username"
            value={username()}
            onInput={setInput(setUsername)}
            autofocus={registrationMode() === "open"}
          />
          <input class="input compact vault-register-password" type="password" placeholder="Password (8+ chars)" autocomplete="new-password" value={password()} onInput={setInput(setPassword)} />
          <button
            type="submit"
            class="btn compact primary"
            disabled={busy() || !username().trim() || !password() || (registrationMode() === "invite" && !inviteCode().trim())}
          >
            {busy() ? "Creating…" : "Create account"}
          </button>
        </form>
      </Show>

      <Show when={enteringToken() && state() === "token"}>
        <form class="vault-inline-form vault-token-form" onSubmit={submitAccessToken}>
          <input class="input compact vault-token-input" type="password" placeholder="Access token (trk_…)" value={accessToken()} onInput={setInput(setAccessToken)} autofocus />
          <button type="submit" class="btn compact primary" disabled={busy() || !accessToken().trim()}>
            {busy() ? "Checking…" : "Connect"}
          </button>
        </form>
      </Show>

      <Show when={state() === "ready" && !needsSignIn() && !needsSetup()}>
        <div class="vault-server-vaults">
          <Show
            when={vaultsMode()}
            fallback={
              <Show
                when={props.current}
                fallback={
                  <button
                    type="button"
                    class={activeVaultNorm() === normalizeVaultUrl(props.origin) ? "tree-item vault-row active" : "tree-item vault-row"}
                    onClick={() => {
                      props.popover.onClose();
                      if (props.here.isDesktop()) {
                        openRemoteInDesktop("", "");
                      } else {
                        go(`${props.origin}/`);
                      }
                    }}
                  >
                    <span class="tree-label">{(meta()?.workspaces ?? [])[0]?.name ?? props.origin}</span>
                    <span class="vault-marks">
                      <Show when={!thisComputer()}>
                        <span class="vault-mark online" title="Online: lives on this server">●</span>
                      </Show>
                    </span>
                  </button>
                }
              >
                {/* A single-vault server: its workspaces, switched in place. */}
                <For each={props.popover.connected ? props.popover.serverWorkspaces : []}>
                  {(w) => {
                    const isCur = () => props.popover.workspace?.id === w.id;
                    return (
                      <button
                        type="button"
                        class={isCur() ? "tree-item vault-row active" : "tree-item vault-row"}
                        onClick={() => {
                          props.popover.onClose();
                          if (!isCur()) props.popover.onConnectTo(props.popover.activeUrl, w.id);
                        }}
                      >
                        <span class="tree-label">{w.name}</span>
                        <span class="vault-marks">
                          <Show when={isCur() && props.popover.offlineCopy}>
                            <span class="vault-mark offline" title="Offline copy: kept on this computer and synced">⇅</span>
                          </Show>
                          <Show when={!thisComputer()}>
                            <span class="vault-mark online" title="Online: lives on this server">●</span>
                          </Show>
                        </span>
                        <Show when={isCur()}>
                          <span class="popover-check">✓</span>
                        </Show>
                      </button>
                    );
                  }}
                </For>
              </Show>
            }
          >
            <Show when={(meta()?.vaults ?? []).length > 0} fallback={<div class="vault-server-note muted">No vaults here yet.</div>}>
              <For each={meta()?.vaults ?? []}>{(v) => VaultRow(v)}</For>
            </Show>
          </Show>
        </div>

        <Show when={creating()}>
          <form class="vault-inline-form vault-new-form" onSubmit={createVault}>
            <input class="input compact vault-new-name" placeholder="Vault name" value={newName()} onInput={setInput(setNewName)} autofocus />
            <button type="submit" class="btn compact primary" disabled={busy() || !newName().trim()}>
              Create
            </button>
          </form>
        </Show>

        <Show when={openingFile()}>
          <form
            class="vault-inline-form vault-open-form"
            onSubmit={(e) => {
              e.preventDefault();
              void openExternalPath(openPath());
            }}
          >
            <input
              class="input compact vault-open-path"
              placeholder="~/Notes/work.trackr or folder"
              value={openPath()}
              onInput={setInput(setOpenPath)}
              autofocus
            />
            <button type="submit" class="btn compact primary" disabled={busy() || !openPath().trim()}>
              Open
            </button>
          </form>
          <div class="vault-group-actions">
            <button type="button" class="vault-link vault-pick-file" disabled={busy()} onClick={() => void pickExternal("file")}>
              Browse file…
            </button>
            <button type="button" class="vault-link vault-pick-folder" disabled={busy()} onClick={() => void pickExternal("folder")}>
              Browse folder…
            </button>
            <button type="button" class="vault-link" onClick={() => setOpeningFile(false)}>
              Cancel
            </button>
          </div>
        </Show>

        <div class="vault-group-actions">
          <div class="vault-group-actions-left">
            <Show when={canCreateVaults(meta()) && !creating()}>
              <button type="button" class="vault-chip vault-new" onClick={() => { setOpeningFile(false); setCreating(true); }}>
                + New vault
              </button>
            </Show>
            <Show when={props.current && thisComputer() && vaultsMode() && !openingFile()}>
              <button type="button" class="vault-chip vault-open-file" onClick={() => { setCreating(false); setOpeningFile(true); }}>
                + Open file…
              </button>
            </Show>
            <Show when={currentVault() && meta()?.accounts && (user()?.is_admin || currentVault()?.role === "owner")}>
              <button
                type="button"
                class="vault-chip vault-members"
                onClick={() => {
                  const v = currentVault();
                  if (!v) return;
                  props.popover.onClose();
                  props.popover.onOpenAccounts("members", { name: v.name, title: v.title }, props.origin);
                }}
              >
                Members…
              </button>
            </Show>
            <Show when={user()?.is_admin}>
              <button
                type="button"
                class="vault-chip vault-users"
                onClick={() => {
                  const v = currentVault();
                  props.popover.onClose();
                  props.popover.onOpenAccounts("users", { name: v?.name ?? "", title: v?.title ?? "" }, props.origin);
                }}
              >
                Users…
              </button>
            </Show>
            <Show when={user()}>
              <button
                type="button"
                class="vault-chip vault-account"
                onClick={() => {
                  const v = currentVault();
                  props.popover.onClose();
                  props.popover.onOpenAccounts("account", { name: v?.name ?? "", title: v?.title ?? "" }, props.origin);
                }}
              >
                Account…
              </button>
            </Show>
          </div>
          <div class="vault-group-actions-right">
            <Show when={user()}>
              {(u) => (
                <button type="button" class="vault-chip danger-hover vault-sign-out" onClick={() => void signOut()}>
                  Log out {u().username}
                </button>
              )}
            </Show>
            <Show when={!props.current && !user() && hasToken()}>
              <button type="button" class="vault-chip danger-hover vault-sign-out" onClick={() => void signOut()}>
                Log out
              </button>
            </Show>
            <Show when={!props.current}>
              <button
                type="button"
                class="vault-chip danger-hover vault-remove-server"
                title="Remove this server from the list"
                onClick={() => removeServer()}
              >
                Remove
              </button>
            </Show>
          </div>
        </div>
      </Show>

      <Show when={!props.current && (state() !== "ready" || needsSignIn() || needsSetup())}>
        <div class="vault-group-actions">
          <div class="vault-group-actions-right">
            <button type="button" class="vault-chip danger-hover vault-remove-server" onClick={() => removeServer()}>
              Remove server
            </button>
          </div>
        </div>
      </Show>

      {error() && <div class="vault-server-note login-error">{error()}</div>}
    </div>
  );
}

export function VaultSwitcherPopover(props: VaultSwitcherPopoverProps) {
  const [adding, setAdding] = createSignal(false);
  const [justAdded, setJustAdded] = createSignal("");
  const [copies, setCopies] = createSignal<Record<string, ServerVault>>({});
  const [canKeep, setCanKeep] = createSignal(false);
  const [isDesktop, setIsDesktop] = createSignal(false);
  let reloadHere = () => {};

  // Anchor on the host server serving this page so "This computer" stays at
  // the top (with Keep offline copy + Open file) even when viewing a remote vault.
  const hostOrigin = () =>
    (typeof window !== "undefined" ? serverOrigin(window.location.origin) : "") || serverOrigin(props.activeUrl);
  const others = () => otherServers(props.vaults, hostOrigin());
  const here: CopiesHere = {
    get origin() {
      return hostOrigin();
    },
    copies,
    canKeep,
    isDesktop,
    set: (keep, list, desktop) => {
      setCanKeep(keep);
      setCopies(list);
      setIsDesktop(desktop);
    },
    reload: () => reloadHere(),
    onReload: (fn) => {
      reloadHere = fn;
    },
  };

  return (
    <div class="vault-popover">
      <div class="vault-popover-header">
        <span class="vault-popover-title">Vaults &amp; Servers</span>
      </div>
      <div class="vault-switcher-scroll">
        <Show when={hostOrigin()}>
          {(origin) => <ServerGroup origin={origin()} label={serverLabel(origin())} current popover={props} here={here} />}
        </Show>
        <For each={others()}>
          {(s) => <ServerGroup origin={s.origin} label={s.label} current={false} autoPrompt={justAdded() === s.origin} popover={props} here={here} />}
        </For>
      </div>

      <Show when={adding()}>
        <AddServerForm
          known={[hostOrigin(), ...others().map((s) => s.origin)]}
          onAdd={(label, origin) => {
            setJustAdded(origin);
            props.onAddServer(label, origin);
          }}
          onDone={() => setAdding(false)}
        />
      </Show>

      <div class="vault-popover-footer">
        <button type="button" class="tree-item vault-add-server" onClick={() => setAdding(!adding())}>
          <span class="muted">+</span>
          <span class="tree-label">Add server</span>
        </button>
        <button
          type="button"
          class="tree-item vault-settings-link"
          onClick={() => {
            props.onClose();
            props.onOpenVaultSettings();
          }}
        >
          <span class="muted">⚙</span>
          <span class="tree-label">Settings</span>
        </button>
      </div>
    </div>
  );
}
