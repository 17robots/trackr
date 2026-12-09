// Shown instead of the app when the server listens beyond its own computer
// (trackr serve --host) and this browser has not logged in yet.

import { createSignal } from "solid-js";
import { pageVaultPrefix } from "./workspacePrefs";

export function LoginScreen() {
  const [token, setToken] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  async function submit(e: Event) {
    e.preventDefault();
    if (!token().trim() || busy()) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${pageVaultPrefix()}/api/v1/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token().trim() }),
      });
      if (res.ok) {
        window.location.reload();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setError(body.error || `Login failed (HTTP ${res.status})`);
    } catch {
      setError("Can't reach the Trackr server.");
    }
    setBusy(false);
  }

  return (
    <div class="login-screen">
      <form class="login-card" onSubmit={submit}>
        <h1>Trackr</h1>
        <p class="muted">
          This server is open to other computers, so it needs an access token. Make one on the server's computer with{" "}
          <code>trackr token new</code>.
        </p>
        <input
          class="login-token"
          type="password"
          placeholder="trk_…"
          value={token()}
          onInput={(e) => setToken(e.currentTarget.value)}
          autofocus
        />
        <button class="btn primary" type="submit" disabled={busy() || !token().trim()}>
          {busy() ? "Logging in…" : "Log in"}
        </button>
        {error() && <div class="login-error">{error()}</div>}
      </form>
    </div>
  );
}
