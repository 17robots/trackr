import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  applyKeymapPreset,
  detectKeymapPreset,
  effectiveCombo,
  loadCustomHotkeys,
  saveCustomHotkeys,
} from "../src/hotkeys";
import { createAppKeyHandler, type AppKeyDeps } from "../src/app/keyboard";

const REPO_ROOT = resolve(import.meta.dir, "../..");

function makeMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(k: string) {
      return store.get(k) ?? null;
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    removeItem(k: string) {
      store.delete(k);
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
  };
}

function makeFakeElement(closestMatch: (sel: string) => boolean): HTMLElement {
  // Minimal HTMLElement-compatible stub for keyboard.ts capture handler tests in Bun.
  const proto = typeof HTMLElement !== "undefined" ? HTMLElement.prototype : Object.prototype;
  const el = Object.create(proto);
  el.tagName = "DIV";
  el.isContentEditable = false;
  el.closest = (sel: string) => (closestMatch(sel) ? el : null);
  return el as HTMLElement;
}

function makeKeyboardHarness() {
  let paletteMode: "open" | "commands" | null = null;
  let shortcutsOpen = false;
  let newItemOpen = false;
  let appSettingsOpen = false;
  const deps = {
    intakeFormId: () => null,
    sidebarCollapsed: () => false,
    setSidebarCollapsed: () => {},
    zenMode: () => false,
    setZenMode: () => {},
    toggleZenMode: () => {},
    theme: () => "dark",
    selectTheme: () => {},
    setVaultOpen: () => {},
    vaultOpen: () => false,
    setAppSettingsOpen: (v: boolean) => {
      appSettingsOpen = v;
    },
    appSettingsOpen: () => appSettingsOpen,
    setAppSettingsSection: () => {},
    allBlocks: () => [],
    nodes: () => [],
    nodesById: () => new Map(),
    trashOpen: () => false,
    setTrashOpen: () => {},
    activeTabId: () => "t1",
    splitTabId: () => null,
    activePane: () => "primary" as const,
    newTabPickerOpen: () => false,
    setNewTabPickerOpen: () => {},
    splitPickerOpen: () => false,
    setSplitPickerOpen: () => {},
    activeTab: () => null,
    focusedTab: () => null,
    patchTabById: () => {},
    openBlankTab: () => {},
    closeSplitPane: () => {},
    closeTab: () => {},
    activatePrimaryTabByIndex: () => false,
    stepOpenTab: () => {},
    swapSplitPanes: () => {},
    toggleActivePaneFocus: () => {},
    toggleSplitView: () => {},
    openGraphView: () => {},
    closeGraphView: () => {},
    handleReopenClosedTab: () => {},
    setNewItemOpen: (v: boolean) => {
      newItemOpen = v;
    },
    newItemOpen: () => newItemOpen,
    setMoveNodeTarget: () => {},
    moveNodeTarget: () => null,
    moveParentTarget: () => null,
    setMoveParentTarget: () => {},
    openDailyNote: async () => {},
    nodeSettingsId: () => null,
    setNodeSettingsId: () => {},
    setSettingsSection: () => {},
    autoModal: () => null,
    setAutoModal: () => {},
    runAutoPrompt: () => null,
    setRunAutoPrompt: () => {},
    runReportModal: () => null,
    setRunReportModal: () => {},
    setPaletteMode: (v: "open" | "commands" | null) => {
      paletteMode = v;
    },
    paletteMode: () => paletteMode,
    paletteOpen: () => paletteMode !== null,
    setPaletteOpen: (open: boolean) => {
      paletteMode = open ? "open" : null;
    },
    setGlobalSearchOpen: () => {},
    globalSearchOpen: () => false,
    navJumpBack: () => {},
    navJumpForward: () => {},
    vimMode: () => false,
    setShortcutsOpen: (v: boolean) => {
      shortcutsOpen = v;
    },
    shortcutsOpen: () => shortcutsOpen,
    editBlockModal: () => null,
    setEditBlockModal: () => {},
    addBlockKind: () => null,
    setAddBlockKind: () => {},
    openAddBlock: () => {},
    newPageModal: () => null,
    setNewPageModal: () => {},
    createModal: () => null,
    setCreateModal: () => {},
    modelModal: () => null,
    setModelModal: () => {},
    peekState: () => null,
    setPeekState: () => {},
    blueprintModal: () => null,
    setBlueprintModal: () => {},
    pageMenu: () => null,
    setPageMenu: () => {},
    showToast: () => {},
    performUndo: async () => {},
    performRedo: async () => {},
    hasOpenModal: () => false,
    openNode: () => {},
    peekNode: () => null,
    handleDeletePageNode: async () => {},
  } as unknown as AppKeyDeps;

  return {
    handler: createAppKeyHandler(deps),
    getPaletteMode: () => paletteMode,
    getAppSettingsOpen: () => appSettingsOpen,
  };
}

