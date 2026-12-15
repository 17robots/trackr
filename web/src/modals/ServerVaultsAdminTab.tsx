import { For, Show } from "solid-js";
import type { ServerVault } from "../servers";

export interface VaultMemberRow {
  user_id: number;
  username: string;
  role: string;
}

export interface ServerVaultsAdminTabProps {
  origin: string;
  activeVaultName: string;
  vaultSearch: string;
  onChangeVaultSearch: (val: string) => void;
  newVaultTitle: string;
  onChangeNewVaultTitle: (val: string) => void;
  onCreateVault: (ev: SubmitEvent) => void;
  filteredVaults: ServerVault[];
  users: { id: number; username: string }[];
  roles: readonly string[];
  expandedVaultName: string | null;
  onToggleExpandVault: (name: string) => void;
  renamingVaultName: string | null;
  renameVaultTitle: string;
  onStartRenameVault: (name: string, title: string) => void;
  onChangeRenameVaultTitle: (val: string) => void;
  onSubmitRenameVault: (name: string) => void;
  onCancelRenameVault: () => void;
  confirmArchiveVault: string | null;
  onSetConfirmArchiveVault: (name: string | null) => void;
  onArchiveVault: (name: string) => void;
  vaultMembersMap: Record<string, VaultMemberRow[]>;
  vaultMemberDraft: Record<string, { username: string; role: string }>;
  onChangeVaultMemberDraft: (vaultName: string, patch: Partial<{ username: string; role: string }>) => void;
  onPutVaultMember: (vaultName: string, username: string, role: string) => Promise<boolean>;
  onRemoveVaultMember: (vaultName: string, userId: number) => void;
  onOpenVault?: (url: string) => void;
  onCloseModal: () => void;
}

