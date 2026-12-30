// Shown instead of the app when the server wants a login first:
// - "token": a single vault served beyond its own computer (trackr serve --host)
//   takes an access token from trackr token new;
// - "account": a server with accounts (trackr serve --vaults) takes a username
//   and password;
// - "setup": such a server with no accounts yet takes the setup code it printed
//   and the admin's username and password.

import "./styles/02-login-screen.css";
import { createSignal, For, onSettled, Show } from "solid-js";
import {
  oauthStartUrl,
  saveServerToken,
  takeAuthFeedbackFromHash,
  takeInviteFromHash,
  type PublicAuthProvider,
  type ServerMeta,
} from "./servers";
import { pageVaultPrefix } from "./workspacePrefs";

export type LoginKind = "token" | "account" | "setup";

export function LoginScreen(props: { kind: LoginKind }) {
  const [token, setToken] = createSignal("");
  const [code, setCode] = createSignal("");
  const [inviteCode, setInviteCode] = createSignal("");
  const [resetToken, setResetToken] = createSignal("");
  const [mode, setMode] = createSignal<"login" | "register" | "forgot" | "reset">("login");
  const [registration, setRegistration] = createSignal<"open" | "invite" | "closed">("closed");
  const [ssoOnly, setSsoOnly] = createSignal(false);
  const [showAdminPw, setShowAdminPw] = createSignal(false);
  const [emailEnabled, setEmailEnabled] = createSignal(false);
  const [authProviders, setAuthProviders] = createSignal<PublicAuthProvider[]>([]);
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [error, setError] = createSignal("");
  const [notice, setNotice] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  onSettled(() => {
    if (props.kind !== "account") return;
    const feedback = takeAuthFeedbackFromHash();
    if (feedback.error) setError(feedback.error);
    const params = new URLSearchParams(window.location.search);
    const qsInvite = (params.get("invite") ?? "").trim();
    const qsReset = (params.get("reset") ?? "").trim();
    const hashInvite = takeInviteFromHash() || qsInvite;
    if (qsReset) {
      setResetToken(qsReset);
      setMode("reset");
    } else if (hashInvite) {
      setInviteCode(hashInvite);
      setMode("register");
    }
    void fetch("/api/v1/meta")
      .then((r) => (r.ok ? r.json() : null))
      .then((m: ServerMeta | null) => {
        if (m?.registration === "open" || m?.registration === "invite") {
          setRegistration(m.registration);
        }
        if (m?.sso_only) setSsoOnly(true);
        if (m?.email_enabled) setEmailEnabled(true);
        if (Array.isArray(m?.auth_providers)) {
          setAuthProviders(m.auth_providers);
        }
      })
      .catch(() => undefined);
  });

  const canRegister = () =>
    props.kind === "account" &&
    mode() !== "reset" &&
    mode() !== "forgot" &&
    (registration() === "open" || registration() === "invite" || inviteCode().length > 0);
  const isRegister = () => props.kind === "account" && mode() === "register";
  const isForgot = () => props.kind === "account" && mode() === "forgot";
  const isReset = () => props.kind === "account" && mode() === "reset";
  const needsInvite = () => isRegister() && registration() !== "open";
  const passwordHiddenBySso = () =>
    props.kind === "account" &&
    mode() === "login" &&
    ssoOnly() &&
    authProviders().length > 0 &&
    !showAdminPw();

  const ready = () => {
    if (props.kind === "token") return token().trim().length > 0;
    if (props.kind === "setup" && !code().trim()) return false;
    if (isForgot()) return username().trim().length > 0;
    if (isReset()) return resetToken().trim().length > 0 && password().length >= 8;
    if (needsInvite() && !inviteCode().trim()) return false;
    return username().trim().length > 0 && password().length > 0;
  };

  function request(): { url: string; body: unknown } {
    // Accounts belong to the whole server, so they sign in at its root.
    if (props.kind === "account") {
      if (isForgot()) {
        return { url: "/api/v1/auth/forgot-password", body: { username: username().trim() } };
      }
      if (isReset()) {
        return {
          url: "/api/v1/auth/reset-password",
          body: { token: resetToken().trim(), password: password() },
        };
      }
      if (isRegister()) {
        const body: Record<string, string> = { username: username().trim(), password: password() };
        if (inviteCode().trim()) body.invite = inviteCode().trim();
        return { url: "/api/v1/auth/register", body };
      }
      return { url: "/api/v1/auth/login", body: { username: username().trim(), password: password() } };
    }
    if (props.kind === "setup") {
      return {
        url: "/api/v1/setup",
        body: { code: code().trim(), username: username().trim(), password: password() },
      };
    }
    return { url: `${pageVaultPrefix()}/api/v1/login`, body: { token: token().trim() } };
  }

  async function submit(e: Event) {
    e.preventDefault();
    if (!ready() || busy()) return;
    setBusy(true);
    setError("");
    setNotice("");
    const { url, body } = request();
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        if (isForgot()) {
          setNotice("If an account with an email matches, a password reset link has been sent.");
          setBusy(false);
          return;
        }
        if (isReset()) {
          setNotice("Password updated! You can now sign in with your new password.");
          setResetToken("");
          setPassword("");
          setMode("login");
          try {
            window.history.replaceState(null, "", window.location.pathname);
          } catch {
            // ignore
          }
          setBusy(false);
          return;
        }
        const reply = (await res.json().catch(() => ({}))) as { token?: string; vault_path?: string };
        if (props.kind === "account" && reply.token) {
          saveServerToken(window.location.origin, reply.token);
        }
        if (isRegister()) {
          window.location.assign(reply.vault_path || "/");
        } else {
          window.location.reload();
        }
        return;
      }
      const reply = (await res.json().catch(() => ({}))) as { error?: string };
      setError(reply.error || `Sign-in failed (HTTP ${res.status})`);
    } catch {
      setError("Can't reach the Trackr server.");
    }
    setBusy(false);
  }

  return (
    <div class="login-screen">
      <form class="login-card" onSubmit={submit}>
        <h1>Trackr</h1>
        <Show when={canRegister()}>
          <div class="segmented login-mode-tabs" style="width: 100%; justify-content: space-between">
            <button
              type="button"
              style="flex: 1"
              class={mode() === "login" ? "active login-tab-signin" : "login-tab-signin"}
              onClick={() => {
                setError("");
                setMode("login");
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              style="flex: 1"
              class={mode() === "register" ? "active login-tab-register" : "login-tab-register"}
              onClick={() => {
                setError("");
                setMode("register");
              }}
            >
              Create account
            </button>
          </div>
        </Show>
        <Show when={props.kind === "token"}>
          <p class="muted">
            This server is open to other computers, so it needs an access token. Make one on the server's computer
            with <code>trackr token new</code>.
          </p>
          <input
            class="login-token"
            type="password"
            placeholder="trk_…"
            value={token()}
            onInput={(e) => setToken(e.currentTarget.value)}
            autofocus
          />
        </Show>
        <Show when={props.kind === "setup"}>
          <p class="muted">
            This server has no accounts yet. Create its admin with the setup code it printed when it started.
          </p>
          <input
            class="login-code"
            placeholder="Setup code"
            value={code()}
            onInput={(e) => setCode(e.currentTarget.value)}
            autofocus
          />
        </Show>
        <Show when={props.kind === "account" && !isForgot() && !isReset() && authProviders().length > 0}>
          <div style="display: flex; flex-direction: column; gap: 6px; margin-bottom: 4px">
            <For each={authProviders()}>
              {(prov) => (
                <a
                  class={ssoOnly() ? "btn primary login-oauth-btn" : "btn login-oauth-btn"}
                  style="justify-content: center; text-decoration: none"
                  href={oauthStartUrl("", prov.id, {
                    mode: isRegister() ? "register" : "login",
                    invite: inviteCode().trim() || undefined,
                    returnTo: "/",
                  })}
                >
                  Continue with {prov.label}
                </a>
              )}
            </For>
            <Show
              when={!passwordHiddenBySso()}
              fallback={
                <button
                  type="button"
                  class="ghost-tool"
                  style="font-size: 11.5px; margin-top: 4px; align-self: center"
                  onClick={() => setShowAdminPw(true)}
                >
                  Admin password sign-in
                </button>
              }
            >
              <div class="muted" style="text-align: center; font-size: 11px; margin: 2px 0">
                or continue with password
              </div>
            </Show>
          </div>
        </Show>
        <Show when={props.kind !== "token" && !passwordHiddenBySso()}>
          <Show when={props.kind === "account" && mode() === "login"}>
            <p class="muted">Sign in to this server.</p>
          </Show>
          <Show when={isForgot()}>
            <p class="muted">Enter your username or email to receive a password reset link.</p>
          </Show>
          <Show when={isReset()}>
            <p class="muted">Choose a new password for your account.</p>
          </Show>
          <Show when={isRegister()}>
            <p class="muted">
              {needsInvite()
                ? "Create an account with your invite code."
                : "Create an account on this server. You'll start with your own private vault."}
            </p>
            <Show when={needsInvite() || inviteCode().length > 0}>
              <input
                class="login-invite"
                placeholder={needsInvite() ? "Invite code" : "Invite code (optional)"}
                value={inviteCode()}
                onInput={(e) => setInviteCode(e.currentTarget.value)}
                autofocus={needsInvite() && !inviteCode()}
              />
            </Show>
          </Show>
          <Show when={!isReset()}>
            <input
              class="login-username"
              placeholder={isForgot() ? "Username or email" : "Username"}
              autocomplete="username"
              value={username()}
              onInput={(e) => setUsername(e.currentTarget.value)}
              autofocus={props.kind === "account" && (!needsInvite() || !!inviteCode())}
            />
          </Show>
          <Show when={!isForgot()}>
            <input
              class="login-password"
              type="password"
              placeholder={props.kind === "setup" || isRegister() || isReset() ? "New password (8+ characters)" : "Password"}
              autocomplete={props.kind === "setup" || isRegister() || isReset() ? "new-password" : "current-password"}
              value={password()}
              onInput={(e) => setPassword(e.currentTarget.value)}
            />
          </Show>
        </Show>
        <Show when={!passwordHiddenBySso()}>
          <button class="btn primary" type="submit" disabled={busy() || !ready()}>
            {busy()
              ? isRegister()
                ? "Creating account…"
                : isForgot()
                  ? "Sending…"
                  : isReset()
                    ? "Updating…"
                    : "Signing in…"
              : props.kind === "setup"
                ? "Create admin"
                : isRegister()
                  ? "Create account"
                  : isForgot()
                    ? "Send reset link"
                    : isReset()
                      ? "Set new password"
                      : props.kind === "account"
                        ? "Sign in"
                        : "Log in"}
          </button>
        </Show>
        <Show when={props.kind === "account" && mode() === "login" && emailEnabled() && !passwordHiddenBySso()}>
          <button
            type="button"
            class="ghost-tool"
            style="font-size: 11.5px; align-self: center"
            onClick={() => {
              setError("");
              setNotice("");
              setMode("forgot");
            }}
          >
            Forgot password?
          </button>
        </Show>
        <Show when={isForgot() || isReset()}>
          <button
            type="button"
            class="ghost-tool"
            style="font-size: 11.5px; align-self: center"
            onClick={() => {
              setError("");
              setNotice("");
              setMode("login");
            }}
          >
            ← Back to sign in
          </button>
        </Show>
        {notice() && <div class="muted" style="font-size: 12px; text-align: center">{notice()}</div>}
        {error() && <div class="login-error">{error()}</div>}
      </form>
    </div>
  );
}