describe("Day-1 Keymap presets & context-smart Mod+K", () => {
  const prevStorage = globalThis.localStorage;
  const prevHTMLElement = globalThis.HTMLElement;

  afterEach(() => {
    saveCustomHotkeys({});
    globalThis.localStorage = prevStorage;
    globalThis.HTMLElement = prevHTMLElement;
  });

  test("switches cleanly between Default and Command-K presets while keeping unrelated hotkeys", () => {
    globalThis.localStorage = makeMemoryStorage();
    saveCustomHotkeys({ zenMode: "Mod+Shift+Z" });

    expect(detectKeymapPreset(loadCustomHotkeys())).toBe("default");
    expect(effectiveCombo("quickOpen", loadCustomHotkeys())).toBe("Mod+O");

    const cmdK = applyKeymapPreset("command-k", loadCustomHotkeys());
    expect(detectKeymapPreset(cmdK)).toBe("command-k");
    expect(effectiveCombo("quickOpen", cmdK)).toBe("Mod+K");
    expect(cmdK.zenMode).toBe("Mod+Shift+Z");

    const def = applyKeymapPreset("default", cmdK);
    expect(detectKeymapPreset(def)).toBe("default");
    expect(effectiveCombo("quickOpen", def)).toBe("Mod+O");
    expect(def.zenMode).toBe("Mod+Shift+Z");
  });

  test("context-smart Mod+K opens Command Palette outside .cm-editor and leaves .cm-editor for Insert Link; Mod+, opens Settings", () => {
    globalThis.localStorage = makeMemoryStorage();
    if (typeof globalThis.HTMLElement === "undefined") {
      (globalThis as unknown as { HTMLElement: new () => object }).HTMLElement = class {};
    }
    saveCustomHotkeys({});

    const { handler, getPaletteMode, getAppSettingsOpen } = makeKeyboardHarness();
    let prevented = false;
    let stopped = false;

    // Outside .cm-editor (e.g. EmptyTabView / Sidebar / Collections / Reading Mode)
    const outsideTarget = makeFakeElement(() => false);
    handler({
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      key: "k",
      code: "KeyK",
      target: outsideTarget,
      preventDefault: () => {
        prevented = true;
      },
      stopPropagation: () => {
        stopped = true;
      },
    } as unknown as KeyboardEvent);
    expect(prevented).toBe(true);
    expect(stopped).toBe(true);
    expect(getPaletteMode()).toBe("commands");

    // Mod+, opens Trackr Settings (matching duet muscle memory)
    handler({
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      key: ",",
      code: "Comma",
      target: outsideTarget,
      preventDefault: () => {},
      stopPropagation: () => {},
    } as unknown as KeyboardEvent);
    expect(getAppSettingsOpen()).toBe(true);

    // Inside .cm-editor in Default preset: must NOT intercept so CodeMirror runs wrapAsLink
    const editorHarness = makeKeyboardHarness();
    let editorPrevented = false;
    const cmTarget = makeFakeElement((sel) => sel === ".cm-editor" || sel === ".cm-content");
    editorHarness.handler({
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      key: "k",
      code: "KeyK",
      target: cmTarget,
      preventDefault: () => {
        editorPrevented = true;
      },
      stopPropagation: () => {},
    } as unknown as KeyboardEvent);
    expect(editorPrevented).toBe(false);
    expect(editorHarness.getPaletteMode()).toBeNull();

    // Inside .cm-editor in Command-K preset: Mod+K opens Quick Open EVERYWHERE
    applyKeymapPreset("command-k");
    const cmdKHarness = makeKeyboardHarness();
    let cmdKPrevented = false;
    cmdKHarness.handler({
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      key: "k",
      code: "KeyK",
      target: cmTarget,
      preventDefault: () => {
        cmdKPrevented = true;
      },
      stopPropagation: () => {},
    } as unknown as KeyboardEvent);
    expect(cmdKPrevented).toBe(true);
    expect(cmdKHarness.getPaletteMode()).toBe("open");
  });
});

