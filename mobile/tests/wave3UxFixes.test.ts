import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { Alert } from "react-native";
import { setupMobileTestMocks } from "./setupMocks";
import type { TrackrNode } from "../src/types";

setupMobileTestMocks();

const { confirmDiscardChanges } = await import("../src/studioGuard");
const { collectCompletedTasks, collectOpenTasks } = await import("../src/OpenTasksModal");

const MOBILE_ROOT = path.resolve(import.meta.dir, "..");
const readSrc = (rel: string) => fs.readFileSync(path.join(MOBILE_ROOT, "src", rel), "utf8");

function mkNode(overrides: Partial<TrackrNode>): TrackrNode {
  return {
    id: 1,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    title: "Note",
    body_md: "",
    view_mode: "document",
    models: [],
    props: {},
    updated_at: "2026-12-30T10:00:00Z",
    ...overrides,
  };
}

describe("Wave 3 Mobile UX Fixes", () => {
  test("[TM4] confirmDiscardChanges closes immediately when clean and prompts Keep Editing / Discard Changes when dirty", () => {
    let discarded = 0;
    const origAlert = Alert.alert;
    const calls: Array<{ title: string; buttons?: Array<{ text?: string; onPress?: () => void }> }> = [];
    (Alert as unknown as { alert: typeof Alert.alert }).alert = ((
      title: string,
      _msg?: string,
      buttons?: Array<{ text?: string; onPress?: () => void }>,
    ) => {
      calls.push({ title, buttons });
    }) as typeof Alert.alert;

    try {
      confirmDiscardChanges(false, () => {
        discarded += 1;
      });
      expect(discarded).toBe(1);
      expect(calls.length).toBe(0);

      confirmDiscardChanges(
        true,
        () => {
          discarded += 1;
        },
        "this automation",
      );
      expect(discarded).toBe(1);
      expect(calls.length).toBe(1);
      expect(calls[0].buttons?.map((b) => b.text)).toEqual(["Keep Editing", "Discard Changes"]);
      calls[0].buttons?.[1]?.onPress?.();
      expect(discarded).toBe(2);
    } finally {
      (Alert as unknown as { alert: typeof Alert.alert }).alert = origAlert;
    }

    for (const file of ["AutomationEditorModal.tsx", "ReportStudioModal.tsx", "ModelEditorModal.tsx"]) {
      const src = readSrc(file);
      expect(src).toContain("confirmDiscardChanges");
      expect(src).toContain("handleAttemptClose");
      expect(src).toContain("savedSnapshot");
    }
  });

  test("[TM3] PageSettingsModal streamlines mobile tabs, tucks desktop studios, and studios show desktop hint banners", () => {
    const ps = readSrc("PageSettingsModal.tsx");
    expect(ps).toContain("PRIMARY_TABS");
    expect(ps).toContain("Desktop / Advanced Studios");
    expect(ps).toContain("Desktop / Advanced Automation Tools");
    expect(ps).toContain("Desktop recommended");
    expect(ps).not.toContain("optional for PKCE");

    const auto = readSrc("AutomationEditorModal.tsx");
    expect(auto).toContain("Desktop recommended for complex editing");

    const rep = readSrc("ReportStudioModal.tsx");
    expect(rep).toContain("Desktop recommended for complex editing");
    expect(rep).not.toContain("Columns CSV");
    expect(rep).not.toContain("Choices CSV");
  });

  test("[TM2-6] OpenTasksModal collects completed tasks, enforces >=40px checkboxes, Undo banner, Quick-add, and plain-English pills", () => {
    const nodes: TrackrNode[] = [
      mkNode({
        id: 1,
        title: "Daily",
        body_md: [
          "- [ ] Open item !urgent #mobile",
          "- [x] Finished item #mobile",
          "- [X] Another done item",
          "```",
          "- [x] Inside code fence ignored",
          "```",
        ].join("\n"),
      }),
      mkNode({
        id: 2,
        title: "Done task node",
        models: ["Task"],
        props: { Done: true },
      }),
      mkNode({
        id: 3,
        title: "Open task node",
        models: ["Task"],
        props: { Done: false },
      }),
    ];

    expect(collectOpenTasks(nodes).length).toBe(2);
    const done = collectCompletedTasks(nodes);
    expect(done.length).toBe(3);
    expect(done.every((t) => t.completed)).toBe(true);

    const src = readSrc("OpenTasksModal.tsx");
    expect(src).toContain("minWidth: 44");
    expect(src).toContain("minHeight: 44");
    expect(src).toContain("UNDO_TIMEOUT_MS = 4000");
    expect(src).toContain("Undo complete task");
    expect(src).toContain("Quick add");
    expect(src).toContain("Completed (");
    expect(src).not.toContain("`@today");
    expect(src).not.toContain("`@overdue");
  });

  test("[TM2-8] SettingsModal surfaces top-level Account tab, confirms Clear Offline Cache, and preserves Wave 1 fixes", () => {
    const src = readSrc("SettingsModal.tsx");
    expect(src).toContain('{ id: "account", label: "Account"');
    expect(src).toContain('Alert.alert(\n      "Clear Offline Cache?"');
    expect(src).toContain("CACHE MAINTENANCE");
    // Preserve Wave 1 iOS 260ms handoff and Daily Notes copy
    expect(src).toContain("260");
    expect(src).toContain("Show Daily note shortcuts on the new tab screen and in the command palette.");
  });

  test("[TM2-10] Destructive actions require confirmation on ACL, Public Forms, Publish password, History, and Undo on Bookmarks", () => {
    const acl = readSrc("PageAclFormsCards.tsx");
    expect(acl).toContain("Remove Subtree Restriction?");
    expect(acl).toContain("Remove Access Rule?");
    expect(acl).toContain("Delete Public Form?");

    const pub = readSrc("PublishStudioView.tsx");
    expect(pub).toContain("Remove Site Password?");

    const hist = readSrc("page/PageHistoryModal.tsx");
    expect(hist).toContain("Delete Snapshot?");

    const bm = readSrc("modals/BookmarksModal.tsx");
    expect(bm).toContain("Undo delete bookmark");
    expect(bm).toContain("handleUndoDelete");
  });

  test("[TM2-9] ServerAdminModal guards against admin self-lockout, confirms role/disable toggles, and adds backup actions", () => {
    const src = readSrc("ServerAdminModal.tsx");
    expect(src).toContain("isCurrentAdminUser");
    expect(src).toContain("You (cannot self-demote/disable)");
    expect(src).toContain("Self-lockout prevented");
    expect(src).toContain("Grant Admin to");
    expect(src).toContain("Disable User");
    expect(src).toContain("/api/v1/backups/");
    expect(src).toContain("handleDownloadBackup");
    expect(src).toContain("Copy restore command");
  });
});
