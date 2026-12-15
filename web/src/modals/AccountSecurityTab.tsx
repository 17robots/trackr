import { For, Show } from "solid-js";
import { oauthStartUrl, type PublicAuthProvider, type ServerUser } from "../servers";

export interface LinkedIdentityRow {
  id: number;
  provider: string;
  email: string;
  display_name: string;
  created_at: string;
}

export interface ServerApiKeyRow {
  name: string;
  created_at: string;
}

export interface ServerSessionRow {
  id: string;
  created_at: string;
  current: boolean;
}

export interface AccountSecurityTabProps {
  origin: string;
  me: ServerUser | null;
  accountEmailDraft: string;
  onChangeAccountEmail: (val: string) => void;
  onSaveAccountEmail: (ev: SubmitEvent) => void;
  curPassword: string;
  nextPassword: string;
  onChangeCurPassword: (val: string) => void;
  onChangeNextPassword: (val: string) => void;
  onChangeOwnPassword: (ev: SubmitEvent) => void;
  linkedIdentities: LinkedIdentityRow[];
  publicProviders: PublicAuthProvider[];
  onUnlinkIdentity: (provider: string) => void;
  createdKey: { name: string; key: string } | null;
  apiKeys: ServerApiKeyRow[];
  newKeyName: string;
  onChangeNewKeyName: (val: string) => void;
  onCreateKey: (ev: SubmitEvent) => void;
  onRevokeKey: (name: string) => void;
  onCopyText: (text: string, label: string) => void;
  sessions: ServerSessionRow[];
  onRevokeOtherSessions: () => void;
  onRevokeSession: (s: ServerSessionRow) => void;
}

