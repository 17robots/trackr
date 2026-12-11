// What this page may do in the open vault. A viewer (a member with the
// viewer role, or an offline copy whose account only views its home) gets a
// read-only app: canEdit() is the one switch every editor, create, delete,
// move, pin and sidebar-order control reads, and a write the server still
// refuses shows one toast instead of a raw error (and a vault setting it
// refused is put back; see persistWorkspaceSettings).

import { createSignal } from "solid-js";

export const VIEW_ONLY_MESSAGE = "This vault is view only";

// The open vault's access, from its sync status: "owner", "editor",
// "viewer", or "" (no accounts; full access).
const [vaultAccess, setVaultAccess] = createSignal("");

export { setVaultAccess, vaultAccess };

export function canEdit(): boolean {
  return vaultAccess() !== "viewer";
}

/** Whether an API answer is the server refusing a viewer's change. */
export function isViewOnlyRefusal(status: number, body: { view_only?: boolean } | null): boolean {
  return status === 403 && !!body?.view_only;
}
