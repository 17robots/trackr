// What this page may do in the open vault. A viewer (a member with the
// viewer role, or an offline copy whose account only views its home) gets a
// read-only app: canEdit() is the one switch every editor, create, delete,
// move, pin and sidebar-order control reads, and a write the server still
// refuses shows one toast instead of a raw error (and a vault setting it
// refused is put back; see persistWorkspaceSettings).

import { createSignal } from "solid-js";
import type { TrackrNode } from "../api";
import type { Automation } from "../automations/model";

export const VIEW_ONLY_MESSAGE = "This vault is view only";

export interface CurrentUserInfo {
  username: string;
  isAdmin: boolean;
}

// The open vault's access, from its sync status: "owner", "editor",
// "viewer", or "" (no accounts; full access).
const [vaultAccess, setVaultAccess] = createSignal("");
const [currentUser, setCurrentUser] = createSignal<CurrentUserInfo | null>(null);

export { currentUser, setCurrentUser, setVaultAccess, vaultAccess };

export function canEdit(): boolean {
  return vaultAccess() !== "viewer";
}

export function isVaultOwner(): boolean {
  if (currentUser()?.isAdmin) return true;
  const r = vaultAccess();
  return r === "" || r === "owner";
}

/** Whether an API answer is the server refusing a viewer's change. */
export function isViewOnlyRefusal(status: number, body: { view_only?: boolean } | null): boolean {
  return status === 403 && !!body?.view_only;
}

// --- Automation permissions & Page policies (mirrors core/perms.dyn + core/automations.dyn) ---

export type ExplicitRunPerm = "editors" | "owners" | "viewers" | "users";

export function normalizeRunPerm(raw: string | undefined): ExplicitRunPerm {
  const s = (raw ?? "").trim();
  if (s === "owners" || s === "viewers" || s === "users" || s === "editors") return s;
  return "editors";
}

export function parseExplicitRunPerm(raw: string | undefined): ExplicitRunPerm | null {
  const s = (raw ?? "").trim();
  if (s === "owners" || s === "viewers" || s === "users" || s === "editors") return s;
  return null;
}

export function automationHasCustomPerms(a: Pick<Automation, "permissions">): boolean {
  return parseExplicitRunPerm(a.permissions?.run) !== null || (a.permissions?.users?.length ?? 0) > 0;
}

export type CollectionPermLevel = "editors" | "owners" | "automations";
export type CollectionLockScope = "non_owners" | "all";
export type CollectionPermMode = "inherit" | "custom";

export interface CollectionPerms {
  mode: CollectionPermMode;
  create: CollectionPermLevel;
  edit: CollectionPermLevel;
  ownerField: string;
  lockField: string;
  lockValues: string[];
  lockScope: CollectionLockScope;
}

export interface PageRowPolicy {
  enabled: boolean;
  create: CollectionPermLevel;
  edit: CollectionPermLevel;
  ownerField: string;
  lockField: string;
  lockValues: string;
  lockScope: CollectionLockScope;
}

export interface PageAutomationPolicy {
  enabled: boolean;
  run: ExplicitRunPerm;
  users: string[];
}

export interface PagePolicy {
  row: PageRowPolicy;
  automation: PageAutomationPolicy;
}

export function defaultPagePolicy(): PagePolicy {
  return {
    row: {
      enabled: false,
      create: "editors",
      edit: "editors",
      ownerField: "",
      lockField: "",
      lockValues: "",
      lockScope: "non_owners",
    },
    automation: {
      enabled: false,
      run: "editors",
      users: [],
    },
  };
}

function normColPerm(raw: string | undefined): CollectionPermLevel {
  const s = (raw ?? "").trim();
  if (s === "owners" || s === "automations" || s === "editors") return s;
  return "editors";
}

