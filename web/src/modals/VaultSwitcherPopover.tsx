// The vault menu at the bottom of the sidebar: this server's vaults, then one
// group per other saved server, each with who is signed in there (or a
// sign-in form), + New vault where the account may make one, + Add server and
// settings. See servers.ts for how other servers are called and switched to.

import { For, Show, createSignal, onSettled } from "solid-js";
import type { VaultConnection, Workspace } from "../api";
import {
  blockedByMixedContent,
  canCreateVaults,
  handoffUrl,
  isLoopbackOrigin,
  loadServerTokens,
  saveServerToken,
  serverCall,
  serverLabel,
  serverOrigin,
  otherServers,
  vaultMarkers,
  type ServerMeta,
  type ServerUser,
  type ServerVault,
} from "../servers";
import { pageVaultPrefix } from "../workspacePrefs";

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
  /** Opens the accounts window of the current server on users or members. */
  onOpenAccounts: (tab: "users" | "members", vault: { name: string; title: string }) => void;
}

type GroupState = "loading" | "ready" | "unreachable" | "blocked";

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
  popover: VaultSwitcherPopoverProps;
}

function ServerGroup(props: ServerGroupProps) {
  const [state, setState] = createSignal<GroupState>("loading");
  const [meta, setMeta] = createSignal<ServerMeta | null>(null);
  // Read right after it changes (Solid batches signal writes), so a plain value.
  let token = props.current ? "" : (loadServerTokens()[props.origin] ?? "");
  const setToken = (t: string) => {
    token = t;
    saveServerToken(props.origin, t);
  };
  const [signingIn, setSigningIn] = createSignal(false);
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [creating, setCreating] = createSignal(false);
  const [newName, setNewName] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const thisComputer = () => isLoopbackOrigin(props.origin);
  const user = (): ServerUser | null => meta()?.user ?? null;
  const vaultsMode = () => meta()?.mode === "vaults";
  const needsSignIn = () => !props.current && vaultsMode() && !!meta()?.accounts && !user();
  const currentPath = () => (props.current ? pageVaultPrefix() : "");
  const currentVault = () => (meta()?.vaults ?? []).find((v) => v.path === currentPath()) ?? null;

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
    } catch {
      setState("unreachable");
    }
  }

  onSettled(() => {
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

  async function signOut() {
    if (props.current) {
      await fetch("/api/v1/auth/logout", { method: "POST" }).catch(() => undefined);
      window.location.reload();
      return;
    }
    await serverCall(props.origin, "POST", "/api/v1/auth/logout", { token }).catch(() => undefined);
    setToken("");
    await load();
  }

  function open(v: ServerVault) {
    props.popover.onClose();
    if (props.current) {
      if (v.path !== currentPath()) go(handoffUrl(props.origin, v.path));
      return;
    }
    go(handoffUrl(props.origin, v.path, token));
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
      go(handoffUrl(props.origin, made.path, props.current ? "" : token));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  const markers = (v: ServerVault) =>
    vaultMarkers(v, { thisComputer: thisComputer(), offlineCopy: props.current && v.path === currentPath() && props.popover.offlineCopy });

  const VaultRow = (v: ServerVault) => {
    const isCur = () => props.current && v.path === currentPath();
    const m = () => markers(v);
    return (
      <button
        type="button"
        class={isCur() ? "tree-item vault-row active" : "tree-item vault-row"}
        data-vault={v.name}
        title={`${v.title} · ${props.origin}${v.path}/`}
        onClick={() => open(v)}
      >
        <span class="tree-label">{v.title}</span>
        <span class="vault-marks">
          <Show when={m().offline}>
            <span class="vault-mark offline" title="Offline copy: kept on this computer and synced">⇅</span>
          </Show>
          <Show when={m().online}>
            <span class="vault-mark online" title="Online: lives on this server">online</span>
          </Show>
          <Show when={m().shared}>
            <span class="vault-mark shared" title="Shared with other accounts">shared</span>
          </Show>
          <Show when={v.role === "viewer"}>
            <span class="vault-mark viewer" title="You can read this vault">view only</span>
          </Show>
        </span>
        <Show when={isCur()}>
          <span class="popover-check">✓</span>
        </Show>
      </button>
    );
  };

  return (
    <div class="vault-server-group" data-server={props.origin}>
      <div class="vault-server-heading">
        <span class={state() === "ready" ? "status-dot online" : "status-dot"} />
        <span class="vault-server-heading-label" title={props.origin}>
          {props.label}
        </span>
        <span class="vault-server-heading-host">
          <Show
            when={user()}
            fallback={
              <Show when={needsSignIn()}>
                <button type="button" class="vault-link vault-sign-in" onClick={() => setSigningIn(!signingIn())}>
                  Sign in…
                </button>
              </Show>
            }
          >
            {(u) => <span class="vault-server-user">{u().username}</span>}
          </Show>
        </span>
      </div>

      <Show when={state() === "loading"}>
        <div class="vault-server-note muted">Loading vaults…</div>
      </Show>
      <Show when={state() === "unreachable"}>
        <div class="vault-server-note muted">Can't reach this server.</div>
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

      <Show when={signingIn() && needsSignIn()}>
        <form class="vault-inline-form vault-sign-in-form" onSubmit={signIn}>
          <input class="input compact vault-sign-in-user" placeholder="Username" autocomplete="username" value={username()} onInput={setInput(setUsername)} autofocus />
          <input class="input compact vault-sign-in-password" type="password" placeholder="Password" autocomplete="current-password" value={password()} onInput={setInput(setPassword)} />
          <button type="submit" class="btn compact primary" disabled={busy()}>
            {busy() ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </Show>

      <Show when={state() === "ready" && !needsSignIn()}>
        <Show
          when={vaultsMode()}
          fallback={
            <Show
              when={props.current}
              fallback={
                <button type="button" class="tree-item vault-row" onClick={() => go(`${props.origin}/`)}>
                  <span class="tree-label">{(meta()?.workspaces ?? [])[0]?.name ?? props.origin}</span>
                  <span class="vault-marks">
                    <Show when={!thisComputer()}>
                      <span class="vault-mark online">online</span>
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
                          <span class="vault-mark online">online</span>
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

        <Show when={creating()}>
          <form class="vault-inline-form vault-new-form" onSubmit={createVault}>
            <input class="input compact vault-new-name" placeholder="Vault name" value={newName()} onInput={setInput(setNewName)} autofocus />
            <button type="submit" class="btn compact primary" disabled={busy() || !newName().trim()}>
              Create
            </button>
          </form>
        </Show>

        <div class="vault-group-actions">
          <Show when={canCreateVaults(meta()) && !creating()}>
            <button type="button" class="vault-link vault-new" onClick={() => setCreating(true)}>
              + New vault
            </button>
          </Show>
          <Show when={props.current && currentVault() && meta()?.accounts && (user()?.is_admin || currentVault()?.role === "owner")}>
            <button
              type="button"
              class="vault-link vault-members"
              onClick={() => {
                const v = currentVault();
                if (!v) return;
                props.popover.onClose();
                props.popover.onOpenAccounts("members", { name: v.name, title: v.title });
              }}
            >
              Members…
            </button>
          </Show>
          <Show when={props.current && user()?.is_admin}>
            <button
              type="button"
              class="vault-link vault-users"
              onClick={() => {
                const v = currentVault();
                props.popover.onClose();
                props.popover.onOpenAccounts("users", { name: v?.name ?? "", title: v?.title ?? "" });
              }}
            >
              Users…
            </button>
          </Show>
          <Show when={user()}>
            {(u) => (
              <button type="button" class="vault-link vault-sign-out" onClick={() => void signOut()}>
                Sign out {u().username}
              </button>
            )}
          </Show>
          <Show when={!props.current}>
            <button
              type="button"
              class="vault-link vault-remove-server"
              title="Remove this server from the list"
              onClick={() => {
                saveServerToken(props.origin, "");
                props.popover.onRemoveServer(props.origin);
              }}
            >
              Remove
            </button>
          </Show>
        </div>
      </Show>

      <Show when={!props.current && (state() !== "ready" || needsSignIn())}>
        <div class="vault-group-actions">
          <button type="button" class="vault-link vault-remove-server" onClick={() => props.popover.onRemoveServer(props.origin)}>
            Remove
          </button>
        </div>
      </Show>

      {error() && <div class="vault-server-note login-error">{error()}</div>}
    </div>
  );
}

export function VaultSwitcherPopover(props: VaultSwitcherPopoverProps) {
  const [adding, setAdding] = createSignal(false);
  const [newUrl, setNewUrl] = createSignal("");
  const [addError, setAddError] = createSignal("");

  const currentOrigin = () => serverOrigin(props.activeUrl);
  const others = () => otherServers(props.vaults, currentOrigin());

  function addServer(e: Event) {
    e.preventDefault();
    const origin = serverOrigin(newUrl());
    if (!origin) {
      setAddError("That isn't a server address.");
      return;
    }
    if (origin === currentOrigin() || others().some((s) => s.origin === origin)) {
      setAddError("That server is already in the list.");
      return;
    }
    props.onAddServer(origin.replace(/^https?:\/\//, ""), origin);
    setNewUrl("");
    setAddError("");
    setAdding(false);
  }

  return (
    <div class="vault-popover">
      <div class="vault-switcher-scroll">
        <Show when={currentOrigin()}>
          {(origin) => <ServerGroup origin={origin()} label={serverLabel(origin())} current popover={props} />}
        </Show>
        <For each={others()}>
          {(s) => <ServerGroup origin={s.origin} label={s.label} current={false} popover={props} />}
        </For>
      </div>

      <Show when={adding()}>
        <form class="vault-inline-form vault-add-server-form" onSubmit={addServer}>
          <input
            class="input compact vault-add-server-url"
            placeholder="https://trackr.example.com"
            value={newUrl()}
            onInput={setInput(setNewUrl)}
            autofocus
          />
          <button type="submit" class="btn compact primary">
            Add
          </button>
        </form>
        {addError() && <div class="vault-server-note login-error">{addError()}</div>}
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
