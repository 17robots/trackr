import { Show, createSignal, onSettled } from "solid-js";
import {
  blockedByMixedContent,
  loadServerTokens,
  registerRemoteProxy,
  saveServerToken,
  serverCall,
  ServerCallError,
  type ServerMeta,
  type ServerUser,
} from "../servers";
import { clearOfflineAttachmentsForOrigin } from "../app/offlineAttachments";
import { clearOfflineEditsForOrigin } from "../app/offlineEdits";
import { deleteVaultSnapshotsForOrigin } from "../app/vaultSnapshotCache";
import { ServerAuthForms, type InlineAuthMode } from "./ServerAuthForms";
import { IconX } from "../Icons";

type SettingsServerState = "loading" | "ready" | "token" | "unreachable" | "blocked";

export interface SettingsServerRowProps {
  origin: string;
  label: string;
  autoPrompt?: boolean;
  onRemove: () => void;
  onTokenChanged?: () => void;
  onLoggedOut?: () => void;
}

export function SettingsServerRow(props: SettingsServerRowProps) {
  const [state, setState] = createSignal<SettingsServerState>("loading");
  const [meta, setMeta] = createSignal<ServerMeta | null>(null);
  let token = loadServerTokens()[props.origin] ?? "";
  const [hasToken, setHasToken] = createSignal(!!token);
  const setToken = (t: string) => {
    token = t;
    setHasToken(!!t);
    saveServerToken(props.origin, t);
    props.onTokenChanged?.();
  };
  const [authMode, setAuthMode] = createSignal<InlineAuthMode>("none");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");

  const user = (): ServerUser | null => meta()?.user ?? null;
  const vaultsMode = () => meta()?.mode === "vaults";
  const needsSetup = () => vaultsMode() && !!meta()?.setup_needed;
  const needsSignIn = () => vaultsMode() && !!meta()?.accounts && !user();
  const registrationMode = () => meta()?.registration ?? "closed";
  const canRegister = () => needsSignIn() && (registrationMode() === "open" || registrationMode() === "invite");
  const host = () => props.origin.replace(/^https?:\/\//, "");

  async function load(autoOpen = false) {
    setState("loading");
    if (blockedByMixedContent(window.location.protocol, props.origin)) {
      setState("blocked");
      return;
    }
    try {
      const next = await Promise.race([
        serverCall<ServerMeta>(props.origin, "GET", "/api/v1/meta", { token: token || undefined }),
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), 4000)),
      ]);
      if (token && next.accounts && !next.user) setToken("");
      setMeta(next);
      setState("ready");
      if (autoOpen) {
        if (next.mode === "vaults" && next.setup_needed) setAuthMode("setup");
        else if (next.mode === "vaults" && next.accounts && !next.user) setAuthMode("sign-in");
      }
    } catch (err) {
      if (err instanceof ServerCallError && err.status === 401) {
        if (token) setToken("");
        setState("token");
        if (autoOpen) setAuthMode("token");
        return;
      }
      setState("unreachable");
    }
  }

  onSettled(() => {
    void load(!!props.autoPrompt);
  });

  const activeAuthMode = (): InlineAuthMode => {
    const m = authMode();
    if (m === "setup" && needsSetup()) return "setup";
    if (m === "sign-in" && needsSignIn()) return "sign-in";
    if (m === "register" && canRegister()) return "register";
    if (m === "token" && state() === "token") return "token";
    return "none";
  };

  async function onAuthenticated(nextToken: string) {
    if (nextToken) setToken(nextToken);
    setAuthMode("none");
    await load(false);
  }

  async function signOut() {
    setBusy(true);
    setError("");
    if (token) {
      await serverCall(props.origin, "POST", "/api/v1/auth/logout", { token }).catch(() => undefined);
    }
    setToken("");
    clearOfflineEditsForOrigin(props.origin);
    await Promise.allSettled([
      registerRemoteProxy(props.origin, ""),
      deleteVaultSnapshotsForOrigin(props.origin),
      clearOfflineAttachmentsForOrigin(props.origin),
    ]);
    props.onLoggedOut?.();
    await load(false);
    setBusy(false);
  }

  const statusText = () => {
    const u = user();
    if (u) {
      const count = meta()?.vaults?.length ?? 0;
      return count > 0 ? `signed in as ${u.username} · ${count} ${count === 1 ? "vault" : "vaults"}` : `signed in as ${u.username}`;
    }
    if (state() === "loading") return hasToken() ? "signed in · checking…" : "checking…";
    if (state() === "unreachable") return "can't reach server";
    if (state() === "blocked") return "blocked (http from https)";
    if (state() === "token") return "token required";
    if (needsSetup()) return "setup needed";
    if (needsSignIn()) return "not signed in";
    if (hasToken()) return "signed in";
    return "connected";
  };

  return (
    <div class="settings-server-item">
      <div class="vault-server-row settings-server-row" data-server={props.origin}>
        <span class={state() === "ready" && !needsSignIn() && !needsSetup() ? "status-dot online" : "status-dot"} />
        <span class="tree-label">{props.label}</span>
        <span class="muted settings-server-origin">
          {host()} · {statusText()}
        </span>
        <Show when={user() || (hasToken() && state() === "ready")}>
          <button
            type="button"
            class="btn compact settings-sign-out"
            disabled={busy()}
            onClick={() => void signOut()}
          >
            Log out
          </button>
        </Show>
        <Show when={needsSetup()}>
          <button
            type="button"
            class="btn compact primary settings-setup-btn"
            onClick={() => {
              setError("");
              setAuthMode(activeAuthMode() === "setup" ? "none" : "setup");
            }}
          >
            {activeAuthMode() === "setup" ? "Cancel" : "Set up…"}
          </button>
        </Show>
        <Show when={needsSignIn()}>
          <button
            type="button"
            class="btn compact primary settings-sign-in"
            onClick={() => {
              setError("");
              setAuthMode(activeAuthMode() === "sign-in" ? "none" : "sign-in");
            }}
          >
            {activeAuthMode() === "sign-in" ? "Cancel" : "Sign in…"}
          </button>
        </Show>
        <Show when={canRegister()}>
          <button
            type="button"
            class="btn compact settings-register-btn"
            onClick={() => {
              setError("");
              setAuthMode(activeAuthMode() === "register" ? "none" : "register");
            }}
          >
            {activeAuthMode() === "register" ? "Cancel" : "Register"}
          </button>
        </Show>
        <Show when={state() === "token"}>
          <button
            type="button"
            class="btn compact primary settings-token-btn"
            onClick={() => {
              setError("");
              setAuthMode(activeAuthMode() === "token" ? "none" : "token");
            }}
          >
            {activeAuthMode() === "token" ? "Cancel" : "Enter token…"}
          </button>
        </Show>
        <Show when={state() === "unreachable"}>
          <button type="button" class="btn compact" onClick={() => void load(false)}>
            Retry
          </button>
        </Show>
        <button
          type="button"
          class="icon-btn danger-hover settings-remove-server"
          title={`Remove ${props.label} (and sign out there)`}
          onClick={() => props.onRemove()}
        ><IconX size={14} /></button>
      </div>

      <ServerAuthForms
        origin={props.origin}
        prefix="settings"
        mode={activeAuthMode()}
        registrationMode={registrationMode()}
        authProviders={meta()?.auth_providers}
        onAuthenticated={onAuthenticated}
        onError={setError}
      />

      <Show when={error()}>
        <div class="vault-server-note login-error">{error()}</div>
      </Show>
    </div>
  );
}
