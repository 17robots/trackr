import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRoot, createSignal, flush } from "solid-js";
import type { PageBlock, TrackrClient, TrackrNode, TrashedBlock, Workspace } from "../src/api";
import type { WorkspaceTab } from "../src/workspacePrefs";
import { setVaultAccess } from "../src/app/access";
import { createAutomationActions } from "../src/app/automationActions";
import { createDeletionActions } from "../src/app/deletion";
import { createFeedback } from "../src/app/feedback";
import { createNodeEditActions, type NodeEditDeps } from "../src/app/nodeEdits";
import {
  isInteractiveElement,
  shouldConfirmModalHandleEnter,
  trapFocusKeydown,
} from "../src/modals/backdropCloser";

const WEB_SRC = join(import.meta.dir, "..", "src");

function makeNode(id: number, title: string, props: Record<string, string | number | boolean> = {}): TrackrNode {
  return {
    id,
    workspace_id: 1,
    parent_id: null,
    kind: "page",
    view_mode: "text",
    title,
    body_md: "",
    models: [],
    props,
    updated_at: "2026-01-01T00:00:00Z",
  };
}

function makeWorkspace(): Workspace {
  return {
    id: 1,
    name: "Test Vault",
    slug: "test",
    created_at: "2026-01-01T00:00:00Z",
    settings_dcf: "",
  };
}

// --- WCAG 2.1 relative luminance & contrast ratio helpers ---
function parseCssColor(raw: string): { r: number; g: number; b: number; a: number } {
  const s = raw.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(s);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s);
  if (rgba) {
    return {
      r: Number(rgba[1]),
      g: Number(rgba[2]),
      b: Number(rgba[3]),
      a: rgba[4] !== undefined ? Number(rgba[4]) : 1,
    };
  }
  throw new Error(`Unsupported color: ${raw}`);
}

function compositeOver(
  fg: { r: number; g: number; b: number; a: number },
  bg: { r: number; g: number; b: number; a: number },
) {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}

