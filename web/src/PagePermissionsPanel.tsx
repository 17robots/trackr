import "./styles/08-settings.css";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { parseCsvStrings, parseFlatDcf, type PageBlock, type TrackrNode } from "./api";
import type { Automation } from "./automations/model";
import {
  defaultPagePolicy,
  encodePagePolicy,
  formatCollectionPermsSummary,
  formatRunPermLabel,
  isVaultOwner,
  parsePagePolicy,
  resolveAutomationPerms,
  resolveCollectionPerms,
  resolvePagePolicy,
  type CollectionLockScope,
  type CollectionPermLevel,
  type ExplicitRunPerm,
  type PagePolicy,
} from "./app/access";

export interface PagePermissionsPanelProps {
  page: TrackrNode;
  allNodes: TrackrNode[];
  canvasBlocks: PageBlock[];
  automations: Automation[];
  onSavePolicy: (encodedJson: string) => Promise<void>;
  onEditBlock?: (block: PageBlock) => void;
  onEditAutomation?: (automation: Automation) => void;
  onNotify?: (msg: string) => void;
}

export function PagePermissionsPanel(props: PagePermissionsPanelProps) {
  const canConfigure = () => isVaultOwner();
  const directPolicy = createMemo(() => parsePagePolicy(props.page));
  const parentResolved = createMemo(() =>
    resolvePagePolicy(props.page.parent_id, props.allNodes),
  );
  const effectiveResolved = createMemo(() =>
    resolvePagePolicy(props.page.id, props.allNodes),
  );

  // Local editable copy; syncs when navigating to another page or after saving.
  const [customMode, setCustomMode] = createSignal(Boolean(directPolicy()));
  const [rowEnabled, setRowEnabled] = createSignal(false);
  const [rowCreate, setRowCreate] = createSignal<CollectionPermLevel>("editors");
  const [rowEdit, setRowEdit] = createSignal<CollectionPermLevel>("editors");
  const [rowOwnerField, setRowOwnerField] = createSignal("");
  const [rowLockField, setRowLockField] = createSignal("");
  const [rowLockValues, setRowLockValues] = createSignal("");
  const [rowLockScope, setRowLockScope] = createSignal<CollectionLockScope>("non_owners");

  const [autoEnabled, setAutoEnabled] = createSignal(false);
  const [autoRun, setAutoRun] = createSignal<ExplicitRunPerm>("editors");
  const [autoUsersText, setAutoUsersText] = createSignal("");
  const [saving, setSaving] = createSignal(false);

  function loadFromPolicy(pol: PagePolicy | null, isCustom: boolean) {
    const p = pol ?? defaultPagePolicy();
    setCustomMode(isCustom);
    setRowEnabled(p.row.enabled);
    setRowCreate(p.row.create);
    setRowEdit(p.row.edit);
    setRowOwnerField(p.row.ownerField);
    setRowLockField(p.row.lockField);
    setRowLockValues(p.row.lockValues);
    setRowLockScope(p.row.lockScope);
    setAutoEnabled(p.automation.enabled);
    setAutoRun(p.automation.run);
    setAutoUsersText(p.automation.users.join(", "));
  }

  // Re-sync draft whenever the viewed page or its saved _perm_policy changes.
  createEffect(
    () => ({
      pageId: props.page.id,
      direct: directPolicy(),
      inherited: parentResolved().policy,
    }),
    ({ direct, inherited }) => {
      if (direct) {
        loadFromPolicy(direct, true);
      } else {
        loadFromPolicy(inherited, false);
      }
    },
  );

  const draftEncoded = createMemo(() => {
    if (!customMode()) return "";
    return encodePagePolicy({
      row: {
        enabled: rowEnabled(),
        create: rowCreate(),
        edit: rowEdit(),
        ownerField: rowOwnerField(),
        lockField: rowLockField(),
        lockValues: rowLockValues(),
        lockScope: rowLockScope(),
      },
      automation: {
        enabled: autoEnabled(),
        run: autoRun(),
        users: parseCsvStrings(autoUsersText()),
      },
    });
  });

  const savedEncoded = createMemo(() => {
    const direct = directPolicy();
    return direct ? encodePagePolicy(direct) : "";
  });

  const isDirty = createMemo(() => draftEncoded() !== savedEncoded());

  function beginCustomize() {
    if (!canConfigure()) return;
    if (!customMode()) {
      setCustomMode(true);
    }
  }

  async function savePolicy() {
    if (!canConfigure() || saving()) return;
    setSaving(true);
    try {
      const next = draftEncoded();
      await props.onSavePolicy(next);
      props.onNotify?.(
        next
          ? `Saved permission policy for “${props.page.title}”`
          : `Reset “${props.page.title}” to inherit permissions`,
      );
    } finally {
      setSaving(false);
    }
  }

  async function resetToInherit() {
    if (!canConfigure() || saving()) return;
    setSaving(true);
    try {
      loadFromPolicy(parentResolved().policy, false);
      await props.onSavePolicy("");
      props.onNotify?.(`Reset “${props.page.title}” to inherit from parent`);
    } finally {
      setSaving(false);
    }
  }

  function discardDraft() {
    const direct = directPolicy();
    if (direct) loadFromPolicy(direct, true);
    else loadFromPolicy(parentResolved().policy, false);
  }

  const localCollections = createMemo(() =>
    props.canvasBlocks
      .filter((b) => b.kind === "collection")
      .map((blk) => {
        const cfg = parseFlatDcf(blk.config_dcf);
        const resolved = resolveCollectionPerms(cfg, blk.container_id, props.allNodes);
        return {
          block: blk,
          title: cfg.title || "Collection",
          resolved,
        };
      }),
  );

  const localAutomations = createMemo(() =>
    props.automations
      .filter((a) => a.containerId === props.page.id)
      .map((a) => ({
        automation: a,
        resolved: resolveAutomationPerms(a, props.allNodes),
      })),
  );

  const parentSummary = () => {
    const pr = parentResolved();
    if (!pr.policy || !pr.sourceNode) return null;
    const parts: string[] = [];
    if (pr.policy.row.enabled) {
      parts.push(`Row security (${formatCollectionPermsSummary({
        mode: "custom",
        create: pr.policy.row.create,
        edit: pr.policy.row.edit,
        ownerField: pr.policy.row.ownerField,
        lockField: pr.policy.row.lockField,
        lockValues: pr.policy.row.lockValues.split(",").map((s) => s.trim()).filter(Boolean),
        lockScope: pr.policy.row.lockScope,
      })})`);
    }
    if (pr.policy.automation.enabled) {
      parts.push(`Automations (${formatRunPermLabel(pr.policy.automation.run, pr.policy.automation.users)})`);
    }
    return {
      sourceTitle: pr.sourceNode.title,
      detail: parts.length > 0 ? parts.join(" · ") : "Defaults (open to editors)",
    };
  };

  return (
    <div class="csettings-stack">
      {/* Inheritance / Scope Banner */}
      <div class="model-card perm-banner-card">
        <div class="perm-banner-row">
          <div class="perm-banner-info">
            <div class="row" style="gap: 8px; flex-wrap: wrap">
              <strong>Permissions policy</strong>
              <Show
                when={customMode()}
                fallback={
                  <span class="subtle-tag">
                    {parentSummary()
                      ? `↳ Inherited from ${parentSummary()!.sourceTitle}`
                      : "Default (open)"}
                  </span>
                }
              >
                <span class="npill npill-purple">Custom on this page</span>
              </Show>
            </div>
            <div class="muted" style="font-size: 12px; margin-top: 3px">
              <Show
                when={customMode()}
                fallback={
                  parentSummary()
                    ? `${parentSummary()!.detail}. Toggle a setting below to customize this page and its sub-pages.`
                    : "No security policies enabled here or on parent pages. Flip either toggle below to set defaults for this page and its sub-pages."
                }
              >
                Applies to collections and automations on this page and any child pages set to inherit.
              </Show>
            </div>
          </div>

          <Show when={canConfigure()}>
            <div class="row" style="gap: 6px; flex-shrink: 0">
              <Show when={customMode()}>
                <button
                  type="button"
                  class="btn compact"
                  disabled={saving()}
                  onClick={() => void resetToInherit()}
                  title="Remove this page's custom policy and inherit from parent pages"
                >
                  Reset to inherit
                </button>
              </Show>
              <Show when={!customMode()}>
                <button
                  type="button"
                  class="btn compact"
                  onClick={beginCustomize}
                >
                  Customize here
                </button>
              </Show>
            </div>
          </Show>
        </div>

        <Show when={!canConfigure()}>
          <div class="muted" style="font-size: 12px">
            Only vault owners can change permission policies.
          </div>
        </Show>

        <Show when={isDirty() && canConfigure()}>
          <div class="perm-save-bar">
            <span class="muted" style="font-size: 12px">Unsaved policy changes</span>
            <div class="row" style="gap: 6px">
              <button type="button" class="btn compact" disabled={saving()} onClick={discardDraft}>
                Discard
              </button>
              <button
                type="button"
                class="btn primary compact"
                disabled={saving()}
                onClick={() => void savePolicy()}
              >
                {saving() ? "Saving…" : "Save policy"}
              </button>
            </div>
          </div>
        </Show>
      </div>

      {/* Card 1: Row & Collection Security */}
      <div class="model-card">
        <label class="perm-toggle-head">
          <div>
            <strong>Enable row security</strong>
            <div class="muted" style="font-size: 12px; margin-top: 2px">
              {rowEnabled()
                ? "Collections under this page inherit these add, edit, ownership, and lock rules by default."
                : "Off — collections under this page use normal editor access unless overridden individually."}
            </div>
          </div>
          <input
            type="checkbox"
            class="perm-switch"
            checked={rowEnabled()}
            disabled={!canConfigure()}
            onChange={(e) => {
              if (!canConfigure()) return;
              setCustomMode(true);
              setRowEnabled(e.currentTarget.checked);
            }}
          />
        </label>

        <Show when={rowEnabled()}>
          <div class="perm-section-body">
            <div class="field-grid">
              <div class="field">
                <label><span>Who can add items</span></label>
                <select
                  class="input"
                  value={rowCreate()}
                  disabled={!canConfigure()}
                  onChange={(e) => {
                    setCustomMode(true);
                    setRowCreate(e.currentTarget.value as CollectionPermLevel);
                  }}
                >
                  <option value="editors">Editors &amp; owners (default)</option>
                  <option value="owners">Owners only (and automations)</option>
                  <option value="automations">Automations only</option>
                </select>
              </div>
              <div class="field">
                <label><span>Who can edit &amp; delete</span></label>
                <select
                  class="input"
                  value={rowEdit()}
                  disabled={!canConfigure()}
                  onChange={(e) => {
                    setCustomMode(true);
                    setRowEdit(e.currentTarget.value as CollectionPermLevel);
                  }}
                >
                  <option value="editors">Editors &amp; owners (default)</option>
                  <option value="owners">Owners only (and automations)</option>
                  <option value="automations">Automations only</option>
                </select>
              </div>
            </div>

            <div class="field">
              <label>
                <span>Row owner field</span>
                <span>optional · non-owners edit only their own rows</span>
              </label>
              <input
                class="input"
                value={rowOwnerField()}
                disabled={!canConfigure()}
                onInput={(e) => {
                  setCustomMode(true);
                  setRowOwnerField(e.currentTarget.value);
                }}
                placeholder="e.g. Employee, Owner, Assignee"
              />
            </div>

            <div class="field-grid">
              <div class="field">
                <label><span>Lock rows when field</span><span>optional</span></label>
                <input
                  class="input"
                  value={rowLockField()}
                  disabled={!canConfigure()}
                  onInput={(e) => {
                    setCustomMode(true);
                    setRowLockField(e.currentTarget.value);
                  }}
                  placeholder="e.g. Status"
                />
              </div>
              <div class="field">
                <label><span>Matches values</span><span>comma-separated</span></label>
                <input
                  class="input"
                  value={rowLockValues()}
                  disabled={!canConfigure() || !rowLockField().trim()}
                  onInput={(e) => {
                    setCustomMode(true);
                    setRowLockValues(e.currentTarget.value);
                  }}
                  placeholder="e.g. Submitted, Approved"
                />
              </div>
            </div>

            <Show when={rowLockField().trim()}>
              <div class="field">
                <label><span>Lock applies to</span></label>
                <select
                  class="input"
                  value={rowLockScope()}
                  disabled={!canConfigure()}
                  onChange={(e) => {
                    setCustomMode(true);
                    setRowLockScope(e.currentTarget.value as CollectionLockScope);
                  }}
                >
                  <option value="non_owners">Non-owners (owners &amp; automations can still edit)</option>
                  <option value="all">Everyone (only automations can edit)</option>
                </select>
              </div>
            </Show>
          </div>
        </Show>
      </div>

      {/* Card 2: Automation Security */}
      <div class="model-card">
        <label class="perm-toggle-head">
          <div>
            <strong>Enable automation security</strong>
            <div class="muted" style="font-size: 12px; margin-top: 2px">
              {autoEnabled()
                ? "Manual & form automations under this page inherit this run permission unless overridden."
                : "Off — automations under this page default to Editors & owners unless customized individually."}
            </div>
          </div>
          <input
            type="checkbox"
            class="perm-switch"
            checked={autoEnabled()}
            disabled={!canConfigure()}
            onChange={(e) => {
              if (!canConfigure()) return;
              setCustomMode(true);
              setAutoEnabled(e.currentTarget.checked);
            }}
          />
        </label>

        <Show when={autoEnabled()}>
          <div class="perm-section-body">
            <div class="field-grid">
              <div class="field">
                <label><span>Default who can run</span></label>
                <select
                  class="input"
                  value={autoRun()}
                  disabled={!canConfigure()}
                  onChange={(e) => {
                    setCustomMode(true);
                    setAutoRun(e.currentTarget.value as ExplicitRunPerm);
                  }}
                >
                  <option value="editors">Editors &amp; owners</option>
                  <option value="owners">Owners only</option>
                  <option value="viewers">Everyone (including viewers)</option>
                  <option value="users">Specific users…</option>
                </select>
              </div>
              <Show when={autoRun() === "users"}>
                <div class="field">
                  <label><span>Allowed usernames</span><span>comma-separated</span></label>
                  <input
                    class="input"
                    value={autoUsersText()}
                    disabled={!canConfigure()}
                    onInput={(e) => {
                      setCustomMode(true);
                      setAutoUsersText(e.currentTarget.value);
                    }}
                    placeholder="alice, bob"
                  />
                </div>
              </Show>
            </div>
          </div>
        </Show>
      </div>

      {/* Card 3: Per-block & per-automation overrides on this page */}
      <Show when={localCollections().length > 0 || localAutomations().length > 0}>
        <div class="model-card">
          <div class="row" style="justify-content: space-between; align-items: baseline">
            <strong>Items on this page</strong>
            <span class="muted" style="font-size: 11.5px">
              {effectiveResolved().sourceNode
                ? `Active scope: ${effectiveResolved().sourceNode!.title}`
                : "Default scope"}
            </span>
          </div>

          <Show when={localCollections().length > 0}>
            <div class="perm-items-group">
              <div class="muted" style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em">
                Collections
              </div>
              <For each={localCollections()}>
                {(item) => (
                  <div class="perm-item-row">
                    <div class="perm-item-info">
                      <span>⊞ {item.title}</span>
                      <span
                        class={
                          item.resolved.source === "custom"
                            ? "npill npill-purple"
                            : "subtle-tag"
                        }
                      >
                        {item.resolved.source === "custom"
                          ? `Custom · ${formatCollectionPermsSummary(item.resolved.perms)}`
                          : item.resolved.source === "inherited"
                            ? `↳ Inherited · ${formatCollectionPermsSummary(item.resolved.perms)}`
                            : "Inherited · Default"}
                      </span>
                    </div>
                    <Show when={props.onEditBlock}>
                      <button
                        type="button"
                        class="btn compact"
                        onClick={() => props.onEditBlock?.(item.block)}
                      >
                        {item.resolved.source === "custom" ? "Edit override" : "Override…"}
                      </button>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={localAutomations().length > 0}>
            <div class="perm-items-group">
              <div class="muted" style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em">
                Automations
              </div>
              <For each={localAutomations()}>
                {(item) => (
                  <div class="perm-item-row">
                    <div class="perm-item-info">
                      <span>▷ {item.automation.name}</span>
                      <span
                        class={
                          item.resolved.source === "custom"
                            ? "npill npill-purple"
                            : "subtle-tag"
                        }
                      >
                        {item.resolved.source === "custom"
                          ? `Custom · ${formatRunPermLabel(item.resolved.run, item.resolved.users)}`
                          : item.resolved.source === "inherited"
                            ? `↳ Inherited · ${formatRunPermLabel(item.resolved.run, item.resolved.users)}`
                            : "Inherited · Editors & owners"}
                      </span>
                    </div>
                    <Show when={props.onEditAutomation}>
                      <button
                        type="button"
                        class="btn compact"
                        onClick={() => props.onEditAutomation?.(item.automation)}
                      >
                        {item.resolved.source === "custom" ? "Edit override" : "Override…"}
                      </button>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}