export function parsePagePolicy(node: Pick<TrackrNode, "props"> | null | undefined): PagePolicy | null {
  const raw = node?.props?._perm_policy;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const doc = JSON.parse(raw) as {
      row?: Partial<PageRowPolicy>;
      automation?: Partial<PageAutomationPolicy>;
    };
    if (!doc || typeof doc !== "object") return null;
    const r = doc.row ?? {};
    const a = doc.automation ?? {};
    const users = Array.isArray(a.users)
      ? a.users.map((u) => String(u).trim()).filter(Boolean)
      : [];
    return {
      row: {
        enabled: Boolean(r.enabled),
        create: normColPerm(r.create),
        edit: normColPerm(r.edit),
        ownerField: typeof r.ownerField === "string" ? r.ownerField.trim() : "",
        lockField: typeof r.lockField === "string" ? r.lockField.trim() : "",
        lockValues: typeof r.lockValues === "string" ? r.lockValues.trim() : "",
        lockScope: r.lockScope === "all" ? "all" : "non_owners",
      },
      automation: {
        enabled: Boolean(a.enabled),
        run: normalizeRunPerm(a.run),
        users,
      },
    };
  } catch {
    return null;
  }
}

export function encodePagePolicy(policy: PagePolicy): string {
  const row: PageRowPolicy = {
    enabled: Boolean(policy.row.enabled),
    create: normColPerm(policy.row.create),
    edit: normColPerm(policy.row.edit),
    ownerField: policy.row.ownerField.trim(),
    lockField: policy.row.lockField.trim(),
    lockValues: policy.row.lockField.trim() ? policy.row.lockValues.trim() : "",
    lockScope: policy.row.lockScope === "all" ? "all" : "non_owners",
  };
  const users = policy.automation.run === "users"
    ? policy.automation.users.map((u) => u.trim()).filter(Boolean)
    : [];
  const automation: PageAutomationPolicy = {
    enabled: Boolean(policy.automation.enabled),
    run: normalizeRunPerm(policy.automation.run),
    users,
  };
  return JSON.stringify({ row, automation });
}

export function resolvePagePolicy(
  pageId: number | null | undefined,
  allNodes?: readonly TrackrNode[],
): { policy: PagePolicy | null; sourceNode: TrackrNode | null; isDirect: boolean } {
  if (!pageId || !allNodes || allNodes.length === 0) {
    return { policy: null, sourceNode: null, isDirect: false };
  }
  const byId = new Map<number, TrackrNode>();
  for (const n of allNodes) byId.set(n.id, n);
  let cur: number | null = pageId;
  for (let depth = 0; depth < 64 && cur; depth++) {
    const node = byId.get(cur);
    if (!node) break;
    const pol = parsePagePolicy(node);
    if (pol) {
      return { policy: pol, sourceNode: node, isDirect: node.id === pageId };
    }
    const next: number | null = node.parent_id;
    if (!next || next === cur) break;
    cur = next;
  }
  return { policy: null, sourceNode: null, isDirect: false };
}

export function rowPolicyToCollectionPerms(r: PageRowPolicy): CollectionPerms {
  return {
    mode: "custom",
    create: normColPerm(r.create),
    edit: normColPerm(r.edit),
    ownerField: r.ownerField.trim(),
    lockField: r.lockField.trim(),
    lockValues: r.lockValues
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    lockScope: r.lockScope === "all" ? "all" : "non_owners",
  };
}

export function resolveAutomationPerms(
  a: Pick<Automation, "permissions"> & { containerId?: number },
  allNodes?: readonly TrackrNode[],
): {
  run: ExplicitRunPerm;
  users: string[];
  source: "custom" | "inherited" | "default";
  sourceNode: TrackrNode | null;
} {
  const explicit = parseExplicitRunPerm(a.permissions?.run);
  if (explicit) {
    return {
      run: explicit,
      users: a.permissions?.users ?? [],
      source: "custom",
      sourceNode: null,
    };
  }
  const resolved = resolvePagePolicy(a.containerId, allNodes);
  if (resolved.policy?.automation.enabled) {
    return {
      run: resolved.policy.automation.run,
      users: resolved.policy.automation.users,
      source: "inherited",
      sourceNode: resolved.sourceNode,
    };
  }
  return { run: "editors", users: [], source: "default", sourceNode: null };
}

