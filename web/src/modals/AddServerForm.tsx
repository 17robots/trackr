// "+ Add account" / "+ Add server": connects a Trackr Cloud or custom/self-hosted
// account in one step (optionally signing in inline), used by the vault switcher
// and Settings. Keeps `.vault-add-server-form` and `.vault-add-server-url` intact.

import "../styles/02-vault-switcher.css";
import "../styles/02-login-screen.css";
import { Show, createSignal } from "solid-js";
import { newServerOrigin, saveServerToken, serverCall } from "../servers";
import { IconCloud } from "../Icons";

const TRACKR_CLOUD_ORIGIN = "https://cloud.trackr.app";

export interface AddServerFormProps {
  /** Origins already listed (this page's own server included). */
  known: string[];
  onAdd: (label: string, origin: string) => void;
  onDone?: () => void;
}

export function AddServerForm(props: AddServerFormProps) {
  const [url, setUrl] = createSignal("");
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [showSignIn, setShowSignIn] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");

  async function submit(e: Event) {
    e.preventDefault();
    if (busy()) return;
    const rawUrl = url().trim() || (showSignIn() ? TRACKR_CLOUD_ORIGIN : "");
    const checked = newServerOrigin(rawUrl, props.known);
    if ("error" in checked) {
      setError(checked.error);
      return;
    }
    const user = username().trim();
    const pw = password();
    if (user || pw) {
      if (!user || !pw) {
        setError("Enter both username and password (or leave both blank to sign in later).");
        return;
      }
      setBusy(true);
      setError("");
      try {
        const res = await serverCall<{ token: string }>(checked.origin, "POST", "/api/v1/auth/login", {
          body: { username: user, password: pw },
        });
        if (res.token) saveServerToken(checked.origin, res.token);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setBusy(false);
        return;
      }
      setBusy(false);
    }
    const label =
      checked.origin === TRACKR_CLOUD_ORIGIN ? "Trackr Cloud" : checked.origin.replace(/^https?:\/\//, "");
    props.onAdd(label, checked.origin);
    setUrl("");
    setUsername("");
    setPassword("");
    setError("");
    props.onDone?.();
  }

  return (
    <>
      <form
        class="vault-inline-form vault-add-server-form"
        onSubmit={(e) => void submit(e)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && props.onDone) {
            e.preventDefault();
            e.stopPropagation();
            props.onDone();
          }
        }}
      >
        <input
          class="input compact vault-add-server-url"
          placeholder="Server URL (e.g. https://cloud.trackr.app or Tailscale URL)"
          value={url()}
          onInput={(e) => setUrl(e.currentTarget.value)}
          autofocus
        />
        <div class="row" style="gap: 6px; justify-content: space-between; align-items: center; flex-wrap: wrap">
          <div class="row" style="gap: 4px">
            <button
              type="button"
              class="vault-chip"
              title="Fill Trackr Cloud address"
              onClick={() => {
                setUrl(TRACKR_CLOUD_ORIGIN);
                setShowSignIn(true);
                setError("");
              }}
            >
              <IconCloud size={13} /> Trackr Cloud
            </button>
            <button
              type="button"
              class="vault-chip"
              onClick={() => setShowSignIn((v) => !v)}
            >
              {showSignIn() ? "▾ Hide login" : "▸ Sign in now"}
            </button>
          </div>
          <button type="submit" class="btn compact primary" disabled={busy()}>
            {busy() ? "Signing in…" : showSignIn() && username().trim() ? "Sign in" : "Add"}
          </button>
        </div>
        <Show when={showSignIn()}>
          <input
            class="input compact"
            placeholder="Username or email"
            autocomplete="username"
            value={username()}
            onInput={(e) => setUsername(e.currentTarget.value)}
          />
          <input
            class="input compact"
            type="password"
            placeholder="Password"
            autocomplete="current-password"
            value={password()}
            onInput={(e) => setPassword(e.currentTarget.value)}
          />
        </Show>
      </form>
      <Show when={error()}>
        <div class="vault-server-note login-error">{error()}</div>
      </Show>
    </>
  );
}
