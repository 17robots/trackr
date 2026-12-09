// Shown instead of the app when the server wants a login first:
// - "token": a single vault served beyond its own computer (trackr serve --host)
//   takes an access token from trackr token new;
// - "account": a server with accounts (trackr serve --vaults) takes a username
//   and password;
// - "setup": such a server with no accounts yet takes the setup code it printed
//   and the admin's username and password.

import { createSignal, Show } from "solid-js";
import { pageVaultPrefix } from "./workspacePrefs";

export type LoginKind = "token" | "account" | "setup";

export function LoginScreen(props: { kind: LoginKind }) {
  const [token, setToken] = createSignal("");
  const [code, setCode] = createSignal("");
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const ready = () => {
    if (props.kind === "token") return token().trim().length > 0;
    if (props.kind === "setup" && !code().trim()) return false;
    return username().trim().length > 0 && password().length > 0;
  };

  function request(): { url: string; body: unknown } {
    // Accounts belong to the whole server, so they sign in at its root.
    if (props.kind === "account") {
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
    const { url, body } = request();
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        window.location.reload();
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
        <Show when={props.kind !== "token"}>
          <Show when={props.kind === "account"}>
            <p class="muted">Sign in to this server.</p>
          </Show>
          <input
            class="login-username"
            placeholder="Username"
            autocomplete="username"
            value={username()}
            onInput={(e) => setUsername(e.currentTarget.value)}
            autofocus={props.kind === "account"}
          />
          <input
            class="login-password"
            type="password"
            placeholder={props.kind === "setup" ? "Password (8+ characters)" : "Password"}
            autocomplete={props.kind === "setup" ? "new-password" : "current-password"}
            value={password()}
            onInput={(e) => setPassword(e.currentTarget.value)}
          />
        </Show>
        <button class="btn primary" type="submit" disabled={busy() || !ready()}>
          {busy() ? "Signing in…" : props.kind === "setup" ? "Create admin" : props.kind === "account" ? "Sign in" : "Log in"}
        </button>
        {error() && <div class="login-error">{error()}</div>}
      </form>
    </div>
  );
}
