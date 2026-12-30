import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dir, "..", "src");

function readSrc(rel: string): string {
  return readFileSync(join(SRC, rel), "utf8");
}

describe("Wave 4 UX fixes", () => {
  test("[TD9] BlockSettingsModal splits collection settings into 3 tabs, humanizes title, and uses interactive chip inputs", () => {
    const src = readSrc("modals/BlockSettingsModal.tsx");

    // Humanized modal title — never leaks raw internal kind
    expect(src).toContain("formatBlockKindLabel(props.block.kind)");
    expect(src).toContain('collection_view: "Collection"');
    expect(src).not.toContain("Block Settings · {props.block.kind}");

    // 3 clean tabs for collection blocks
    expect(src).toContain("Data &amp; Display");
    expect(src).toContain("Permissions");
    expect(src).toContain("Forms &amp; Actions");
    expect(src).toContain('data-tab="data"');
    expect(src).toContain('data-tab="permissions"');
    expect(src).toContain('data-tab="forms_actions"');

    // Interactive chip/tag input replaces raw comma-separated inputs
    expect(src).toContain("function ChipListInput(");
    expect(src).toContain("parseChipList");
    expect(src).toContain("addChipItems");
    expect(src).toContain("removeChipItem");
    expect(src).toContain("chip-input-remove");
    expect(src).toContain('ariaLabel="Extra Collection Fields"');
    expect(src).toContain('ariaLabel="Lock matching values"');
    expect(src).toContain('ariaLabel="Fields to Show"');
    expect(src).not.toContain("Extra Collection Fields (comma-separated");
  });

  test("[TD12] ServerAccountsModal separates Account & Sharing vs Server Admin, hides billing/enterprise when disabled, softens --allow-signup copy, and keeps dirty guard", () => {
    const src = readSrc("modals/ServerAccountsModal.tsx");

    // Top-level mode separation
    expect(src).toContain("Account &amp; Sharing");
    expect(src).toContain("Server Admin");
    expect(src).toContain('data-section="personal"');
    expect(src).toContain('data-section="admin"');
    expect(src).toContain("sectionForAccountsTab");

    // Plans & Enterprise hidden when billing/enterprise not enabled
    expect(src).toContain("isServerBillingEnabled");
    expect(src).toContain("isServerEnterpriseEnabled");
    expect(src).toContain("<Show when={billingEnabled()}>");
    expect(src).toContain("<Show when={enterpriseEnabled()}>");
    expect(src).toContain('<Show when={tab() === "plans" && billingEnabled()}>');
    expect(src).toContain('<Show when={tab() === "enterprise" && props.isAdmin && enterpriseEnabled()}>');

    // Plain-English signup guidance with CLI flag tucked into collapsible hint
    expect(src).toContain("Open registration is locked on by your server startup settings");
    expect(src).toContain('<details class="accounts-cli-hint">');
    expect(src).not.toContain("Enabled by the server's --allow-signup flag.");

    // Wave 1 dirty-state close confirmation guard preserved
    expect(src).toContain("askConfirm");
    expect(src).toContain("requestClose");
    expect(src).toContain("isDirty");
    expect(src).toContain("backdropCloser(() => void requestClose())");
  });

  test("[TD13] SyncMirrorTab presents 3 plain-language sync modes, uses plain English labels, and tucks Relay URL/Vault UID/cipher behind Advanced", () => {
    const src = readSrc("modals/appSettings/SyncMirrorTab.tsx");

    // 3 clear plain-language sync modes
    expect(src).toContain('title: "This Device"');
    expect(src).toContain('title: "Self-Hosted Server"');
    expect(src).toContain('title: "Encrypted Cloud Relay"');
    expect(src).toContain("deriveSyncMode");

    // Plain-English primary copy (no raw Zero-Knowledge E2EE Relay / AES-256-GCM jargon in primary labels)
    expect(src).toContain("End-to-end encrypted sync");
    expect(src).toContain("Sync passphrase (never leaves this device)");
    expect(src).not.toContain("Advanced: Zero-Knowledge E2EE Relay");
    expect(src).not.toContain("Zero-knowledge AES-256-GCM sync");
    expect(src).not.toContain("Join existing Vault UID");

    // Raw Relay URL, Vault UID, cipher details tucked behind expandable Advanced disclosure
    expect(src).toContain('<details class="sync-advanced-disclosure">');
    expect(src).toContain("<summary>Advanced</summary>");

    // Mirror mode mapped under expandable Advanced Sync Options while preserving native folder picker
    expect(src).toContain("<span>Advanced Sync Options</span>");
    expect(src).toContain("/api/v1/desktop/pick");
    expect(src).toContain("Browse…");
  });

  test("[TD2-2] PublishSiteModal includes all draft settings on first publish, defers sub-setting saves until publish, and confirms Unpublish", () => {
    const src = readSrc("modals/PublishSiteModal.tsx");
    const groupSrc = readSrc("modals/StudioModalsGroup.tsx");

    // Initial publish sends ALL filled draft fields (password, custom CSS, expiry, custom domain, remote host)
    expect(src).toContain("buildInitialPublishPatch");
    expect(src).toContain("custom_domain: draft.customDomain.trim()");
    expect(src).toContain("custom_css: draft.customCss");
    expect(src).toContain("expires_at: draft.expiresAt.trim()");
    expect(src).toContain("patch.password = pw");
    expect(src).toContain("patch.remote_api_token = token");

    // Unpublish gated behind askConfirm warning the link immediately stops working
    expect(src).toContain("props.askConfirm");
    expect(src).toContain('title: "Unpublish site?"');
    expect(src).toContain("The published link will immediately stop working");
    expect(groupSrc).toContain("askConfirm={askConfirm}");
  });

  test("[TD2-13] CalendarView Delete/Backspace only deletes when focusedEventId !== null and never falls back to dayItems[0]", () => {
    const src = readSrc("CalendarView.tsx");

    expect(src).toContain('(e.key === "Delete" || e.key === "Backspace") && focusedEventId() !== null && props.onDeleteNode');
    expect(src).not.toContain("props.onDeleteNode(dayItems[0])");
  });

  test("[TD2-12] CanvasDiagramView note drawer handles Escape to flush save, close drawer, and restore viewport focus", () => {
    const viewSrc = readSrc("CanvasDiagramView.tsx");
    const inputSrc = readSrc("diagram/diagramInput.ts");

    expect(viewSrc).toContain("function closeNoteDrawer()");
    expect(viewSrc).toContain('if (e.key === "Escape")');
    expect(viewSrc).toContain("closeNoteDrawer()");
    expect(viewSrc).toContain('title="Close drawer (Esc)"');
    expect(viewSrc).toContain("onBeforeCloseDrawer: flushDrawerSave");

    expect(inputSrc).toContain("onBeforeCloseDrawer?: () => void");
    expect(inputSrc).toContain("deps().onBeforeCloseDrawer?.()");
  });
});
