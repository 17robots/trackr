// Shared inline authentication forms for remote servers: first-time admin
// setup, account sign-in, invite/open registration, and single-vault access
// token entry. Used by both VaultSwitcherPopover and AppSettingsModal.

import { For, Show, createSignal } from "solid-js";
import { oauthStartUrl, serverCall, type PublicAuthProvider, type ServerMeta } from "../servers";

export type InlineAuthMode = "none" | "setup" | "sign-in" | "register" | "token";

export interface ServerAuthFormsProps {
  origin: string;
  /** Class prefix ("vault" in the switcher, "settings" in Settings -> Servers). */
  prefix: "vault" | "settings";
  mode: InlineAuthMode;
  registrationMode: "open" | "invite" | "closed";
  authProviders?: PublicAuthProvider[];
  onAuthenticated: (token: string) => Promise<void> | void;
  onError: (msg: string) => void;
}

function setInput(setter: (v: string) => void) {
  return (e: InputEvent & { currentTarget: HTMLInputElement }) => setter(e.currentTarget.value);
}

export function ServerAuthForms(props: ServerAuthFormsProps) {
  const [setupCode, setSetupCode] = createSignal("");
  const [accessToken, setAccessToken] = createSignal("");
  const [inviteCode, setInviteCode] = createSignal("");
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const p = () => props.prefix;

  async function runAuth(fn: () => Promise<string>) {
    setBusy(true);
    props.onError("");
    try {
      const token = await fn();
      setSetupCode("");
      setAccessToken("");
      setInviteCode("");
      setPassword("");
      await props.onAuthenticated(token);
    } catch (err) {
      props.onError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  function submitSetup(e: Event) {
    e.preventDefault();
    if (busy() || !setupCode().trim() || !username().trim() || !password()) return;
    void runAuth(async () => {
      const res = await serverCall<{ token?: string }>(props.origin, "POST", "/api/v1/setup", {
        body: { code: setupCode().trim(), username: username().trim(), password: password() },
      });
      return res.token ?? "";
    });
  }

  function submitSignIn(e: Event) {
    e.preventDefault();
    if (busy() || !username().trim() || !password()) return;
    void runAuth(async () => {
      const res = await serverCall<{ token: string }>(props.origin, "POST", "/api/v1/auth/login", {
        body: { username: username().trim(), password: password() },
      });
      return res.token;
    });
  }

  function submitRegister(e: Event) {
    e.preventDefault();
    const needsCode = props.registrationMode === "invite";
    if (busy() || !username().trim() || !password() || (needsCode && !inviteCode().trim())) return;
    void runAuth(async () => {
      const body: Record<string, string> = { username: username().trim(), password: password() };
      if (inviteCode().trim()) body.invite = inviteCode().trim();
      const res = await serverCall<{ token: string }>(props.origin, "POST", "/api/v1/auth/register", { body });
      return res.token;
    });
  }

  function submitToken(e: Event) {
    e.preventDefault();
    const tok = accessToken().trim();
    if (busy() || !tok) return;
    void runAuth(async () => {
      await serverCall<ServerMeta>(props.origin, "GET", "/api/v1/meta", { token: tok });
      return tok;
    });
  }

  return (
    <>
      <Show when={props.mode === "setup"}>
        <form class={`vault-inline-form ${p()}-setup-form`} onSubmit={submitSetup}>
          <input class={`input compact ${p()}-setup-code`} placeholder="Setup code" value={setupCode()} onInput={setInput(setSetupCode)} autofocus />
          <input class={`input compact ${p()}-setup-user`} placeholder="Admin username" autocomplete="username" value={username()} onInput={setInput(setUsername)} />
          <input class={`input compact ${p()}-setup-password`} type="password" placeholder="Password (8+ chars)" autocomplete="new-password" value={password()} onInput={setInput(setPassword)} />
          <button type="submit" class="btn compact primary" disabled={busy() || !setupCode().trim() || !username().trim() || !password()}>
            {busy() ? "Setting up…" : "Create admin"}
          </button>
        </form>
      </Show>

      <Show when={(props.mode === "sign-in" || props.mode === "register") && (props.authProviders?.length ?? 0) > 0}>
        <div class="vault-inline-form" style="gap: 4px">
          <For each={props.authProviders ?? []}>
            {(prov) => (
              <a
                class="btn compact"
                style="justify-content: center; text-decoration: none"
                href={oauthStartUrl(props.origin, prov.id, {
                  mode: props.mode === "register" ? "register" : "login",
                  invite: inviteCode().trim() || undefined,
                  returnTo: typeof window !== "undefined" ? window.location.origin : "/",
                })}
              >
                Continue with {prov.label}
              </a>
            )}
          </For>
        </div>
      </Show>

      <Show when={props.mode === "sign-in"}>
        <form class={`vault-inline-form ${p()}-sign-in-form`} onSubmit={submitSignIn}>
          <input class={`input compact ${p()}-sign-in-user`} placeholder="Username" autocomplete="username" value={username()} onInput={setInput(setUsername)} autofocus />
          <input class={`input compact ${p()}-sign-in-password`} type="password" placeholder="Password" autocomplete="current-password" value={password()} onInput={setInput(setPassword)} />
          <button type="submit" class="btn compact primary" disabled={busy() || !username().trim() || !password()}>
            {busy() ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </Show>

      <Show when={props.mode === "register"}>
        <form class={`vault-inline-form ${p()}-register-form`} onSubmit={submitRegister}>
          <Show when={props.registrationMode === "invite"}>
            <input class={`input compact ${p()}-register-invite`} placeholder="Invite code" value={inviteCode()} onInput={setInput(setInviteCode)} autofocus />
          </Show>
          <input
            class={`input compact ${p()}-register-user`}
            placeholder="Username"
            autocomplete="username"
            value={username()}
            onInput={setInput(setUsername)}
            autofocus={props.registrationMode === "open"}
          />
          <input class={`input compact ${p()}-register-password`} type="password" placeholder="Password (8+ chars)" autocomplete="new-password" value={password()} onInput={setInput(setPassword)} />
          <button
            type="submit"
            class="btn compact primary"
            disabled={busy() || !username().trim() || !password() || (props.registrationMode === "invite" && !inviteCode().trim())}
          >
            {busy() ? "Creating…" : "Create account"}
          </button>
        </form>
      </Show>

      <Show when={props.mode === "token"}>
        <form class={`vault-inline-form ${p()}-token-form`} onSubmit={submitToken}>
          <input class={`input compact ${p()}-token-input`} type="password" placeholder="Access token (trk_…)" value={accessToken()} onInput={setInput(setAccessToken)} autofocus />
          <button type="submit" class="btn compact primary" disabled={busy() || !accessToken().trim()}>
            {busy() ? "Checking…" : "Connect"}
          </button>
        </form>
      </Show>
    </>
  );
}