export function formatRunPermLabel(run: ExplicitRunPerm, users?: readonly string[]): string {
  if (run === "owners") return "Owners only";
  if (run === "viewers") return "Everyone (incl. viewers)";
  if (run === "users") {
    const list = (users ?? []).map((u) => u.trim()).filter(Boolean);
    return list.length > 0 ? `Users: ${list.join(", ")}` : "Owners only";
  }
  return "Editors & owners";
}

export function canRunAutomation(
  a: Pick<Automation, "permissions"> & { containerId?: number },
  override?: { role?: string; username?: string; isAdmin?: boolean },
  allNodes?: readonly TrackrNode[],
): boolean {
  const role = override?.role ?? vaultAccess();
  const username = (override?.username ?? currentUser()?.username ?? "").trim().toLowerCase();
  const isAdmin = override?.isAdmin ?? Boolean(currentUser()?.isAdmin);
  if (!role && !isAdmin && !username) return true;
  const eff = resolveAutomationPerms(a, allNodes);
  if (eff.run === "users") {
    const allowed = eff.users.map((u) => u.trim().toLowerCase()).filter(Boolean);
    if (allowed.length === 0) return isAdmin || role === "owner";
    return Boolean(username) && allowed.includes(username);
  }
  if (isAdmin) return true;
  if (eff.run === "owners") return role === "owner";
  if (eff.run === "viewers") return role === "owner" || role === "editor" || role === "viewer";
  return role === "owner" || role === "editor";
}

export function canManageAutomation(
  a: Pick<Automation, "permissions"> & { containerId?: number },
  allNodes?: readonly TrackrNode[],
): boolean {
  if (!canEdit()) return false;
  if (isVaultOwner()) return true;
  if (automationHasCustomPerms(a)) return false;
  const eff = resolveAutomationPerms(a, allNodes);
  return !(eff.source === "inherited" && eff.run !== "editors");
}

// --- Collection permissions & conditional row locks (mirrors core/perms.dyn) ---