describe("Day-1 UI wiring contracts", () => {
  test("EmptyTabView renders 3-card first-run migration strip & SyncMirrorTab exposes native Browse button", () => {
    const emptySrc = readFileSync(join(REPO_ROOT, "web/src/EmptyTabView.tsx"), "utf8");
    expect(emptySrc).toContain("Bring your existing notes");
    expect(emptySrc).toContain("Import Obsidian Vault");
    expect(emptySrc).toContain("Import Notion Export");
    expect(emptySrc).toContain("Live-Mirror a Markdown Folder");
    expect(emptySrc).toContain("From template");
    expect(emptySrc).not.toContain("Interactive Playground");

    const newPageSrc = readFileSync(join(REPO_ROOT, "web/src/modals/NewPageModal.tsx"), "utf8");
    expect(newPageSrc).toContain("Start from a template");
    expect(newPageSrc).toContain("CURATED_STARTERS");

    const mirrorSrc = readFileSync(join(REPO_ROOT, "web/src/modals/appSettings/SyncMirrorTab.tsx"), "utf8");
    expect(mirrorSrc).toContain("/api/v1/desktop/pick");
    expect(mirrorSrc).toContain("Browse…");
    expect(mirrorSrc).toContain('kind: "folder"');
  });

  test("BackupCaptureTab surfaces zero-config MCP card and AccountSecurityTab uses Duet copy", () => {
    const backupSrc = readFileSync(join(REPO_ROOT, "web/src/modals/appSettings/BackupCaptureTab.tsx"), "utf8");
    expect(backupSrc).toContain("Connect AI Agents (MCP)");
    expect(backupSrc).toContain("Copy MCP JSON");
    expect(backupSrc).toContain("trackr mcp install");
    expect(backupSrc).not.toContain("mcp_allowed");

    const secSrc = readFileSync(join(REPO_ROOT, "web/src/modals/AccountSecurityTab.tsx"), "utf8");
    expect(secSrc).toContain("Claude, Cursor, or Duet");
    expect(secSrc).not.toContain("T3 Code");
  });

  test("editor keymap binds both Mod-k and Mod-Shift-k to wrapAsLink and README leads with mise + desktop", () => {
    const kmSrc = readFileSync(join(REPO_ROOT, "web/src/editor/keymap.ts"), "utf8");
    expect(kmSrc).toContain('key: "Mod-k"');
    expect(kmSrc).toContain('key: "Mod-Shift-k"');

    const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
    expect(readme).toContain("mise use -g github:17robots/trackr");
    expect(readme).toContain("trackr-desktop --capture");
    expect(readme).toContain("trackr mcp install");
    expect(readme).toContain('"args": ["mcp"]');
  });
});