export function AccountSecurityTab(props: AccountSecurityTabProps) {
  return (
    <>
      <Show when={props.me}>
        {(u) => (
          <div class="accounts-signup-box">
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
              <strong>{u().username}</strong>
              <span class="muted" style="font-size: 11.5px">
                {[
                  u().is_admin ? "Admin" : "Member",
                  u().can_create_vaults ? "Can create vaults" : "",
                  u().mcp_allowed ? "MCP enabled" : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
          </div>
        )}
      </Show>

      <div class="accounts-section-title">Recovery &amp; billing email</div>
      <form class="accounts-form" onSubmit={(e) => props.onSaveAccountEmail(e)}>
        <input
          class="input compact"
          type="email"
          placeholder="you@example.com (for password reset & receipts)"
          autocomplete="email"
          value={props.accountEmailDraft}
          onInput={(e) => props.onChangeAccountEmail(e.currentTarget.value)}
        />
        <button type="submit" class="btn compact primary">
          Save email
        </button>
      </form>

      <div class="accounts-section-title" style="margin-top: 14px">Change password</div>
      <form class="accounts-form accounts-change-password" onSubmit={(e) => props.onChangeOwnPassword(e)}>
        <input
          class="input compact accounts-cur-password"
          type="password"
          placeholder="Current password"
          autocomplete="current-password"
          value={props.curPassword}
          onInput={(e) => props.onChangeCurPassword(e.currentTarget.value)}
        />
        <input
          class="input compact accounts-next-password"
          type="password"
          placeholder="New password (8+ chars)"
          autocomplete="new-password"
          value={props.nextPassword}
          onInput={(e) => props.onChangeNextPassword(e.currentTarget.value)}
        />
        <button type="submit" class="btn compact primary" disabled={!props.curPassword || props.nextPassword.length < 8}>
          Update password
        </button>
      </form>
      <div class="muted" style="font-size: 11.5px; margin-bottom: 14px">
        Changing your password signs out all active sessions on this server.
      </div>

      <Show when={props.linkedIdentities.length > 0 || props.publicProviders.some((p) => p.allow_linking)}>
        <div class="accounts-section-title">Linked Sign-In Methods</div>
        <Show when={props.linkedIdentities.length > 0}>
          <table class="data-table accounts-table" style="margin-bottom: 8px">
            <thead>
              <tr>
                <th>Provider</th>
                <th>Account</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <For each={props.linkedIdentities}>
                {(ident) => (
                  <tr data-linked-provider={ident.provider}>
                    <td class="accounts-name">{ident.provider}</td>
                    <td class="muted" style="font-size: 12px">
                      {ident.email || ident.display_name || "Linked"}
                    </td>
                    <td class="accounts-actions">
                      <button
                        type="button"
                        class="vault-link accounts-remove"
                        onClick={() => props.onUnlinkIdentity(ident.provider)}
                      >
                        Unlink
                      </button>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>
        <div class="row" style="gap: 6px; margin-bottom: 14px; flex-wrap: wrap">
          <For each={props.publicProviders.filter((p) => p.allow_linking && !props.linkedIdentities.some((i) => i.provider === p.id))}>
            {(prov) => (
              <a
                class="btn compact"
                style="text-decoration: none"
                href={oauthStartUrl(props.origin, prov.id, {
                  mode: "link",
                  returnTo: typeof window !== "undefined" ? window.location.pathname : "/",
                })}
              >
                Link {prov.label}
              </a>
            )}
          </For>
        </div>
      </Show>

      <div class="accounts-section-title">MCP &amp; API keys</div>
      <Show
        when={props.me?.mcp_allowed}
        fallback={
          <div class="muted" style="font-size: 12px">
            API keys for MCP and scripts are disabled on your account. Ask an admin to enable <strong>MCP</strong> under Users.
          </div>
        }
      >
        <Show when={props.createdKey}>
          {(k) => {
            const mcpJson = () =>
              JSON.stringify(
                {
                  mcpServers: {
                    trackr: {
                      command: "trackr",
                      args: ["mcp", "--url", props.origin, "--token", k().key],
                    },
                  },
                },
                null,
                2,
              );
            return (
              <div class="accounts-created-key">
                <div style="font-size: 11.5px; margin-bottom: 4px">
                  New key <strong>{k().name}</strong> — copy it now, it won't be shown again:
                </div>
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap">
                  <code class="accounts-key-value">{k().key}</code>
                  <button type="button" class="btn compact primary" onClick={() => props.onCopyText(k().key, "API key")}>
                    Copy key
                  </button>
                  <button
                    type="button"
                    class="btn compact"
                    title="Copy ready-to-paste MCP client JSON config for Claude, Cursor, or T3 Code"
                    onClick={() => props.onCopyText(mcpJson(), "MCP JSON config")}
                  >
                    Copy MCP JSON
                  </button>
                </div>
              </div>
            );
          }}
        </Show>

        <Show
          when={props.apiKeys.length > 0}
          fallback={<div class="muted" style="font-size: 12px; padding: 4px 0">No API keys created yet.</div>}
        >
          <table class="data-table accounts-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Created</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <For each={props.apiKeys}>
                {(k) => (
                  <tr data-key={k.name}>
                    <td class="accounts-name">{k.name}</td>
                    <td class="muted" style="font-size: 11.5px">{k.created_at.slice(0, 10)}</td>
                    <td class="accounts-actions">
                      <button type="button" class="vault-link accounts-revoke-key" onClick={() => props.onRevokeKey(k.name)}>
                        Revoke
                      </button>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>

        <form class="accounts-form accounts-add-key" onSubmit={(e) => props.onCreateKey(e)}>
          <input
            class="input compact accounts-key-name"
            placeholder="Key name (e.g. laptop-mcp)"
            value={props.newKeyName}
            onInput={(e) => props.onChangeNewKeyName(e.currentTarget.value)}
          />
          <button type="submit" class="btn compact primary accounts-create-key-btn" disabled={!props.newKeyName.trim()}>
            Create key
          </button>
        </form>
      </Show>

      <div class="accounts-section-title" style="margin-top: 14px; display: flex; align-items: center; justify-content: space-between">
        <span>Active sessions ({props.sessions.length})</span>
        <Show when={props.sessions.length > 1}>
          <button type="button" class="vault-link accounts-revoke-other-sessions" onClick={() => props.onRevokeOtherSessions()}>
            Sign out other sessions
          </button>
        </Show>
      </div>
      <Show
        when={props.sessions.length > 0}
        fallback={<div class="muted" style="font-size: 12px">No active sessions found.</div>}
      >
        <table class="data-table accounts-table">
          <thead>
            <tr>
              <th>Session</th>
              <th>Started</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <For each={props.sessions}>
              {(s) => (
                <tr data-session={s.id}>
                  <td>
                    <code class="accounts-invite-code">{s.id}</code>
                    <Show when={s.current}>
                      <span class="muted" style="font-size: 11px; margin-left: 6px">This session</span>
                    </Show>
                  </td>
                  <td class="muted" style="font-size: 11.5px">{s.created_at.slice(0, 16).replace("T", " ")}</td>
                  <td class="accounts-actions">
                    <button type="button" class="vault-link accounts-revoke-session" onClick={() => props.onRevokeSession(s)}>
                      {s.current ? "Log out" : "Revoke"}
                    </button>
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Show>
    </>
  );
}
