import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { selectFallbackVaultAfterLocalRemoval } from "../src/app/localVaults";
import { shouldToggleCommandPaletteModeOnTab } from "../src/paletteHelpers";

const SRC = join(import.meta.dir, "..", "src");

function readSrc(rel: string): string {
  return readFileSync(join(SRC, rel), "utf8");
}

describe("Wave 3 UX fixes", () => {
  test("[TD6] ViewsPopover stays lean; layout config & highlights live in ViewCustomizeDrawer; Export/Import & secondary controls live in overflow ⋯ menu", () => {
    const viewsSrc = readSrc("collection/ViewsPopover.tsx");
    expect(viewsSrc).toContain("CORE_VIEW_TYPES");
    expect(viewsSrc).toContain("More views (");
    expect(viewsSrc).toContain("onCustomizeView");
    expect(viewsSrc).not.toContain("vs-io-bar");
    expect(viewsSrc).not.toContain("addHighlightRule");

    const drawerSrc = readSrc("collection/ViewCustomizeDrawer.tsx");
    expect(drawerSrc).toContain("Customize view");
    expect(drawerSrc).toContain("view-customize-drawer");
    expect(drawerSrc).toContain("addHighlightRule");
    expect(drawerSrc).toContain("Highlights");

    const toolbarSrc = readSrc("collection/CollectionToolbar.tsx");
    expect(toolbarSrc).toContain("ViewCustomizeDrawer");
    expect(toolbarSrc).toContain('toggleMenu("more")');
    expect(toolbarSrc).toContain("collection-more-popover");
    expect(toolbarSrc).toContain("Export CSV");
    expect(toolbarSrc).toContain("Export JSON");
    expect(toolbarSrc).toContain("Import CSV");
    expect(toolbarSrc).toContain("<span>Filter</span>");
    expect(toolbarSrc).toContain("<span>Sort</span>");
    expect(toolbarSrc).toContain("<span>Customize</span>");
  });

  test("[TD7] GlobalSearchModal merges competing star buttons into single Save Search and tucks regex/operator chips into Syntax & Operators drawer", () => {
    const searchSrc = readSrc("modals/GlobalSearchModal.tsx");
    expect(searchSrc).toContain("Save Search");
    expect(searchSrc).not.toContain("☆ Bookmark");
    expect(searchSrc).not.toContain("★ Bookmarked");
    expect(searchSrc).toContain("Syntax & Operators");
    expect(searchSrc).toContain("gsearch-syntax-drawer");

    const sidebarSrc = readSrc("Sidebar.tsx");
    expect(sidebarSrc).toContain("unifiedSavedSearches");
    expect(sidebarSrc).toContain("rootNonSearchBookmarks");
    expect(sidebarSrc).toContain("Saved Searches");
  });

  test("[TD2-14] Sidebar keeps Saved Layouts header reachable when empty and requires confirmation before deleting non-empty bookmark folders or saved layouts", () => {
    const sidebarSrc = readSrc("Sidebar.tsx");
    expect(sidebarSrc).toContain("<Show when={!filterTerm() && props.onSaveWorkspaceLayout}>");
    expect(sidebarSrc).toContain("+ Save current layout");
    expect(sidebarSrc).toContain("folder.items.length > 0 && props.askConfirm");
    expect(sidebarSrc).toContain("confirmDeleteSavedLayout");
    expect(sidebarSrc).toContain('title: `Delete folder "${folder.name}"?`');
    expect(sidebarSrc).toContain('title: `Delete saved layout "${ws.name}"?`');
  });

  test("[TD5] UI copy standardizes onto Page, Collection, Item, Vault and renames Sidebar Workspaces to Saved Layouts", () => {
    const emptySrc = readSrc("EmptyTabView.tsx");
    expect(emptySrc).toContain("New page");
    expect(emptySrc).toContain("Go to page");
    expect(emptySrc).not.toContain("New page or item");
    expect(emptySrc).not.toContain("Go to file");

    const addBlockSrc = readSrc("modals/AddBlockModal.tsx");
    expect(addBlockSrc).toContain("New collection");
    expect(addBlockSrc).toContain("Linked collection view");
    expect(addBlockSrc).toContain("Open items in");
    expect(addBlockSrc).not.toContain("New database");
    expect(addBlockSrc).not.toContain("Open entries in");

    const sidebarSrc = readSrc("Sidebar.tsx");
    expect(sidebarSrc).toContain("Saved Layouts");
    expect(sidebarSrc).not.toContain("▸ Workspaces");
    expect(sidebarSrc).not.toContain("▾ Workspaces");

    const vaultsTabSrc = readSrc("modals/appSettings/VaultsServersTab.tsx");
    expect(vaultsTabSrc).toContain("Vault Partitions");
    expect(vaultsTabSrc).not.toContain("Workspaces in this vault");
  });

  test("[TD11] Local vault removal requires destructive confirmation and switches away cleanly when active", () => {
    const popoverSrc = readSrc("modals/VaultSwitcherPopover.tsx");
    expect(popoverSrc).toContain("handleRemoveLocalVault");
    expect(popoverSrc).toContain("Permanently delete local vault '${lv.title}' from this browser? This cannot be undone.");
    expect(popoverSrc).toContain("selectFallbackVaultAfterLocalRemoval");

    const connSrc = readSrc("app/vaultConnection.ts");
    expect(connSrc).toContain("disposeClientIfNeeded(getCachedClient())");
    expect(connSrc).toContain('setActiveUrl("")');

    // Functional tests for fallback selection priority
    expect(
      selectFallbackVaultAfterLocalRemoval({
        removedUrl: "local://lv_1",
        remainingLocalVaults: [{ url: "local://lv_2" }],
        savedVaults: [{ url: "http://localhost:8787" }],
        hostOrigin: "http://localhost:8787",
      }),
    ).toBe("local://lv_2");

    expect(
      selectFallbackVaultAfterLocalRemoval({
        removedUrl: "local://lv_1",
        remainingLocalVaults: [],
        savedVaults: [{ url: "https://notes.example.com" }],
        hostOrigin: "http://localhost:8787",
      }),
    ).toBe("https://notes.example.com");

    expect(
      selectFallbackVaultAfterLocalRemoval({
        removedUrl: "local://lv_1",
        remainingLocalVaults: [],
        savedVaults: [],
        hostOrigin: "",
      }),
    ).toBe("");
  });

  test("[TD2-5] CommandPalette Tab only toggles mode when inputRef is focused or via Ctrl+Tab, allowing keyboard traversal across modal buttons", () => {
    const fakeInput = { tagName: "INPUT" } as unknown as HTMLInputElement;
    const fakeButton = { tagName: "BUTTON" } as unknown as HTMLButtonElement;

    // Plain Tab on search input -> toggles mode
    expect(
      shouldToggleCommandPaletteModeOnTab(
        { key: "Tab", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false },
        fakeInput,
        fakeInput,
      ),
    ).toBe(true);

    // Shift+Tab from search input -> does NOT hijack (moves focus into modal buttons)
    expect(
      shouldToggleCommandPaletteModeOnTab(
        { key: "Tab", ctrlKey: false, shiftKey: true, altKey: false, metaKey: false },
        fakeInput,
        fakeInput,
      ),
    ).toBe(false);

    // Plain Tab or Shift+Tab when focus is on Save / Full text button -> does NOT hijack
    expect(
      shouldToggleCommandPaletteModeOnTab(
        { key: "Tab", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false },
        fakeButton,
        fakeInput,
      ),
    ).toBe(false);
    expect(
      shouldToggleCommandPaletteModeOnTab(
        { key: "Tab", ctrlKey: false, shiftKey: true, altKey: false, metaKey: false },
        fakeButton,
        fakeInput,
      ),
    ).toBe(false);

    // Ctrl+Tab from anywhere inside modal -> toggles mode
    expect(
      shouldToggleCommandPaletteModeOnTab(
        { key: "Tab", ctrlKey: true, shiftKey: false, altKey: false, metaKey: false },
        fakeButton,
        fakeInput,
      ),
    ).toBe(true);
  });

  test("[TD8] Disconnected cold-start renders Create Local Vault, Connect to Server, and Retry Connection CTAs with subtle trackr serve hint", () => {
    const paneSrc = readSrc("PaneContent.tsx");
    expect(paneSrc).toContain("Create Local Vault");
    expect(paneSrc).toContain("Connect to Server");
    expect(paneSrc).toContain("Retry Connection");
    expect(paneSrc).toContain("trackr serve");
    expect(paneSrc).toContain("onCreateLocalVault");
    expect(paneSrc).toContain("onOpenServerConnect");
    expect(paneSrc).toContain("onRetryConnection");

    const appSrc = readSrc("App.tsx");
    expect(appSrc).toContain("handleCreateLocalVaultFromEmpty");
    expect(appSrc).toContain("handleOpenServerConnect");
    expect(appSrc).toContain("handleRetryConnection");
  });
});