describe("Day-1 CLI binary integration (vault discovery, daily/add, mcp install/doctor)", () => {
  const binPath = join(REPO_ROOT, "build/trackr");
  const hasBin = existsSync(binPath);

  test.skipIf(!hasBin)("discovers personal.trackr from OS vaults dir and never creates empty ./trackr.db on read-only commands", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "trackr-day1-cli-"));
    try {
      const workDir = join(tmp, "cwd");
      const homeDir = join(tmp, "home");
      const xdgData = join(tmp, "xdg-data");
      const xdgConfig = join(tmp, "xdg-config");
      mkdirSync(workDir, { recursive: true });
      mkdirSync(homeDir, { recursive: true });
      mkdirSync(xdgData, { recursive: true });
      mkdirSync(xdgConfig, { recursive: true });

      const env: Record<string, string> = {
        PATH: process.env.PATH ?? "",
        HOME: homeDir,
        XDG_DATA_HOME: xdgData,
        XDG_CONFIG_HOME: xdgConfig,
      };

      // 1. Read-only search with no vault anywhere must fail cleanly and NOT create ./trackr.db
      const ro = Bun.spawnSync([binPath, "search", "--query", "hello"], { cwd: workDir, env });
      expect(ro.exitCode).toBe(1);
      expect(ro.stderr.toString()).toContain("no Trackr vault found");
      expect(existsSync(join(workDir, "trackr.db"))).toBe(false);

      // 2. Create personal.trackr inside XDG_DATA_HOME/trackr/vaults and verify auto-discovery!
      const vaultsDir = join(xdgData, "trackr", "vaults");
      mkdirSync(vaultsDir, { recursive: true });
      const personalDb = join(vaultsDir, "personal.trackr");
      const init = Bun.spawnSync([binPath, "init", personalDb], { cwd: workDir, env });
      expect(init.exitCode).toBe(0);

      // `trackr add` discovers personal.trackr automatically without --db!
      const add = Bun.spawnSync([binPath, "add", "Auto Discovered Note", "--body", "Works from anywhere"], {
        cwd: workDir,
        env,
      });
      expect(add.exitCode).toBe(0);
      expect(add.stdout.toString()).toContain("personal.trackr");

      // `trackr search` discovers personal.trackr automatically!
      const srch = Bun.spawnSync([binPath, "search", "--query", "Auto Discovered Note"], { cwd: workDir, env });
      expect(srch.exitCode).toBe(0);
      expect(srch.stdout.toString()).toContain("Auto Discovered Note");

      // `trackr daily` creates, appends, and prints today's note!
      const d1 = Bun.spawnSync([binPath, "daily", "First bullet", "--date", "2026-12-28"], { cwd: workDir, env });
      expect(d1.exitCode).toBe(0);
      const d2 = Bun.spawnSync([binPath, "daily", "Second bullet", "--date", "2026-12-28"], { cwd: workDir, env });
      expect(d2.exitCode).toBe(0);
      const dRead = Bun.spawnSync([binPath, "daily", "--date", "2026-12-28"], { cwd: workDir, env });
      expect(dRead.exitCode).toBe(0);
      const dailyOut = dRead.stdout.toString();
      expect(dailyOut).toContain("- First bullet");
      expect(dailyOut).toContain("- Second bullet");

      // 3. `trackr mcp install --client all` writes all 5 configs cleanly and preserves existing servers + creates .bak!
      const claudePath = join(homeDir, ".claude.json");
      writeFileSync(
        claudePath,
        JSON.stringify({ keepMe: true, mcpServers: { existing: { command: "echo", args: ["hi"] } } }),
      );
      const dry = Bun.spawnSync([binPath, "mcp", "install", "--client", "cursor", "--dry-run"], { cwd: workDir, env });
      expect(dry.exitCode).toBe(0);
      expect(dry.stdout.toString()).toContain("[dry-run]");
      expect(existsSync(join(homeDir, ".cursor/mcp.json"))).toBe(false);

      const inst = Bun.spawnSync([binPath, "mcp", "install", "--client", "all"], { cwd: workDir, env });
      expect(inst.exitCode).toBe(0);
      expect(existsSync(`${claudePath}.bak`)).toBe(true);

      const claudeJson = JSON.parse(readFileSync(claudePath, "utf8"));
      expect(claudeJson.keepMe).toBe(true);
      expect(claudeJson.mcpServers.existing).toEqual({ command: "echo", args: ["hi"] });
      expect(claudeJson.mcpServers.trackr).toEqual({ command: "trackr", args: ["mcp"] });

      const cursorJson = JSON.parse(readFileSync(join(homeDir, ".cursor/mcp.json"), "utf8"));
      expect(cursorJson.mcpServers.trackr).toEqual({ command: "trackr", args: ["mcp"] });

      const duetJson = JSON.parse(readFileSync(join(xdgConfig, "duet/mcp.json"), "utf8"));
      expect(duetJson.mcpServers.trackr).toEqual({ command: "trackr", args: ["mcp"] });

      const codexToml = readFileSync(join(homeDir, ".codex/config.toml"), "utf8");
      expect(codexToml).toContain("[mcp_servers.trackr]");
      expect(codexToml).toContain('command = "trackr"');
      expect(codexToml).toContain('args = ["mcp"]');

      // 4. `trackr mcp doctor` reports status cleanly against an unreachable port
      const doc = Bun.spawnSync([binPath, "mcp", "doctor", "--url", "http://127.0.0.1:1"], { cwd: workDir, env });
      expect(doc.exitCode).toBe(1);
      expect(doc.stdout.toString()).toContain("Runtime:");
      expect(doc.stdout.toString()).toContain("Trackr server:");

      // 5. Hermetic desktop.url auto-discovery test for `trackr open --url` and `trackr mcp doctor`
      const fakeDesktop = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(req) {
          if (new URL(req.url).pathname === "/api/v1/meta") {
            return new Response(JSON.stringify({ name: "trackr", protocol: "v1" }), {
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response("not found", { status: 404 });
        },
      });
      try {
        const fakeUrl = `http://127.0.0.1:${fakeDesktop.port}`;
        writeFileSync(join(xdgData, "trackr", "desktop.url"), `${fakeUrl}\n`);

        const runAsync = async (args: string[]) => {
          const proc = Bun.spawn([binPath, ...args], {
            cwd: workDir,
            env,
            stdout: "pipe",
            stderr: "pipe",
          });
          const [exitCode, stdout, stderr] = await Promise.all([
            proc.exited,
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
          ]);
          return { exitCode, stdout, stderr };
        };

        const op = await runAsync(["open", "--url"]);
        expect(op.exitCode).toBe(0);
        expect(op.stdout.trim()).toBe(fakeUrl);

        const opVault = await runAsync(["open", "work", "--url", "--capture"]);
        expect(opVault.exitCode).toBe(0);
        expect(opVault.stdout.trim()).toBe(`${fakeUrl}/v/work/#capture`);

        const docOk = await runAsync(["mcp", "doctor"]);
        expect(docOk.exitCode).toBe(0);
        expect(docOk.stdout).toContain("auto-discovered via desktop.url");
        expect(docOk.stdout).toContain("Ready!");
      } finally {
        fakeDesktop.stop(true);
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
