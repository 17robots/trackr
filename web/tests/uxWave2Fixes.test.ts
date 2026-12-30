import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flush } from "solid-js";
import type { TrackrNode } from "../src/api";
import { createBodySaveQueue } from "../src/app/bodySaveQueue";
import {
  activePageTimer,
  discardPageTimer,
  restorePageTimer,
  startPageTimer,
} from "../src/app/timeTracker";
import {
  planVaultPropertyRename,
  previewVaultPropertyRename,
} from "../src/vaultRefactor";

const SRC = join(import.meta.dir, "..", "src");

function readSrc(rel: string): string {
  return readFileSync(join(SRC, rel), "utf8");
}

function makeNode(
  id: number,
  title: string,
  props: Record<string, string | number | boolean> = {},
): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: 10,
    kind: "page",
    title,
    body_md: "",
    view_mode: "text",
    updated_at: "2026-01-01T00:00:00Z",
    models: [],
    props,
  };
}

describe("Wave 2 UX fixes", () => {
  test("[TD2-3] Custom property clear offers 4s Undo toast; timer discard & comment delete require confirmation", () => {
    const propsPanelSrc = readSrc("PagePropertiesPanel.tsx");
    expect(propsPanelSrc).toContain('props.onToast?.(`Cleared "${k}" property`, true, 4000)');

    const headerSrc = readSrc("PageHeader.tsx");
    expect(headerSrc).toContain('title: "Discard focus timer?"');
    expect(headerSrc).toContain("confirmDiscardTimer()");

    const docPanelsSrc = readSrc("editor/DocPanels.tsx");
    expect(docPanelsSrc).toContain('title: "Delete comment thread?"');
    expect(docPanelsSrc).toContain("replyCount > 0");
    expect(docPanelsSrc).toContain("Deleted comment thread");

    const sidebarSrc = readSrc("RightSidebar.tsx");
    expect(sidebarSrc).toContain('title: "Delete comment thread?"');
    expect(sidebarSrc).toContain("replyCount > 0");
    expect(sidebarSrc).toContain("Deleted comment thread");

    // Verify timer restore helper cleanly restores a discarded timer
    const started = startPageTimer({ id: 42, title: "Deep Work" }, 10_000);
    flush();
    expect(activePageTimer()?.nodeId).toBe(42);
    discardPageTimer();
    flush();
    expect(activePageTimer()).toBeNull();
    restorePageTimer(started, 15_000);
    flush();
    expect(activePageTimer()?.nodeId).toBe(42);
    discardPageTimer();
    flush();
  });

  test("[TD2-4] Vault property rename previews collisions, never silently drops colliding values, and records batch undo", () => {
    const nodes = [
      makeNode(1, "Alpha", { status: "Open" }),
      makeNode(2, "Beta", { status: "Done", Status: "Existing" }),
      makeNode(3, "Gamma", { Status: "In Progress" }),
      makeNode(4, "Delta", { status: "Blocked", Status: "Hold" }),
    ];

    const preview = previewVaultPropertyRename(nodes, "status", "Status");
    expect(preview.affectedCount).toBe(3);
    expect(preview.collisionCount).toBe(2);
    expect(preview.nonCollidingCount).toBe(1);
    expect(preview.collidingNodeIds).toEqual([2, 4]);

    // Default safe policy skips colliding pages so neither key is dropped
    const skipEdits = planVaultPropertyRename(nodes, "status", "Status");
    expect(skipEdits).toHaveLength(1);
    expect(skipEdits[0].node.id).toBe(1);
    expect(skipEdits[0].patch).toEqual({ status: "", Status: "Open" });

    // Explicit overwrite policy overwrites colliding target values
    const overwriteEdits = planVaultPropertyRename(nodes, "status", "Status", "overwrite");
    expect(overwriteEdits).toHaveLength(3);
    expect(overwriteEdits[1].patch).toEqual({ status: "", Status: "Done" });
    expect(overwriteEdits[2].patch).toEqual({ status: "", Status: "Blocked" });

    const sidebarSrc = readSrc("RightSidebar.tsx");
    expect(sidebarSrc).toContain("previewVaultPropertyRename");
    expect(sidebarSrc).toContain("Skip colliding (keep both values)");
    expect(sidebarSrc).toContain("props.askConfirm");

    const appSrc = readSrc("App.tsx");
    expect(appSrc).toContain("runHistoryGroup(label");
    expect(appSrc).toContain("colliding skipped");
  });

  test("[TD10] ModelEditor hides .dcf jargon in Visual mode and PagePropertiesPanel explains property scopes", () => {
    const modelSrc = readSrc("modals/ModelEditorModal.tsx");
    expect(modelSrc).toContain('mode() === "code" && name().trim()');
    expect(modelSrc).toContain("Inherits from {formatModelDisplayName(m.name)}");
    expect(modelSrc).toContain('<optgroup label="Advanced">');
    expect(modelSrc).not.toContain('label="More DCF"');
    expect(modelSrc).not.toContain("<span>DCF 0.6 Schema</span>");

    const propsPanelSrc = readSrc("PagePropertiesPanel.tsx");
    expect(propsPanelSrc).toContain("page-prop-add-hint");
    expect(propsPanelSrc).toContain("Page property applies only to this page");
    expect(propsPanelSrc).toContain("Shared column across every page in this collection");
  });

  test("[TD3] PageMenu omits duplicated PageHeader controls and collapses display controls into Style & Editor", () => {
    const menuSrc = readSrc("PageMenu.tsx");
    expect(menuSrc).toContain("headerControls?:");
    expect(menuSrc).toContain("!props.headerControls?.view");
    expect(menuSrc).toContain("!props.headerControls?.pin");
    expect(menuSrc).toContain("!props.headerControls?.model");
    expect(menuSrc).toContain("props.headerControls?.unlock");
    expect(menuSrc).toContain("Style &amp; Editor");
    expect(menuSrc).toContain("page-menu-style-toggle");

    const nodeViewSrc = readSrc("NodePageView.tsx");
    expect(nodeViewSrc).toContain("headerControls={{");
  });

  test("[TD4] Embed popover merges Page and Page/Diagram into one search box with Link | Embed Card mode toggle", () => {
    const bodySrc = readSrc("PageBody.tsx");
    expect(bodySrc).toContain("embedInsertMode");
    expect(bodySrc).toContain("Embed Card");
    expect(bodySrc).not.toContain("New sub-page link");
    expect(bodySrc).not.toContain("embedNodeFilter");
  });

  test("[TD2-10] TabBar Save failed pill is a clickable button with error details, retry, and copy; bodySaveQueue supports immediate retry", async () => {
    const tabBarSrc = readSrc("TabBar.tsx");
    expect(tabBarSrc).toContain('class="save-status-pill status-error is-action"');
    expect(tabBarSrc).toContain("Retry save");
    expect(tabBarSrc).toContain("Copy page content");
    expect(tabBarSrc).toContain("save-error-popover");

    const appSrc = readSrc("App.tsx");
    expect(appSrc).toContain("saveError={saveErrorDetail()}");
    expect(appSrc).toContain("onRetrySave={() => void handleRetrySave()}");
    expect(appSrc).toContain("onCopyPageContent={() => void handleCopyCurrentPageContent()}");

    // Functional test: retryAllNow() cancels backoff timer and immediately re-sends failed save
    let attempts = 0;
    let savedValue = "";
    const scheduled: Array<() => void> = [];
    const queue = createBodySaveQueue<string>({
      onSaved: (_k, res) => {
        savedValue = res;
      },
      onError: () => {},
      retryDelaysMs: [60_000],
      setTimer: (fn) => {
        scheduled.push(fn);
        return scheduled.length;
      },
      clearTimer: () => {},
    });

    const p = queue.save("k1", "unsaved text", async (b) => {
      attempts += 1;
      if (attempts === 1) throw new Error("Disk full");
      return b;
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(attempts).toBe(1);
    expect(queue.isDirty("k1")).toBe(true);

    const retried = queue.retryAllNow();
    expect(retried).toBe(1);
    expect(await p).toBe("unsaved text");
    expect(savedValue).toBe("unsaved text");
    expect(queue.isDirty("k1")).toBe(false);
  });

  test("[TD2-11] AiPromptPopover tracks loadingProviders and focuses input reactively after providers mount", () => {
    const aiSrc = readSrc("editor/AiPromptPopover.tsx");
    expect(aiSrc).toContain("const [loadingProviders, setLoadingProviders] = createSignal(false)");
    expect(aiSrc).toContain("Checking AI providers…");
    expect(aiSrc).toContain("() => [props.open, loadingProviders(), providers().length > 0] as const");
    expect(aiSrc).toContain("requestAnimationFrame(() => inputRef?.focus())");
  });
});