function relLuminance(c: { r: number; g: number; b: number }): number {
  const lin = (ch: number) => {
    const s = ch / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

function contrastRatio(fgRaw: string, bgRaw: string): number {
  const bg = parseCssColor(bgRaw);
  const fg = compositeOver(parseCssColor(fgRaw), bg);
  const l1 = relLuminance(fg);
  const l2 = relLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("UX-01 & UX-09: ConfirmModal safe Enter handling & dialog focus trap", () => {
  test("shouldConfirmModalHandleEnter yields to native activation when interactive controls are focused", () => {
    const cancelBtn = {
      closest: (sel: string) => (sel.includes("button") ? cancelBtn : null),
    } as unknown as Element;
    const closeBtn = {
      closest: (sel: string) => (sel.includes("button") ? closeBtn : null),
    } as unknown as Element;
    const dialogBox = {
      closest: () => null,
    } as unknown as Element;

    expect(isInteractiveElement(cancelBtn)).toBe(true);
    expect(isInteractiveElement(dialogBox)).toBe(false);
    expect(shouldConfirmModalHandleEnter(cancelBtn, cancelBtn)).toBe(false);
    expect(shouldConfirmModalHandleEnter(dialogBox, closeBtn)).toBe(false);
    expect(shouldConfirmModalHandleEnter(dialogBox, dialogBox)).toBe(true);
    expect(shouldConfirmModalHandleEnter(null, null)).toBe(true);
  });

  test("trapFocusKeydown wraps Tab and Shift+Tab within dialog focusables", () => {
    let focused: unknown = null;
    const makeEl = (name: string) => ({
      name,
      hasAttribute: () => false,
      getAttribute: () => null,
      focus: () => {
        focused = name;
      },
    });
    const first = makeEl("first");
    const last = makeEl("last");
    const container = {
      querySelectorAll: () => [first, last],
      contains: (el: unknown) => el === first || el === last,
      focus: () => {
        focused = "container";
      },
    } as unknown as HTMLElement;

    // Forward Tab at last element -> wraps to first
    let prevented = false;
    const wrappedFwd = trapFocusKeydown(
      container,
      {
        key: "Tab",
        shiftKey: false,
        preventDefault: () => {
          prevented = true;
        },
      } as unknown as KeyboardEvent,
      last as unknown as HTMLElement,
    );
    expect(wrappedFwd).toBe(true);
    expect(prevented).toBe(true);
    expect(focused).toBe("first");

    // Backward Shift+Tab at first element -> wraps to last
    prevented = false;
    const wrappedBack = trapFocusKeydown(
      container,
      {
        key: "Tab",
        shiftKey: true,
        preventDefault: () => {
          prevented = true;
        },
      } as unknown as KeyboardEvent,
      first as unknown as HTMLElement,
    );
    expect(wrappedBack).toBe(true);
    expect(prevented).toBe(true);
    expect(focused).toBe("last");
  });
});

describe("UX-02 & UX-06: TrashModal permanent deletion confirmation & view-only guard", () => {
  test("permanentlyDeleteNode, permanentlyDeleteNodes, and purgeTrashedBlock require askConfirm(danger:true)", async () => {
    setVaultAccess("owner");
    flush();
    const node = makeNode(10, "Secret Notes", { _trashed: "true" });
    const block: TrashedBlock = {
      id: 99,
      container_id: 1,
      kind: "collection",
      config_dcf: 'title: "Tasks"',
      host_title: "Home",
      host_trashed: false,
      trashed_at: "2026-01-01T00:00:00Z",
    };
    const purgeCalls: unknown[] = [];
    let confirmAnswer = false;
    const confirmOpts: Array<{ title: string; danger?: boolean }> = [];

    await createRoot(async (dispose) => {
      const [ws] = createSignal<Workspace | null>(makeWorkspace());
      const [rawNodes, setRawNodes] = createSignal<TrackrNode[]>([node]);
      const [allBlocks, setAllBlocks] = createSignal<PageBlock[]>([]);
      const [tabs, setTabs] = createSignal<WorkspaceTab[]>([]);
      const [, setGlobalError] = createSignal("");

      const fakeClient = {
        baseUrl: "",
        purgeTrash: async (_wsId: number, body: unknown) => {
          purgeCalls.push(body);
          return { ok: true };
        },
        listTrash: async () => ({ blocks: [block] }),
      } as unknown as TrackrClient;

      const actions = createDeletionActions({
        workspace: ws,
        rawNodes,
        allBlocks,
        tabs,
        setRawNodes,
        setAllBlocks,
        setTabs,
        pruneNodeIdsFromHistory: () => {},
        client: () => fakeClient,
        pushHistory: () => {},
        dropHistory: () => {},
        showToast: () => {},
        setGlobalError,
        nodes: rawNodes,
        trashedNodes: () => [node],
        askConfirm: async (opts) => {
          confirmOpts.push({ title: opts.title, danger: opts.danger });
          return confirmAnswer;
        },
        currentPage: () => null,
        bodiesSettled: async () => {},
        isBodyDirty: () => false,
      });

      // Declining confirmation must NOT call purgeTrash
      confirmAnswer = false;
      await actions.permanentlyDeleteNode(node);
      await actions.purgeTrashedBlock(block);
      expect(purgeCalls.length).toBe(0);
      expect(confirmOpts.length).toBe(2);
      expect(confirmOpts.every((c) => c.danger === true)).toBe(true);

      // Confirming allows purgeTrash
      confirmAnswer = true;
      await actions.permanentlyDeleteNode(node);
      await actions.purgeTrashedBlock(block);
      expect(purgeCalls.length).toBe(2);

      // View-only blocks even before confirmation
      setVaultAccess("viewer");
      flush();
      const beforeViewer = confirmOpts.length;
      await actions.permanentlyDeleteNode(node);
      await actions.purgeTrashedBlock(block);
      await actions.confirmAndEmptyTrash();
      expect(confirmOpts.length).toBe(beforeViewer);
      expect(purgeCalls.length).toBe(2);

      setVaultAccess("");
      flush();
      dispose();
    });
  });

  test("AppModals wires confirmAndEmptyTrash into TrashModal instead of raw emptyTrash", () => {
    const src = readFileSync(join(WEB_SRC, "modals", "WorkspaceModalsGroup.tsx"), "utf8");
    expect(src).toContain("onEmptyTrash={() => void confirmAndEmptyTrash()}");
    expect(src).not.toContain("onEmptyTrash={() => void emptyTrash()}");
  });
});

describe("UX-11: feedback.ts concurrent askConfirm & automation secret delete confirm", () => {
  test("concurrent askConfirm resolves the prior Promise with false instead of hanging", async () => {
    await createRoot(async (dispose) => {
      const [, setGlobalError] = createSignal("");
      const fb = createFeedback({ setGlobalError });

      const firstPromise = fb.askConfirm({ title: "First", message: "First msg" });
      const secondPromise = fb.askConfirm({ title: "Second", message: "Second msg" });
      flush();

      expect(await firstPromise).toBe(false);
      expect(fb.confirmDialog()?.title).toBe("Second");

      fb.confirmDialog()!.resolve(true);
      expect(await secondPromise).toBe(true);
      dispose();
    });
  });

  test("removeSecret requires askConfirm before deleting a secret", async () => {
    let deleted: string[] = [];
    let asked = false;
    await createRoot(async (dispose) => {
      const [ws] = createSignal<Workspace | null>(makeWorkspace());
      const [allBlocks, setAllBlocks] = createSignal<PageBlock[]>([]);
      const fakeClient = {
        deleteSecret: async (_wsId: number, name: string) => {
          deleted.push(name);
          return { ok: true };
        },
        listSecrets: async () => ({ secrets: [] }),
      } as unknown as TrackrClient;

      const actions = createAutomationActions({
        client: () => fakeClient,
        workspace: ws,
        allBlocks,
        setAllBlocks,
        showToast: () => {},
        setGlobalError: () => {},
        markLocalMutation: () => {},
        afterRun: () => {},
        fileUrl: (u) => u,
        deleteBlocks: async () => true,
        askConfirm: async (opts) => {
          asked = true;
          expect(opts.danger).toBe(true);
          return false;
        },
      });

      await actions.removeSecret("webhook_token");
      expect(asked).toBe(true);
      expect(deleted).toEqual([]);
      dispose();
    });
  });
});

describe("BUG-12: Batched handleQuickPropsChange & same-tick coalescing", () => {
  test("multi-field update issues ONE updateNode PATCH and ONE Undo entry", async () => {
    setVaultAccess("owner");
    flush();
    const node = makeNode(42, "Map Pin", { map_x: 10, map_y: 20 });
    const patchCalls: Array<Record<string, unknown>> = [];
    const historyLabels: string[] = [];
    const historyEntries: Array<{ undo: () => Promise<void>; redo: () => Promise<void> }> = [];

    await createRoot(async (dispose) => {
      const [ws] = createSignal<Workspace | null>(makeWorkspace());
      const [nodes, setNodes] = createSignal<TrackrNode[]>([node]);
      const [allBlocks] = createSignal<PageBlock[]>([]);
      const [, setGlobalError] = createSignal("");

      const fakeClient = {
        baseUrl: "",
        updateNode: async (_wsId: number, id: number, body: { props?: Record<string, unknown> }) => {
          patchCalls.push(body.props ?? {});
          const cur = nodes().find((n) => n.id === id) ?? node;
          return { ...cur, props: { ...cur.props, ...(body.props ?? {}) } };
        },
      } as unknown as TrackrClient;

      const edits = createNodeEditActions({
        workspace: ws,
        models: () => [],
        formsByModel: () => ({}),
        nodesById: () => new Map(nodes().map((n) => [n.id, n])),
        nodes,
        allBlocks,
        client: () => fakeClient,
        setNodes: (u) => setNodes(u as (prev: TrackrNode[]) => TrackrNode[]),
        setRawNodes: setNodes,
        setModels: () => {},
        setFormsByModelId: () => {},
        commitBlock: async () => {},
        handleQuickBodyChange: async () => {},
        markLocalMutation: () => {},
        pushHistory: (entry) => {
          historyLabels.push(entry.label);
          historyEntries.push(entry);
        },
        showToast: () => {},
        setGlobalError,
        setNodeSettingsId: () => {},
        setExpandedBlockId: () => {},
        setExpanded: () => {},
        patchFocusedPaneTab: () => {},
        focusedTab: () => null,
        peekNode: () => null,
        bodySaves: {} as NodeEditDeps["bodySaves"],
        saveBody: async () => null,
        refreshPageBlocks: async () => {},
      });

      // Same-tick separate calls (e.g. from legacy single-prop callers) coalesce into ONE PATCH & ONE Undo!
      const p1 = edits.handleQuickPropChange(node, "map_x", 55);
      const p2 = edits.handleQuickPropChange(node, "map_y", 75);
      await Promise.all([p1, p2]);

      expect(patchCalls.length).toBe(1);
      expect(patchCalls[0]).toEqual({ map_x: 55, map_y: 75 });
      expect(historyLabels.length).toBe(1);

      // Undo reverts both fields in ONE PATCH!
      await historyEntries[0].undo();
      expect(patchCalls.length).toBe(2);
      expect(patchCalls[1]).toEqual({ map_x: 10, map_y: 20 });

      // Explicit batched call also sends ONE PATCH & ONE Undo!
      await edits.handleQuickPropsChange(nodes()[0], { map_x: 80, map_y: 90 });
      expect(patchCalls.length).toBe(3);
      expect(patchCalls[2]).toEqual({ map_x: 80, map_y: 90 });
      expect(historyLabels.length).toBe(2);

      // View-only viewer cannot mutate props
      setVaultAccess("viewer");
      flush();
      await edits.handleQuickPropsChange(nodes()[0], { map_x: 1, map_y: 2 });
      expect(patchCalls.length).toBe(3);

      setVaultAccess("");
      flush();
      dispose();
    });
  });

  test("TimelineView numeric milestones have no hardcoded 'WY ' prefix", () => {
    const src = readFileSync(join(WEB_SRC, "TimelineView.tsx"), "utf8");
    expect(src).not.toContain("WY {yr}");
    expect(src).not.toContain("WY {item.start}");
    expect(src).toContain("formatChronoYearLabel");
  });
});

describe("UX-03, UX-04 & UX-14: Mobile z-index layering, LoginScreen autofill, and WCAG AA contrast", () => {
  test("mobile portaled sheets, floating menus, and toast sit strictly above modal/peek backdrops (150)", () => {
    const responsiveCss = readFileSync(join(WEB_SRC, "styles", "09-responsive.css"), "utf8");
    const shellCss = readFileSync(join(WEB_SRC, "styles", "02-shell.css"), "utf8");

    const portalBackdrop = Number(/\.collection-toolbar-portal\s*>\s*\.mobile-sheet-backdrop\s*\{[^}]*z-index:\s*(\d+)/.exec(responsiveCss)?.[1] ?? 0);
    const touchToolbar = Number(/\.touch-format-toolbar\s*\{[^}]*z-index:\s*(\d+)/.exec(responsiveCss)?.[1] ?? 0);
    const slashMenu = Number(/\.slash-menu\.floating,\s*\.wikilink-suggest\.floating\s*\{[^}]*z-index:\s*(\d+)/.exec(responsiveCss)?.[1] ?? 0);
    const modalBackdrop = Number(/\.modal-backdrop,[\s\S]*?\.cmd-backdrop\s*\{[^}]*z-index:\s*(\d+)/.exec(responsiveCss)?.[1] ?? 0);
    const toastPill = Number(/\.toast-pill\s*\{[^}]*z-index:\s*(\d+)/.exec(shellCss)?.[1] ?? 0);

    expect(modalBackdrop).toBe(150);
    expect(touchToolbar).toBeGreaterThan(modalBackdrop);
    expect(slashMenu).toBeGreaterThan(modalBackdrop);
    expect(portalBackdrop).toBeGreaterThan(modalBackdrop);
    expect(toastPill).toBeGreaterThan(portalBackdrop);
  });

  test("index.tsx suppresses password managers only after login resolves to App and skips password/login inputs", () => {
    const src = readFileSync(join(WEB_SRC, "index.tsx"), "utf8");
    expect(src).toContain("if (!login) suppressPasswordManagers(root);");
    expect(src).toContain('type === "password"');
    expect(src).toContain('"current-password"');
    expect(src).toContain('"username"');
  });

  test("all themes meet WCAG AA >= 4.5:1 contrast for --muted against --bg and --surface", () => {
    const css = readFileSync(join(WEB_SRC, "styles", "01-base.css"), "utf8");
    const themes = ["notion", "notion-light", "graphite", "nordic", "rosepine", "paper"];
    for (const theme of themes) {
      const re = new RegExp(`:root\\[data-theme="${theme}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`);
      const m = re.exec(css);
      expect(m).not.toBeNull();
      const block = m![1];
      const bg = /--bg:\s*([^;]+);/.exec(block)?.[1]?.trim() ?? "";
      const surface = /--surface:\s*([^;]+);/.exec(block)?.[1]?.trim() ?? "";
      const muted = /--muted:\s*([^;]+);/.exec(block)?.[1]?.trim() ?? "";
      expect(bg).not.toBe("");
      expect(surface).not.toBe("");
      expect(muted).not.toBe("");

      const vsBg = contrastRatio(muted, bg);
      const vsSurface = contrastRatio(muted, surface);
      expect(vsBg).toBeGreaterThanOrEqual(4.5);
      expect(vsSurface).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("UI polish regressions: built-in view column not deletable, single Vim status bar on desktop, crisp toast centering", () => {
    const propsPopover = readFileSync(join(WEB_SRC, "collection", "PropertiesPopover.tsx"), "utf8");
    const triageKeys = readFileSync(join(WEB_SRC, "collection", "triageKeys.ts"), "utf8");
    const pageCss = readFileSync(join(WEB_SRC, "styles", "04-page.css"), "utf8");
    const shellCss = readFileSync(join(WEB_SRC, "styles", "02-shell.css"), "utf8");

    // 1. Built-in "view" column is excluded alongside "page" and "collection"
    expect(propsPopover).toContain('c === "page" || c === "collection" || c === "view"');
    expect(triageKeys).toContain('col !== "page" && col !== "collection" && col !== "view"');

    // 2. PageBody's .vim-bottom-bar is hidden on desktop non-Zen where StatusBar is visible
    expect(pageCss).toMatch(/@media\s*\(min-width:\s*761px\)\s*\{[\s\S]*?\.shell:not\(\.zen-mode\)\s+\.vim-bottom-bar:not\(\.inline-vim-bar\)\s*\{[^}]*display:\s*none;/);

    // 3. Floating text overlays avoid subpixel translate(-50%) / translateX(-50%) / translateY(-50%) blur
    const blocksCss = readFileSync(join(WEB_SRC, "styles", "05-blocks.css"), "utf8");
    const canvasCss = readFileSync(join(WEB_SRC, "styles", "06-canvas.css"), "utf8");
    const controlsCss = readFileSync(join(WEB_SRC, "styles", "03-collections-controls.css"), "utf8");
    const chronicleCss = readFileSync(join(WEB_SRC, "styles", "03-collections-chronicle.css"), "utf8");
    const ruleBody = (css: string, selector: string) =>
      new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";

    for (const [css, sel] of [
      [shellCss, ".toast-pill"],
      [pageCss, ".vim-ex-line"],
      [pageCss, ".editor-selection-bar"],
      [pageCss, ".page-cover-reposition-hint"],
      [blocksCss, ".drag-extract-dock"],
      [blocksCss, ".cm-md-image-size-badge"],
      [blocksCss, ".notion-col-divider-badge"],
      [canvasCss, ".cd-dock"],
      [canvasCss, ".cd-dock-popover"],
      [canvasCss, ".cd-bar-popover"],
      [canvasCss, ".cd-selection-bar"],
      [canvasCss, ".cd-empty-hint"],
      [controlsCss, ".table-row-actions"],
    ] as const) {
      const body = ruleBody(css, sel);
      expect(body).not.toBe("");
      expect(body).not.toMatch(/translate[XY]?\([^)]*-50%/);
    }
    expect(ruleBody(chronicleCss, ".chr-card")).not.toContain("will-change");
  });
});