export function parseCollectionPerms(cfg: Record<string, string>): CollectionPerms {
  const rawMode = (cfg.perm_mode ?? "").trim();
  const create = normColPerm(cfg.perm_create);
  const edit = normColPerm(cfg.perm_edit);
  const ownerField = (cfg.owner_field ?? "").trim();
  const lockField = (cfg.lock_field ?? "").trim();
  const lockValues = (cfg.lock_values ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const lockScope: CollectionLockScope = cfg.lock_scope === "all" ? "all" : "non_owners";
  const hasExplicit =
    create !== "editors" ||
    edit !== "editors" ||
    Boolean(ownerField) ||
    (Boolean(lockField) && lockValues.length > 0);
  const mode: CollectionPermMode =
    rawMode === "custom" || (rawMode !== "inherit" && hasExplicit) ? "custom" : "inherit";
  return {
    mode,
    create,
    edit,
    ownerField,
    lockField,
    lockValues,
    lockScope,
  };
}

export function collectionHasCustomPerms(p: CollectionPerms): boolean {
  return (
    p.mode === "custom" ||
    p.create !== "editors" ||
    p.edit !== "editors" ||
    Boolean(p.ownerField) ||
    (Boolean(p.lockField) && p.lockValues.length > 0)
  );
}

export function resolveCollectionPerms(
  cfg: Record<string, string>,
  containerId?: number,
  allNodes?: readonly TrackrNode[],
): {
  perms: CollectionPerms;
  source: "custom" | "inherited" | "default";
  sourceNode: TrackrNode | null;
} {
  const local = parseCollectionPerms(cfg);
  if (local.mode === "custom") {
    return { perms: local, source: "custom", sourceNode: null };
  }
  const resolved = resolvePagePolicy(containerId, allNodes);
  if (resolved.policy?.row.enabled) {
    return {
      perms: rowPolicyToCollectionPerms(resolved.policy.row),
      source: "inherited",
      sourceNode: resolved.sourceNode,
    };
  }
  return { perms: local, source: "default", sourceNode: null };
}

export function formatCollectionPermsSummary(p: CollectionPerms): string {
  const parts: string[] = [];
  if (p.create === "automations" && p.edit === "automations") {
    parts.push("Automations only");
  } else {
    if (p.create === "automations") parts.push("Add: Automations");
    else if (p.create === "owners") parts.push("Add: Owners");
    if (p.edit === "automations") parts.push("Edit: Automations");
    else if (p.edit === "owners") parts.push("Edit: Owners");
  }
  if (p.ownerField) parts.push(`Owner: ${p.ownerField}`);
  if (p.lockField && p.lockValues.length > 0) parts.push(`Lock: ${p.lockField}`);
  return parts.length > 0 ? parts.join(" · ") : "Editors & owners";
}

export function collectionCreateBlockReason(
  p: CollectionPerms,
  override?: { role?: string; isAdmin?: boolean },
): string | null {
  const role = override?.role ?? vaultAccess();
  const isAdmin = override?.isAdmin ?? Boolean(currentUser()?.isAdmin);
  if (role === "viewer" && !isAdmin) return VIEW_ONLY_MESSAGE;
  if (p.create === "automations") return "This collection only allows adding items via automations";
  if (p.create === "owners" && !isAdmin && role !== "" && role !== "owner") {
    return "Only vault owners (or automations) can add items to this collection";
  }
  return null;
}

export function collectionCanCreate(p: CollectionPerms): boolean {
  return collectionCreateBlockReason(p) === null;
}

function readPropCaseInsensitive(props: Record<string, unknown> | undefined, field: string): string {
  if (!props || !field) return "";
  const targetKey = field.toLowerCase();
  for (const [k, v] of Object.entries(props)) {
    if (k.toLowerCase() === targetKey) {
      return String(v ?? "").trim();
    }
  }
  return "";
}

export function collectionEditBlockReason(
  p: CollectionPerms,
  node?: Pick<TrackrNode, "props">,
  override?: { role?: string; username?: string; isAdmin?: boolean },
): string | null {
  const role = override?.role ?? vaultAccess();
  const username = (override?.username ?? currentUser()?.username ?? "").trim();
  const isAdmin = override?.isAdmin ?? Boolean(currentUser()?.isAdmin);
  const isOwner = isAdmin || role === "" || role === "owner";
  if (role === "viewer" && !isAdmin) return VIEW_ONLY_MESSAGE;
  if (p.edit === "automations") return "This collection can only be edited via automations";
  if (p.edit === "owners" && !isOwner) {
    return "Only vault owners (or automations) can edit items in this collection";
  }
  if (node && p.ownerField && !isOwner) {
    const rowOwner = readPropCaseInsensitive(node.props, p.ownerField);
    if (rowOwner && (!username || rowOwner.toLowerCase() !== username.toLowerCase())) {
      return `Only ${rowOwner} (or vault owners) can edit this item`;
    }
  }
  if (node && p.lockField && p.lockValues.length > 0) {
    const val = readPropCaseInsensitive(node.props, p.lockField);
    if (val && p.lockValues.some((lv) => lv.toLowerCase() === val.toLowerCase())) {
      if (p.lockScope === "all") {
        return `Locked because ${p.lockField} is ${val} (automations only)`;
      }
      if (!isOwner) {
        return `Locked because ${p.lockField} is ${val}`;
      }
    }
  }
  return null;
}

export function collectionCanEditNode(
  p: CollectionPerms,
  node?: Pick<TrackrNode, "props">,
  override?: { role?: string; username?: string; isAdmin?: boolean },
): boolean {
  return collectionEditBlockReason(p, node, override) === null;
}