export function ServerVaultsAdminTab(props: ServerVaultsAdminTabProps) {
  return (
    <>
      <div class="admin-toolbar-row">
        <input
          class="input compact"
          placeholder="Filter vaults…"
          value={props.vaultSearch}
          onInput={(e) => props.onChangeVaultSearch(e.currentTarget.value)}
        />
        <form class="admin-inline-create" onSubmit={(e) => props.onCreateVault(e)}>
          <input
            class="input compact admin-new-vault-input"
            placeholder="New vault name…"
            value={props.newVaultTitle}
            onInput={(e) => props.onChangeNewVaultTitle(e.currentTarget.value)}
          />
          <button type="submit" class="btn compact primary" disabled={!props.newVaultTitle.trim()}>
            + New vault
          </button>
        </form>
      </div>
      <div class="admin-vault-list">
        <Show
          when={props.filteredVaults.length > 0}
          fallback={<div class="muted" style="font-size: 12.5px; padding: 12px 4px">No vaults found.</div>}
        >
          <For each={props.filteredVaults}>
            {(v) => {
              const isExpanded = () => props.expandedVaultName === v.name;
              const isRenaming = () => props.renamingVaultName === v.name;
              const isConfirmingArchive = () => props.confirmArchiveVault === v.name;
              const vMembers = () => props.vaultMembersMap[v.name] ?? [];
              const draft = () => props.vaultMemberDraft[v.name] ?? { username: "", role: "editor" };
              return (
                <div class="admin-vault-card" data-admin-vault={v.name}>
                  <div class="admin-vault-card-head">
                    <div class="admin-vault-meta">
                      <Show
                        when={!isRenaming()}
                        fallback={
                          <form
                            class="row"
                            style="gap: 6px; align-items: center"
                            onSubmit={(e) => {
                              e.preventDefault();
                              props.onSubmitRenameVault(v.name);
                            }}
                          >
                            <input
                              class="input compact"
                              value={props.renameVaultTitle}
                              onInput={(e) => props.onChangeRenameVaultTitle(e.currentTarget.value)}
                              autofocus
                            />
                            <button type="submit" class="btn compact primary">Save</button>
                            <button type="button" class="btn compact" onClick={() => props.onCancelRenameVault()}>Cancel</button>
                          </form>
                        }
                      >
                        <div class="admin-vault-title-row">
                          <strong>{v.title}</strong>
                          <code class="accounts-invite-code">/v/{v.name}</code>
                          <Show when={v.name === props.activeVaultName}>
                            <span class="subtle-tag">Active</span>
                          </Show>
                          <Show when={v.role}>
                            <span class="subtle-tag">{v.role}</span>
                          </Show>
                        </div>
                      </Show>
                    </div>
                    <div class="admin-vault-actions">
                      <Show when={props.onOpenVault && v.name !== props.activeVaultName}>
                        <button
                          type="button"
                          class="btn compact"
                          onClick={() => {
                            props.onCloseModal();
                            props.onOpenVault?.(`${props.origin}/v/${encodeURIComponent(v.name)}`);
                          }}
                        >
                          Open
                        </button>
                      </Show>
                      <button
                        type="button"
                        class={isExpanded() ? "btn compact primary" : "btn compact"}
                        onClick={() => props.onToggleExpandVault(v.name)}
                      >
                        Members{props.vaultMembersMap[v.name] ? ` (${vMembers().length})` : ""}
                      </button>
                      <button
                        type="button"
                        class="btn compact"
                        onClick={() => props.onStartRenameVault(v.name, v.title)}
                      >
                        Rename
                      </button>
                      <Show
                        when={isConfirmingArchive()}
                        fallback={
                          <button
                            type="button"
                            class="btn compact danger-hover"
                            onClick={() => props.onSetConfirmArchiveVault(v.name)}
                          >
                            Archive
                          </button>
                        }
                      >
                        <button
                          type="button"
                          class="btn compact danger"
                          onClick={() => props.onArchiveVault(v.name)}
                        >
                          Confirm archive
                        </button>
                        <button
                          type="button"
                          class="btn compact"
                          onClick={() => props.onSetConfirmArchiveVault(null)}
                        >
                          Cancel
                        </button>
                      </Show>
                    </div>
                  </div>
                  <Show when={isExpanded()}>
                    <div class="admin-vault-members-box">
                      <Show
                        when={vMembers().length > 0}
                        fallback={<div class="muted" style="font-size: 12px; padding: 4px 0">No explicit members yet (admins always have access).</div>}
                      >
                        <div class="admin-vault-member-rows">
                          <For each={vMembers()}>
                            {(m) => (
                              <div class="admin-vault-member-row">
                                <span class="accounts-name">{m.username}</span>
                                <div class="row" style="gap: 6px; align-items: center">
                                  <select
                                    class="input compact"
                                    value={m.role}
                                    onChange={(e) => void props.onPutVaultMember(v.name, m.username, e.currentTarget.value)}
                                  >
                                    <For each={props.roles}>{(r) => <option value={r}>{r}</option>}</For>
                                  </select>
                                  <button
                                    type="button"
                                    class="vault-link"
                                    onClick={() => props.onRemoveVaultMember(v.name, m.user_id)}
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                            )}
                          </For>
                        </div>
                      </Show>
                      <form
                        class="accounts-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const uname = draft().username.trim();
                          if (!uname) return;
                          void props.onPutVaultMember(v.name, uname, draft().role).then((ok) => {
                            if (ok) props.onChangeVaultMemberDraft(v.name, { username: "" });
                          });
                        }}
                      >
                        <input
                          class="input compact"
                          list={`admin-users-dl-${v.name}`}
                          placeholder="Add username…"
                          value={draft().username}
                          onInput={(e) => props.onChangeVaultMemberDraft(v.name, { username: e.currentTarget.value })}
                        />
                        <datalist id={`admin-users-dl-${v.name}`}>
                          <For each={props.users}>{(u) => <option value={u.username} />}</For>
                        </datalist>
                        <select
                          class="input compact"
                          value={draft().role}
                          onChange={(e) => props.onChangeVaultMemberDraft(v.name, { role: e.currentTarget.value })}
                        >
                          <For each={props.roles}>{(r) => <option value={r}>{r}</option>}</For>
                        </select>
                        <button type="submit" class="btn compact primary" disabled={!draft().username.trim()}>
                          Grant access
                        </button>
                      </form>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
        </Show>
      </div>
    </>
  );
}
