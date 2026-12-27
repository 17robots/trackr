import { encodeFlatDcf, parseFlatDcf } from "../../src/api";
import { assert } from "../e2eHarness";
import type { E2eFullCtx } from "./helpers";

export async function runCoreWorkspaceSuite(ctx: E2eFullCtx) {
  const {
    cdp,
    baseUrl,
    fixture,
    wsPath,
    api,
    post,
    listNodes,
    patchBlockConfig,
    ensureWorldTemplates,
    resetBrowserState,
    openPage,
    test,
  } = ctx;

  await test("1. Single-binary UI loads cleanly with zero errors", async () => {
    const state = await cdp.eval(`(async () => {
      for (let i = 0; i < 40; i++) {
        const title = document.querySelector('.page-header[data-view="text"] .page-title-input')?.value;
        if (title) return { title, tabs: document.querySelectorAll('.ws-tab').length };
        await new Promise(r => setTimeout(r, 100));
      }
      return { title: null, tabs: 0 };
    })()`);
    assert(state.title === "E2E Hub", `Expected E2E Hub, got ${JSON.stringify(state)}`);
    assert(state.tabs === 1, `Expected 1 tab, got ${state.tabs}`);
    assert(cdp.errors.length === 0, `Unexpected browser errors: ${cdp.errors.join("; ")}`);

    // Single-request bootstrap endpoint returns full workspace state and honors ?include_bodies=0.
    const boot = (await api("GET", `/api/v1/bootstrap?ws=${fixture.wsId}&include_bodies=auto`)) as {
      workspace_id: number;
      bodies_included: boolean;
      nodes: { id: number; body_md: string; body_omitted?: boolean }[];
      blocks: unknown[];
      models: unknown[];
      event_seq: number;
    };
    assert(boot.workspace_id === fixture.wsId && boot.bodies_included === true && boot.nodes.length > 0 && boot.blocks.length > 0 && typeof boot.event_seq === "number", `bootstrap auto failed: ${JSON.stringify({ ws: boot.workspace_id, nodes: boot.nodes.length, blocks: boot.blocks.length, seq: boot.event_seq })}`);
    const slim = (await api("GET", `/api/v1/bootstrap?ws=${fixture.wsId}&include_bodies=0`)) as {
      bodies_included: boolean;
      nodes: { id: number; body_md: string; body_omitted?: boolean }[];
    };
    assert(slim.bodies_included === false && slim.nodes.every((n) => n.body_md === "" && n.body_omitted === true), `bootstrap include_bodies=0 should omit bodies cleanly`);
  });

  await test("2. Hub page shortcuts (⋯ menu click/Esc, Ctrl+, Settings Esc)", async () => {
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      document.querySelector('.page-menu-anchor button')?.click();
      await sleep(60);
      const menuOpen = Boolean(document.querySelector('.page-menu-popover'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(60);
      const menuClosedEsc = !document.querySelector('.page-menu-popover');

      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(260);
      const settingsOpen = Boolean(document.querySelector('.csettings-shell'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(120);
      const settingsClosed = !document.querySelector('.csettings-shell');
      return { menuOpen, menuClosedEsc, settingsOpen, settingsClosed };
    })()`);
    assert(res.menuOpen && res.menuClosedEsc, `Page ⋯ menu failed: ${JSON.stringify(res)}`);
    assert(res.settingsOpen && res.settingsClosed, `Ctrl+, / Esc failed: ${JSON.stringify(res)}`);
  });

  await test("3. Embedded collection inside CodeMirror Page takes focus & steps rows with j/k", async () => {
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // Open E2E World via Quick Open (Ctrl+O)
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(220);
      const input = document.querySelector('.cmd-input');
      if (input) {
        input.value = 'E2E World';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(120);
        const hit = Array.from(document.querySelectorAll('.cmd-item')).find(
          el => el.querySelector('.cmd-item-label')?.textContent?.trim() === 'E2E World'
        );
        if (hit) hit.click();
        else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      await sleep(450);
      const pageTitle = document.querySelector('.page-title-input')?.value || null;
      // Expand embedded collection if collapsed
      const toggle = document.querySelector('.cm-embed-slot .doc-embed-toggle, .cm-embed-slot button');
      if (toggle && toggle.textContent?.includes('▸')) {
        toggle.click();
        await sleep(250);
      }
      const firstRow = document.querySelector('.cm-embed-slot .base-wrap tbody tr');
      firstRow?.click();
      await sleep(80);
      const activeInBase = Boolean(document.activeElement?.closest?.('.base-wrap'));
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }));
      await sleep(50);
      const r1 = document.querySelector('.base-wrap tr.row-focused')?.textContent?.trim() || '';
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }));
      await sleep(50);
      const r2 = document.querySelector('.base-wrap tr.row-focused')?.textContent?.trim() || '';
      return { pageTitle, activeInBase, r1, r2 };
    })()`);
    assert(res.pageTitle === "E2E World", `Expected E2E World page, got ${JSON.stringify(res)}`);
    assert(res.activeInBase, "Clicking embedded collection row failed to focus .base-wrap");
    assert(res.r1 !== res.r2 && res.r2.includes("Gamma"), `j/k row stepping failed: ${JSON.stringify(res)}`);
  });

  await test("4. Page ⋯ menu opens & closes on Esc; Alt+Shift+L no longer switches the view", async () => {
    await openPage(fixture.pageId);
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      document.querySelector('.page-menu-anchor button')?.click();
      await sleep(60);
      const open = Boolean(document.querySelector('.page-menu-popover'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(60);
      const closed = !document.querySelector('.page-menu-popover');

      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'L', code: 'KeyL', altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      await sleep(260);
      const stillText = document.querySelector('.page-header[data-view="text"] .page-title-input')?.value || null;
      return { open, closed, stillText };
    })()`);
    assert(res.open && res.closed, `Page ⋯ menu failed: ${JSON.stringify(res)}`);
    assert(res.stillText === "E2E World", `Alt+Shift+L changed the view: ${JSON.stringify(res)}`);
  });

  await test("5. Tab lifecycle (Alt+T blank tab, Alt+[/] switch, Alt+W closes to blank tab)", async () => {
    await openPage(fixture.pageId);
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const count0 = document.querySelectorAll('.ws-tab').length;
      // Open new blank tab with Alt+T
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', altKey: true, bubbles: true, cancelable: true }));
      await sleep(100);
      const count1 = document.querySelectorAll('.ws-tab').length;
      const onEmpty = Boolean(document.querySelector('.empty-tab-view'));
      // Cycle back to previous tab with Alt+[
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '[', code: 'BracketLeft', altKey: true, bubbles: true, cancelable: true }));
      await sleep(100);
      const backOnPage = Boolean(document.querySelector('.page-title-input'));
      // Close both tabs with Alt+W -> last close opens blank tab
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', altKey: true, bubbles: true, cancelable: true }));
      await sleep(80);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', altKey: true, bubbles: true, cancelable: true }));
      await sleep(100);
      const finalCount = document.querySelectorAll('.ws-tab').length;
      const finalEmpty = Boolean(document.querySelector('.empty-tab-view'));
      return { count0, count1, onEmpty, backOnPage, finalCount, finalEmpty };
    })()`);
    assert(res.count1 === res.count0 + 1 && res.onEmpty, `Alt+T failed: ${JSON.stringify(res)}`);
    assert(res.backOnPage, `Alt+[ failed: ${JSON.stringify(res)}`);
    assert(res.finalCount === 1 && res.finalEmpty, `Closing last tab should open blank tab: ${JSON.stringify(res)}`);
  });

  await test("6. Split View hides split tab from tab bar, Alt+\\ switches pane focus, reload persists tabs", async () => {
    // Start from a blank tab, with E2E World in Recent
    await openPage(fixture.pageId);
    await cdp.eval(`(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', altKey: true, bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 150));
    })()`);
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // Open E2E Hub from the blank tab's Containers list
      const hubBtn = Array.from(document.querySelectorAll('.empty-tab-link')).find(b => b.textContent?.includes('E2E Hub'));
      hubBtn?.click();
      await sleep(200);
      const tabsBeforeSplit = document.querySelectorAll('.ws-tab').length;
      // Open split with Alt+S
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', altKey: true, bubbles: true, cancelable: true }));
      await sleep(150);
      const tabsDuringSplit = document.querySelectorAll('.ws-tab').length;
      const splitActive1 = document.querySelector('.canvas-split-pane')?.classList.contains('pane-active');
      // Jump focus to left pane with Alt+Backslash
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '\\\\', code: 'Backslash', altKey: true, bubbles: true, cancelable: true }));
      await sleep(80);
      const primaryClass1 = document.querySelector('.canvas-primary-pane')?.className || '';
      const splitClass1 = document.querySelector('.canvas-split-pane')?.className || '';
      const primaryActive = primaryClass1.includes('pane-active');
      // Jump back to right pane with Alt+Backslash and open E2E World
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '\\\\', code: 'Backslash', altKey: true, bubbles: true, cancelable: true }));
      await sleep(80);
      const primaryClass2 = document.querySelector('.canvas-primary-pane')?.className || '';
      const splitClass2 = document.querySelector('.canvas-split-pane')?.className || '';
      const splitActive2 = splitClass2.includes('pane-active');
      // Open E2E World from split pane's EmptyTabView Recent/Quick Open
      const ergBtn = Array.from(document.querySelectorAll('.canvas-split-pane .empty-tab-link')).find(b => b.textContent?.includes('E2E World'));
      ergBtn?.click();
      await sleep(250);
      const splitHasPage = Boolean(document.querySelector('.canvas-split-pane .page-title-input'));
      return { tabsBeforeSplit, tabsDuringSplit, splitActive1, primaryActive, splitActive2, splitHasPage, primaryClass1, splitClass1, primaryClass2, splitClass2 };
    })()`);
    assert(res.tabsBeforeSplit === 1 && res.tabsDuringSplit === 1, `Split tab leaked into tab bar: ${JSON.stringify(res)}`);
    assert(res.splitActive1 && res.primaryActive && res.splitActive2, `Alt+\\ pane focus failed: ${JSON.stringify(res)}`);
    assert(res.splitHasPage, `Split pane did not open E2E World: ${JSON.stringify(res)}`);

    // Reload page and confirm persisted tabs & split pane survive!
    await cdp.navigate(baseUrl);
    const afterReload = await cdp.eval(`(async () => {
      for (let i = 0; i < 40; i++) {
        if (document.querySelector('.canvas-split-pane')) break;
        await new Promise(r => setTimeout(r, 100));
      }
      return {
        tabs: document.querySelectorAll('.ws-tab').length,
        hasSplit: Boolean(document.querySelector('.canvas-split-pane')),
        splitTitle: document.querySelector('.split-pane-title')?.textContent?.trim() || null,
      };
    })()`);
    assert(afterReload.tabs === 1 && afterReload.hasSplit && afterReload.splitTitle === "E2E World", `Persisted split failed on reload: ${JSON.stringify(afterReload)}`);

    // Close split pane via Alt+W while focused in split
    const closedSplit = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '\\\\', code: 'Backslash', altKey: true, bubbles: true, cancelable: true }));
      await sleep(80);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', altKey: true, bubbles: true, cancelable: true }));
      await sleep(100);
      return { hasSplit: Boolean(document.querySelector('.canvas-split-pane')), tabs: document.querySelectorAll('.ws-tab').length };
    })()`);
    assert(!closedSplit.hasSplit && closedSplit.tabs === 1, `Alt+W in split failed: ${JSON.stringify(closedSplit)}`);
  });

  await test("7. Full-pane Knowledge Graph (Ctrl+Shift+G) & Vault Health open and close via Esc", async () => {
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'G', code: 'KeyG', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      await sleep(300);
      const graphOpen = Boolean(document.querySelector('.graph-view'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(150);
      const graphClosed = !document.querySelector('.graph-view');

      // Open Vault Health via Command Palette (Ctrl+P)
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(220);
      const input = document.querySelector('.cmd-input');
      if (input) {
        input.value = 'Vault Health';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      await sleep(300);
      const healthOpen = Boolean(document.querySelector('.health-view'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(150);
      const healthClosed = !document.querySelector('.health-view');
      return { graphOpen, graphClosed, healthOpen, healthClosed };
    })()`);
    assert(res.graphOpen && res.graphClosed, `Graph view failed: ${JSON.stringify(res)}`);
    assert(res.healthOpen && res.healthClosed, `Vault Health view failed: ${JSON.stringify(res)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("8. Revamped Ctrl+P MRU top command, Ctrl+O filter pills & fuzzy highlight, Ctrl+J Page-first & templates", async () => {
    // Make Vault Health the last command run from Ctrl+P
    await openPage(fixture.pageId);
    await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(220);
      const input = document.querySelector('.cmd-input');
      input.value = 'Vault Health';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(100);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await sleep(300);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(150);
    })()`);
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // 1) Ctrl+P should have Vault Health (last command, run above) pinned at index 0 with "Last used"
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(160);
      const topCmdLabel = document.querySelector('.cmd-results .cmd-item .cmd-item-label')?.textContent?.trim() || '';
      const topCmdBadge = document.querySelector('.cmd-results .cmd-item .cmd-item-badge.recent')?.textContent?.trim() || '';
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(80);

      // 2) Ctrl+O should show scope filter pills and fuzzy match "ewrld" -> "E2E World" with <mark class="cmd-match">
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(160);
      const filterCount = document.querySelectorAll('.cmd-filter-pill').length;
      const openInput = document.querySelector('.cmd-input');
      if (openInput) {
        openInput.value = 'e2ew';
        openInput.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
      }
      const firstFuzzyLabel = document.querySelector('.cmd-results .cmd-item .cmd-item-label')?.textContent?.trim() || '';
      const hasHighlight = Boolean(document.querySelector('.cmd-results .cmd-item mark.cmd-match'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(80);

      // 3) Ctrl+J should show the Text/Layout/Canvas/Collection view picker, Template picker, and allow saving a template
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(220);
      const viewTabs = document.querySelectorAll('.qc-view-tab').length;
      // The one template picker, beside the button that saves the draft as a template.
      const tplPicker = document.querySelector('.qc-tpl-wrap select.template-picker');
      const hasSaveTplBtn = Boolean(tplPicker) && Array.from(document.querySelectorAll('.qc-tpl-action-btn')).some(
        b => b.title?.includes('Save')
      );
      // Save current draft as a new template
      const qcTitle = document.querySelector('.qc-title-input');
      if (qcTitle) {
        qcTitle.value = 'E2E Scene Template';
        qcTitle.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const qcBody = document.querySelector('.qc-body-input');
      if (qcBody) {
        qcBody.value = '## Scene Beat\\n\\n- Goal';
        qcBody.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await sleep(60);
      const saveBtn = document.querySelector('.qc-tpl-action-btn');
      saveBtn?.click();
      await sleep(240);
      const picked = document.querySelector('.qc-tpl-wrap select.template-picker');
      const activeTplName = picked?.selectedOptions?.[0]?.dataset.name || '';
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(80);

      return { topCmdLabel, topCmdBadge, filterCount, firstFuzzyLabel, hasHighlight, viewTabs, hasSaveTplBtn, activeTplName };
    })()`);
    assert(
      res.topCmdLabel.includes("Vault Health") && res.topCmdBadge === "Last used",
      `Expected last command at top of Ctrl+P, got ${JSON.stringify(res)}`,
    );
    assert(
      res.filterCount === 4 && res.firstFuzzyLabel === "E2E World" && res.hasHighlight,
      `Revamped Ctrl+O failed: ${JSON.stringify(res)}`,
    );
    assert(
      res.viewTabs === 3 && res.hasSaveTplBtn && res.activeTplName === "E2E Scene Template",
      `Revamped Ctrl+J & template save failed: ${JSON.stringify(res)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("9. Friction reducers: document.title & #node hash sync, Alt+Shift+T reopen tab, tab context menu, sidebar filter", async () => {
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // Open E2E World via Quick Open so we have a real page tab
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(140);
      const input = document.querySelector('.cmd-input');
      if (input) {
        input.value = 'E2E World';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(80);
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      await sleep(260);
      const docTitle = document.title;
      const hashBefore = window.location.hash;

      // Right-click active tab opens tab context menu, Escape closes it
      const activeTab = document.querySelector('.ws-tab.active');
      activeTab?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 30 }));
      await sleep(80);
      const ctxOpen = Boolean(document.querySelector('.tab-context-menu'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(60);
      const ctxClosed = !document.querySelector('.tab-context-menu');

      // Close active tab with Alt+W (lands on blank tab), then Alt+Shift+T reopens E2E World!
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', altKey: true, bubbles: true, cancelable: true }));
      await sleep(120);
      const onEmptyAfterClose = Boolean(document.querySelector('.empty-tab-view'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'T', code: 'KeyT', altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      await sleep(220);
      const reopenedTitle = document.querySelector('.page-title-input')?.value || '';

      // Sidebar filter narrows matching pages and clears on Escape
      const filterEl = document.querySelector('.sidebar-filter-input');
      let filteredHits = 0;
      let clearedVal = 'not-cleared';
      if (filterEl) {
        filterEl.value = 'Alpha';
        filterEl.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        filteredHits = Array.from(document.querySelectorAll('.sidebar .tree-label')).filter(
          el => el.textContent?.includes('Alpha')
        ).length;
        filterEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await sleep(60);
        clearedVal = filterEl.value;
      }

      return { docTitle, hashBefore, ctxOpen, ctxClosed, onEmptyAfterClose, reopenedTitle, filteredHits, clearedVal };
    })()`);
    assert(
      res.docTitle.includes("E2E World") && /^#node\/\d+$/.test(res.hashBefore),
      `Title/hash sync failed: ${JSON.stringify(res)}`,
    );
    assert(res.ctxOpen && res.ctxClosed, `Tab context menu failed: ${JSON.stringify(res)}`);
    assert(
      res.onEmptyAfterClose && res.reopenedTitle === "E2E World",
      `Alt+Shift+T reopen closed tab failed: ${JSON.stringify(res)}`,
    );
    assert(
      res.filteredHits >= 1 && res.clearedVal === "",
      `Sidebar quick filter failed: ${JSON.stringify(res)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("10. In-Page Find & Replace (Ctrl+H) highlights matches & Esc returns cleanly; Rename auto-updates wikilinks", async () => {
    await openPage(fixture.pageId);
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // We are on E2E World page from test 9. Focus CodeMirror editor and open Find & Replace (Ctrl+H)
      const cm = document.querySelector('.obsidian-cm-host .cm-content');
      cm?.focus();
      await sleep(60);
      cm?.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', code: 'KeyH', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(120);
      const findBarOpen = Boolean(document.querySelector('.editor-find-bar'));
      const findInput = document.querySelector('.editor-find-bar .editor-find-input');
      if (findInput) {
        findInput.value = 'E2E';
        findInput.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
      }
      const matchCountText = document.querySelector('.editor-find-count')?.textContent?.trim() || '';
      const highlightCount = document.querySelectorAll('.cm-find-match').length;

      // Press Escape inside Find input -> closes find bar AND keeps us on E2E World page!
      findInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(100);
      const findBarClosed = !document.querySelector('.editor-find-bar');
      const stillOnPage = document.querySelector('.page-title-input')?.value === 'E2E World';

      return { findBarOpen, matchCountText, highlightCount, findBarClosed, stillOnPage };
    })()`);
    assert(
      res.findBarOpen && res.matchCountText.includes("/") && res.highlightCount >= 1,
      `In-page Find & Replace failed: ${JSON.stringify(res)}`,
    );
    assert(
      res.findBarClosed && res.stillOnPage,
      `Esc from Find bar should close bar without leaving page: ${JSON.stringify(res)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("11. Universal Vim Mode is on in the page a peek opens, persists on this device (not in the vault) across reload, and the peek hides internal props", async () => {
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // Toggle Standard -> Vim Mode in Trackr Settings (Ctrl+Shift+,); it is kept on this device
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      await sleep(180);
      Array.from(document.querySelectorAll('.modal button')).find(b => b.textContent?.trim() === 'Standard')?.click();
      await sleep(80);
      Array.from(document.querySelectorAll('.modal button')).find(b => b.textContent?.includes('Vim Mode'))?.click();
      await sleep(160);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(100);

      // Open Alpha via Ctrl+O, then switch to Card Peek mode ('1')
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(140);
      const inp = document.querySelector('.cmd-input');
      if (inp) {
        inp.value = 'Alpha';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(80);
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      await sleep(320);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', bubbles: true, cancelable: true }));
      await sleep(320);

      const hasPeek = Boolean(document.querySelector('.peek-panel'));
      // The peek previews the text read-only; the editor (and Vim) is on the full page.
      const peekHasEditor = Boolean(document.querySelector('.peek-panel .cm-editor'));
      const propKeys = Array.from(document.querySelectorAll('.peek-panel .page-prop-key')).map(el => el.textContent?.trim() || '');
      const hasUnderscoreProp = propKeys.some(k => k.startsWith('_'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && document.querySelector('.peek-panel'); i++) await sleep(100);
      for (let i = 0; i < 30 && !document.querySelector('.node-page-shell .cm-fat-cursor'); i++) await sleep(100);
      const peekClosed = !document.querySelector('.peek-panel');
      const openedAlpha = document.querySelector('.node-page-shell .page-title-input')?.value === 'Alpha';
      const hasFatCursor = Boolean(document.querySelector('.node-page-shell .cm-fat-cursor'));
      const vimBar = document.querySelector('.node-page-shell .vim-bottom-bar')?.textContent?.trim() || '';

      return { hasPeek, peekHasEditor, peekClosed, openedAlpha, hasFatCursor, vimBar, hasUnderscoreProp };
    })()`);
    assert(
      res.hasPeek && !res.peekHasEditor && res.peekClosed && res.openedAlpha && res.hasFatCursor && res.vimBar.includes("NORMAL"),
      `Vim Mode on the page opened from a peek failed: ${JSON.stringify(res)}`,
    );
    assert(!res.hasUnderscoreProp, `Internal _* property leaked into visible props: ${JSON.stringify(res)}`);

    // Vim mode is a device preference: the vault's shared settings never hold it.
    const metaAfter = (await (await fetch(`${baseUrl}/api/v1/meta`)).json()) as {
      workspaces: { settings_dcf?: string }[];
    };
    const savedDcf = metaAfter.workspaces[0]?.settings_dcf || "";
    assert(
      !savedDcf.includes("vim_mode"),
      `Vim mode should stay on the device, not in the vault: ${JSON.stringify(savedDcf)}`,
    );

    await cdp.send("Page.reload", { ignoreCache: true });
    await Bun.sleep(600);
    const persisted = await cdp.eval(`(async () => {
      for (let i = 0; i < 40 && !document.querySelector('.cm-editor'); i++) {
        await new Promise(r => setTimeout(r, 100));
      }
      return localStorage.getItem('trackr_vim_mode');
    })()`);
    assert(persisted === "1", `Expected vim mode to persist on this device, got ${persisted}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("12. Single-row Peek topbar (⤢ expand), unified clickable select pills, compact full-page mode pill, and persisted props collapse", async () => {
    // Seed a Task item with a select property ("status") so we can exercise the unified select pill picker
    const nodesResp = (await (await fetch(`${baseUrl}/api/v1/workspaces/1/nodes`)).json()) as {
      nodes: { id: number; title: string; kind: string; models: string[] }[];
    };
    const taskNode = nodesResp.nodes.find((n) => n.models?.includes("Task") || n.title.includes("Alpha"));
    assert(Boolean(taskNode), "Expected a seeded node for Test 12");

    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // Open seeded node via Ctrl+O
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(160);
      const inp = document.querySelector('.cmd-input');
      if (inp) {
        inp.value = ${JSON.stringify(taskNode!.title)};
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      await sleep(320);

      // Full page should use compact single editor-mode dropdown button (not 3-button doc-mode-pills in toolbar)
      const fullToolbarModePills = document.querySelectorAll('.page-header-bar .doc-mode-pills').length;
      const fullCompactModeBtn = document.querySelector('.page-header-bar .note-mode-anchor button')?.textContent?.trim() || '';

      // Switch to Peek Card ('1')
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', bubbles: true, cancelable: true }));
      await sleep(280);

      const peekToolbar = document.querySelector('.peek-panel .page-header-bar');
      const peekHeight = peekToolbar ? Math.round(peekToolbar.getBoundingClientRect().height) : 999;
      const peekHasOldModePills = Boolean(document.querySelector('.peek-panel .page-header-bar .doc-mode-pills'));
      const peekExpandBtn = document.querySelector('.peek-panel .peek-expand-btn');
      const nativeSelectCount = document.querySelectorAll('.peek-panel .page-props-rows select').length;
      const pickerTrigger = document.querySelector('.peek-panel .page-props-rows .prop-picker-trigger');

      // Exercise unified select pill popover if a select field is present
      let selectUpdated = true;
      if (pickerTrigger) {
        pickerTrigger.click();
        await sleep(100);
        const choices = Array.from(document.querySelectorAll('.peek-panel .prop-picker-popover .popover-item'));
        selectUpdated = choices.length > 0;
        if (choices[0]) choices[0].click();
        await sleep(120);
      }

      // Collapse properties and verify persistence in localStorage
      const propsToggle = document.querySelector('.peek-panel .page-props-toggle');
      if (propsToggle) propsToggle.click();
      await sleep(100);
      const collapsedStored = localStorage.getItem('trackr.propsCollapsed.v1');
      // Restore expanded state
      if (propsToggle) propsToggle.click();
      await sleep(80);
      const expandedStored = localStorage.getItem('trackr.propsCollapsed.v1');

      // Toggle Width: Standard -> Full in Peek Card ⋯ menu and confirm panel widens + persists to Full Page
      const moreBtn = document.querySelector('.peek-panel .page-menu-anchor button');
      moreBtn?.click();
      await sleep(100);
      const fullWidthPill = Array.from(document.querySelectorAll('.peek-panel .page-menu-popover .ghost-pill')).find(b => b.textContent?.trim() === 'Full');
      fullWidthPill?.click();
      await sleep(160);
      const peekIsFullWidth = Boolean(document.querySelector('.peek-panel.full-width'));
      // Close ⋯ menu before pressing Ctrl+Enter
      moreBtn?.click();
      await sleep(80);

      // Ctrl+Enter in the peek opens the full page (the peek has no editor of its own)
      const peekHasEditor = Boolean(document.querySelector('.peek-panel .cm-content'));
      const peekPanel = document.querySelector('.peek-panel');
      if (peekPanel instanceof HTMLElement) peekPanel.focus();
      (peekPanel || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(220);
      const peekClosedAfterCtrlEnter = !document.querySelector('.peek-panel');
      const fullPageOpenAfterCtrlEnter = Boolean(document.querySelector('.node-page-shell'));
      const fullPageIsFullWidth = Boolean(document.querySelector('.node-page-inner.full-width'));

      // Pressing Shift+W on Full Page toggles Full -> Standard width without closing the tab!
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'W', code: 'KeyW', shiftKey: true, bubbles: true, cancelable: true }));
      await sleep(140);
      const shiftWToggledBackToStandard = !document.querySelector('.node-page-inner.full-width') && Boolean(document.querySelector('.node-page-shell'));

      return {
        fullToolbarModePills,
        fullCompactModeBtn,
        peekHeight,
        peekHasOldModePills,
        hasExpandBtn: Boolean(peekExpandBtn),
        nativeSelectCount,
        selectUpdated,
        collapsedStored,
        expandedStored,
        peekIsFullWidth,
        peekHasEditor,
        peekClosedAfterCtrlEnter,
        fullPageOpenAfterCtrlEnter,
        fullPageIsFullWidth,
        shiftWToggledBackToStandard,
      };
    })()`);

    assert(
      res.fullToolbarModePills === 0 && res.fullCompactModeBtn.startsWith("Live"),
      `Full page toolbar should show compact Live ▾ button: ${JSON.stringify(res)}`,
    );
    assert(
      res.hasExpandBtn && !res.peekHasOldModePills && res.peekHeight <= 52,
      `Peek toolbar should stay single-row with ⤢ expand button: ${JSON.stringify(res)}`,
    );
    assert(
      res.nativeSelectCount === 0 && res.selectUpdated,
      `Properties should use unified clickable pill pickers (no native <select>): ${JSON.stringify(res)}`,
    );
    assert(
      res.collapsedStored === "1" && res.expandedStored === "0",
      `Props collapse state should persist in localStorage: ${JSON.stringify(res)}`,
    );
    assert(
      res.peekIsFullWidth && res.fullPageIsFullWidth && res.shiftWToggledBackToStandard,
      `Width: Standard / Full toggle and Shift+W shortcut should work on both Peek Card and Full Page: ${JSON.stringify(res)}`,
    );
    assert(
      !res.peekHasEditor && res.peekClosedAfterCtrlEnter && res.fullPageOpenAfterCtrlEnter,
      `Pressing Ctrl+Enter in the peek should open the full page: ${JSON.stringify(res)}`,
    );

    // Verify Collection-level "Page width: Full" applies to entries in that collection automatically
    const colWidthRes = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // Open E2E World (which owns the e2e_col collection containing Alpha/Beta/Gamma) and switch to Layout view (Alt+Shift+L)
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(160);
      const inp = document.querySelector('.cmd-input');
      if (inp) {
        inp.value = 'E2E World';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      await sleep(320);
      // Switch E2E World to Layout view so collection block ⋯ menu is visible
      if (!document.querySelector('.base-wrap .block-dots-btn')) {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'L', code: 'KeyL', altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
        await sleep(300);
      }
      const dotsBtn = document.querySelector('.base-wrap .block-dots-btn');
      dotsBtn?.click();
      await sleep(140);
      // Second .doc-mode-pills inside BlockContextMenu is "Page width: Standard | Full"
      const pillGroups = Array.from(document.querySelectorAll('.block-context-menu .doc-mode-pills'));
      const widthGroup = pillGroups[1];
      const fullWidthBtn = widthGroup
        ? Array.from(widthGroup.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Full')
        : null;
      fullWidthBtn?.click();
      await sleep(220);
      // Close block menu and open "Beta" (which has no per-item full_width override) via Ctrl+O
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(100);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(160);
      const inp2 = document.querySelector('.cmd-input');
      if (inp2) {
        inp2.value = 'Beta';
        inp2.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        inp2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      await sleep(320);
      const inheritedFullPage = Boolean(document.querySelector('.node-page-inner.full-width'));
      // Switch Beta to Peek Card ('1') -> should also inherit Full width from collection!
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', bubbles: true, cancelable: true }));
      await sleep(240);
      const inheritedPeekCard = Boolean(document.querySelector('.peek-panel.full-width'));
      // Focus a background collection element behind the peek card and press Escape -> Peek Card MUST still close!
      const bgWrap = document.querySelector('.base-wrap');
      if (bgWrap instanceof HTMLElement) {
        bgWrap.setAttribute('tabindex', '-1');
        bgWrap.focus();
      }
      const targetForEsc = document.activeElement || document.body;
      targetForEsc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      await sleep(160);
      const peekClosedOnEsc = !document.querySelector('.peek-panel');
      return {
        hasDots: Boolean(dotsBtn),
        clickedColFullWidth: Boolean(fullWidthBtn),
        inheritedFullWidth: inheritedFullPage && inheritedPeekCard,
        inheritedFullPage,
        inheritedPeekCard,
        peekClosedOnEsc,
      };
    })()`);
    assert(
      colWidthRes.clickedColFullWidth && colWidthRes.inheritedFullWidth && colWidthRes.peekClosedOnEsc,
      `Collection-level Page width: Full & Esc closing Peek Card failed: ${JSON.stringify(colWidthRes)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("13. Hub page text (i): the body is always there, Esc leaves it in place, and opening a new line survives autosave without reverting", async () => {
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // Navigate to E2E Hub container
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(160);
      const inp = document.querySelector('.cmd-input');
      if (inp) {
        inp.value = 'E2E Hub';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      await sleep(320);

      // The text editor is always there, with its placeholder, before anything is typed.
      const shownBeforeI = Boolean(document.querySelector('.node-page-shell .page-body .cm-editor'));
      const placeholder = document.querySelector('.node-page-shell .page-body .cm-placeholder')?.textContent || '';
      const noAddButton = !Array.from(document.querySelectorAll('button')).some(b => /Add page text/.test(b.textContent || ''));
      // i puts the cursor in it in Insert mode; Esc back to Normal, then Esc again leaves it.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', code: 'KeyI', bubbles: true, cancelable: true }));
      await sleep(220);
      const openedByI = Boolean(document.activeElement?.closest('.page-body'));
      for (let i = 0; i < 2 && document.activeElement?.closest('.page-body'); i++) {
        const escTarget = document.activeElement || document.body;
        escTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
        await sleep(180);
      }
      const leftOnEsc = !document.activeElement?.closest('.page-body');
      const stillShownAfterEsc = Boolean(document.querySelector('.node-page-shell .page-body .cm-editor'));

      // Re-open with i, straight into Insert mode
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', code: 'KeyI', bubbles: true, cancelable: true }));
      await sleep(240);
      return { shownBeforeI, placeholder, noAddButton, openedByI, leftOnEsc, stillShownAfterEsc };
    })()`);
    assert(
      res.shownBeforeI && res.noAddButton,
      `A hub page should always show its text editor: ${JSON.stringify(res)}`,
    );
    assert(
      res.openedByI && res.leftOnEsc && res.stillShownAfterEsc,
      `i should edit the text and Esc leave it in place: ${JSON.stringify(res)}`,
    );

    // Real CDP keyboard input: type text, press Enter to open a new line
    await cdp.send("Input.insertText", { text: "Overview" });
    await Bun.sleep(40);
    const fatBeforeEnter = await cdp.eval(`Boolean(document.querySelector('.page-body .cm-fat-cursor'))`);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await Bun.sleep(100);
    const fatRightAfterEnter = await cdp.eval(`Boolean(document.querySelector('.page-body .cm-fat-cursor'))`);
    // Wait past 600ms autosave debounce and verify the opened newline is NOT undone AND Vim stays in INSERT mode!
    await Bun.sleep(800);
    const afterSave = await cdp.eval(`(() => ({
      stillOpenAfterAutosave: Boolean(document.activeElement?.closest('.page-body')),
      lineCountAfterAutosave: document.querySelectorAll('.page-body .cm-line').length,
      fatAfterAutosave: Boolean(document.querySelector('.page-body .cm-fat-cursor')),
    }))()`);
    assert(
      afterSave.stillOpenAfterAutosave && afterSave.lineCountAfterAutosave >= 2,
      `Container notes autosave undid opened newline: ${JSON.stringify({ fatBeforeEnter, fatRightAfterEnter, ...afterSave })}`,
    );
    assert(
      !fatBeforeEnter && !fatRightAfterEnter && !afterSave.fatAfterAutosave,
      `Hitting Enter in Insert mode unexpectedly reverted to Vim Normal mode: ${JSON.stringify({ fatBeforeEnter, fatRightAfterEnter, ...afterSave })}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("14. Inline '/' collection filter opens top match on Enter, Peek Card auto-focuses, and internal columns stay hidden", async () => {
    // Articles lives in E2E World's text and opens its items in a Peek Card
    await openPage(fixture.pageId);
    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // Open E2E World (its Articles collection holds Alpha, Beta, Gamma)
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(160);
      const inp = document.querySelector('.cmd-input');
      if (inp) {
        inp.value = 'E2E World';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      await sleep(320);

      // Verify no internal _* column headers leaked into table
      const headers = Array.from(document.querySelectorAll('.base-wrap table thead th')).map(th => th.textContent?.trim().toLowerCase() || '');
      const hasLeakedCol = headers.some(h => h.startsWith('_') || h.includes('source_format'));

      // Focus collection, press '/' to open inline quick filter, filter for "Gamma", press Enter -> opens Gamma in Peek Card
      const baseWrap = document.querySelector('.base-wrap');
      if (baseWrap instanceof HTMLElement) {
        baseWrap.focus();
        baseWrap.dispatchEvent(new KeyboardEvent('keydown', { key: '/', code: 'Slash', bubbles: true, cancelable: true }));
      }
      await sleep(140);
      const searchInp = document.querySelector('.base-inline-search input');
      let filteredRows = -1;
      if (searchInp instanceof HTMLInputElement) {
        searchInp.value = 'Gamma';
        searchInp.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        filteredRows = document.querySelectorAll('.base-wrap table tbody tr:not(.table-quick-add-row):not(.table-new-row-trigger):not(.table-summary-row)').length;
        searchInp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
      }
      await sleep(280);
      const peekEl = document.querySelector('.peek-panel');
      const peekTitle = peekEl?.querySelector('.page-title-input')?.value || '';
      const focusInsidePeek = Boolean(peekEl && peekEl.contains(document.activeElement));

      return { headerCount: headers.length, hasLeakedCol, hasSearchInp: Boolean(searchInp), filteredRows, hasPeek: Boolean(peekEl), peekTitle, focusInsidePeek, hash: location.hash, active: document.activeElement?.className || '' };
    })()`);
    assert(res.headerCount > 0 && !res.hasLeakedCol, `Leaked internal column header in collection table: ${JSON.stringify(res)}`);
    assert(
      res.hasSearchInp && res.filteredRows === 1,
      `Inline '/' collection filter failed to narrow rows: ${JSON.stringify(res)}`,
    );
    assert(
      res.hasPeek && res.peekTitle === "Gamma" && res.focusInsidePeek,
      `Enter in collection filter should open top match in focused Peek Card: ${JSON.stringify(res)}`,
    );

    // Verify Ctrl+O -> "trash" opens Trash modal, and Ctrl+P -> "empty trash" finds Empty Trash command
    const trashPaletteRes = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // Close Peek Card first
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(120);
      // Ctrl+O -> type "trash" -> Enter -> TrashModal opens
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(160);
      const inp = document.querySelector('.cmd-input');
      if (inp instanceof HTMLInputElement) {
        inp.value = 'trash';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      await sleep(220);
      const trashHeading = document.querySelector('.modal h3')?.textContent?.trim() || '';
      // Close Trash modal via Esc
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(120);
      // Ctrl+P -> type "empty trash" -> Empty Trash command listed
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(160);
      const pInp = document.querySelector('.cmd-input');
      let emptyTrashCmdFound = false;
      if (pInp instanceof HTMLInputElement) {
        pInp.value = 'empty trash';
        pInp.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        const labels = Array.from(document.querySelectorAll('.cmd-item')).map(el => el.textContent?.trim() || '');
        emptyTrashCmdFound = labels.some(t => t.includes('Empty Trash'));
      }
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return { trashHeading, emptyTrashCmdFound };
    })()`);
    assert(
      trashPaletteRes.trashHeading === "Trash" && trashPaletteRes.emptyTrashCmdFound,
      `Ctrl+O Trash navigation / Ctrl+P Empty Trash command failed: ${JSON.stringify(trashPaletteRes)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("16. True 1-key i in a peek opens the page in Vim Insert mode, a/o there too + Alt+h/l Table column reorder & Shift+W toggle", async () => {
    // E2E World's Articles items open in Peek Cards (Default view: Page)
    await patchBlockConfig(fixture.pageId, fixture.colBlockId, { item_surface: null });
    await openPage(fixture.pageId);
    // Ensure the E2E collection has at least 2 property columns (status + priority) so Alt+h/l visibly reorders columns
    const nodesResp = (await (
      await fetch(`${baseUrl}/api/v1/workspaces/${fixture.wsId}/nodes`)
    ).json()) as { nodes?: { id: number; title: string }[] };
    const gammaNode = (nodesResp.nodes ?? []).find((n) => n.title === "Gamma");
    if (gammaNode) {
      await fetch(`${baseUrl}/api/v1/workspaces/${fixture.wsId}/nodes/${gammaNode.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ props: { status: "Ready", priority: "High", _collection: "e2e_col" } }),
      });
    }
    await cdp.eval(`location.reload()`);
    await Bun.sleep(900);

    const res = await cdp.eval(`(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      // Ensure we are on E2E World with the collection table visible
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(160);
      const inp = document.querySelector('.cmd-input');
      if (inp instanceof HTMLInputElement) {
        inp.value = 'E2E World';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(100);
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      await sleep(280);

      // 1. Test Alt+l / Alt+h inside Table column headers to reorder columns via keyboard
      const getHeaders = () =>
        Array.from(document.querySelectorAll('.base-wrap table thead th[data-col-name]'))
          .map(th => th.getAttribute('data-col-name') || '');
      const beforeCols = getHeaders();
      let afterRightCols = [];
      let afterLeftCols = [];
      let focusKeptOnHeader = false;
      if (beforeCols.length >= 2) {
        const firstBtn = document.querySelector('.base-wrap table thead th[data-col-name] .table-col-th-btn');
        if (firstBtn instanceof HTMLElement) {
          firstBtn.focus();
          firstBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', altKey: true, bubbles: true, cancelable: true }));
          await sleep(180);
          afterRightCols = getHeaders();
          const movedBtn = document.activeElement;
          focusKeptOnHeader = Boolean(movedBtn?.classList?.contains('table-col-th-btn') && movedBtn.closest('th')?.getAttribute('data-col-name') === beforeCols[0]);
          movedBtn?.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', code: 'KeyH', altKey: true, bubbles: true, cancelable: true }));
          await sleep(180);
          afterLeftCols = getHeaders();
        }
      }

      // 2. Test Shift+W inside focused collection toggles collection default Page width indicator (↔ Full <-> ↔ Std)
      const baseWrap = document.querySelector('.base-wrap');
      if (baseWrap instanceof HTMLElement) baseWrap.focus();
      await sleep(80);
      const widthBtnBefore = Array.from(document.querySelectorAll('.base-header-right .ghost-tool'))
        .find(b => b.textContent?.includes('↔'))?.textContent?.trim() || '';
      baseWrap?.dispatchEvent(new KeyboardEvent('keydown', { key: 'W', code: 'KeyW', shiftKey: true, bubbles: true, cancelable: true }));
      await sleep(180);
      const widthBtnAfter = Array.from(document.querySelectorAll('.base-header-right .ghost-tool'))
        .find(b => b.textContent?.includes('↔'))?.textContent?.trim() || '';

      // 3. Open Gamma in a peek (Vim mode is ON from Test 11): i opens the full page straight in INSERT mode, then a and o there
      const rows = Array.from(document.querySelectorAll('.base-wrap table tbody tr'));
      const gammaRow = rows.find(r => r.querySelector('.editable-title-text')?.textContent?.trim() === 'Gamma');
      gammaRow?.querySelector('.table-open-pill')?.click();
      await sleep(300);

      const openedInPeek = Boolean(document.querySelector('.peek-panel'));
      const getVimBar = () =>
        document.querySelector('.node-page-shell .vim-bottom-bar')?.textContent?.trim() || '';

      // Single keypress 'i' -> should drop straight into INSERT mode!
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', code: 'KeyI', bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && !getVimBar().includes('INSERT'); i++) await sleep(100);
      const peekClosedOnI = !document.querySelector('.peek-panel');
      const fatAfterI = Boolean(document.querySelector('.node-page-shell .cm-fat-cursor'));
      const barAfterI = getVimBar();

      // Exit Insert -> Normal -> out of the editor
      const cm1 = document.querySelector('.node-page-shell .cm-content');
      cm1?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      await sleep(100);
      cm1?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      await sleep(100);

      // Single keypress 'a' -> should drop straight into INSERT mode at end!
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true }));
      await sleep(180);
      const barAfterA = getVimBar();

      // Exit Insert -> Normal -> out of the editor
      const cm2 = document.querySelector('.node-page-shell .cm-content');
      cm2?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      await sleep(100);
      cm2?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      await sleep(100);

      // Single keypress 'o' -> should drop straight into INSERT mode!
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', bubbles: true, cancelable: true }));
      await sleep(180);
      const barAfterO = getVimBar();

      return {
        beforeCols,
        afterRightCols,
        afterLeftCols,
        focusKeptOnHeader,
        widthBtnBefore,
        widthBtnAfter,
        openedInPeek,
        peekClosedOnI,
        fatAfterI,
        barAfterI,
        barAfterA,
        barAfterO,
      };
    })()`);
    assert(
      res.beforeCols.length >= 2 &&
        res.afterRightCols[1] === res.beforeCols[0] &&
        res.afterLeftCols[0] === res.beforeCols[0] &&
        res.focusKeptOnHeader,
      `Alt+h/l Table column reorder failed: ${JSON.stringify(res)}`,
    );
    assert(
      Boolean(res.widthBtnBefore) && Boolean(res.widthBtnAfter) && res.widthBtnBefore !== res.widthBtnAfter,
      `Collection Shift+W width toggle failed: ${JSON.stringify(res)}`,
    );
    assert(
      res.openedInPeek &&
        res.peekClosedOnI &&
        !res.fatAfterI &&
        res.barAfterI.includes("INSERT") &&
        res.barAfterA.includes("INSERT") &&
        res.barAfterO.includes("INSERT"),
      `1-key i/a/o into Vim Insert mode failed: ${JSON.stringify(res)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("17. A template with saved sub-collections clones fresh tags & remaps union refs", async () => {
    // Template "World Hub" on Articles with 2 saved sub-collections:
    // 1) local `Peoples` (`collection_tag = tpl_peoples`)
    // 2) union `World Overview` (`source_collections = "<peoplesBlkId>"`)
    const { worldHubId } = await ensureWorldTemplates();
    const tplNode = { id: worldHubId };

    // Fresh load on E2E World (Page view) so the client has the template node and its blocks
    await openPage(fixture.pageId);
    const uiRes = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));

      // Open New ▾ template dropdown on Articles collection
      const caret = document.querySelector('.tpl-menu-trigger');
      caret?.click();
      await sleep(200);

      // Click Edit (✎) on "World Hub" template -> opens the template page with its banner
      const editBtn = Array.from(document.querySelectorAll('.tpl-menu-popover button')).find(
        (el) => (el.getAttribute('title') || '').includes('World Hub') && (el.getAttribute('title') || '').startsWith('Edit ')
      );
      editBtn?.click();
      await sleep(450);

      const bannerText = document.querySelector('.template-edit-banner')?.textContent?.trim() || '';
      const tplBlockTitles = Array.from(document.querySelectorAll('.notion-db-title')).map(
        (el) => el.textContent?.trim() || ''
      );

      // Click "Use template" in the banner: the new page shows in a peek; Enter opens it in full
      const useBtn = document.querySelector('.template-edit-banner .btn.primary');
      useBtn?.click();
      await sleep(600);
      const peeked = Boolean(document.querySelector('.peek-panel'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      await sleep(500);

      const newHeroTitle = document.querySelector('.page-header[data-view="text"] .page-title-input')?.value || '';
      const newHasBanner = Boolean(document.querySelector('.template-edit-banner'));
      const clonedBlockTitles = Array.from(document.querySelectorAll('.notion-db-title')).map(
        (el) => el.textContent?.trim() || ''
      );

      return {
        bannerText,
        tplBlockTitles,
        peeked,
        newHeroTitle,
        newHasBanner,
        clonedBlockTitles,
      };
    })()`);

    assert(
      uiRes.bannerText.includes("Editing template"),
      `Expected the template banner, got: ${JSON.stringify(uiRes)}`,
    );
    assert(
      uiRes.tplBlockTitles.some((t: string) => t.includes("Peoples")) &&
        uiRes.tplBlockTitles.some((t: string) => t.includes("World Overview")),
      `Template should show saved sub-collections: ${JSON.stringify(uiRes)}`,
    );
    assert(
      uiRes.peeked &&
        !uiRes.newHasBanner &&
        uiRes.newHeroTitle === "World Hub" &&
        uiRes.clonedBlockTitles.some((t: string) => t.includes("Peoples")) &&
        uiRes.clonedBlockTitles.some((t: string) => t.includes("World Overview")),
      `Instantiated template item missing its sub-collections: ${JSON.stringify(uiRes)}`,
    );

    // Verify backend state: the newly instantiated item owns 2 cloned blocks with fresh collection_tag & remapped source_collections
    const nodesResp = (await (
      await fetch(`${baseUrl}/api/v1/workspaces/${fixture.wsId}/nodes`)
    ).json()) as { nodes: any[] };
    const nodes = nodesResp.nodes || [];
    const createdItem = nodes.find(
      (n) =>
        n.id !== tplNode.id &&
        n.title === "World Hub" &&
        n.props?._collection === "e2e_col" &&
        !n.props?._page_template,
    );
    assert(createdItem, `Expected newly created World Hub item in e2e_col`);

    const blocksResp = (await (
      await fetch(`${baseUrl}/api/v1/workspaces/${fixture.wsId}/blocks`)
    ).json()) as { blocks: any[] };
    const allBlocks = blocksResp.blocks || [];
    const itemBlocks = allBlocks.filter((b) => b.container_id === createdItem.id);
    assert(itemBlocks.length === 2, `Expected 2 cloned blocks on new item, got ${itemBlocks.length}`);

    const parsedItemBlocks = itemBlocks.map((b) => ({
      block: b,
      cfg: parseFlatDcf(String(b.config_dcf || "")),
    }));
    const clonedPeoples = parsedItemBlocks.find((x) => x.cfg.title === "Peoples");
    const clonedOverview = parsedItemBlocks.find((x) => x.cfg.title === "World Overview");
    assert(
      clonedPeoples && clonedOverview,
      `Missing cloned Peoples or Overview block: ${JSON.stringify(parsedItemBlocks)}`,
    );

    assert(
      Boolean(clonedPeoples.cfg.collection_tag) &&
        clonedPeoples.cfg.collection_tag !== "tpl_peoples",
      `Expected fresh isolated collection_tag, got: ${JSON.stringify(clonedPeoples.cfg)}`,
    );
    assert(
      clonedOverview.cfg.source_collections === String(clonedPeoples.block.id),
      `Expected Overview source_collections to remap to ${clonedPeoples.block.id}, got: ${JSON.stringify(clonedOverview.cfg)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("18. Default template + Shift+N modal pre-fills properties, switches templates & clones the template's blocks", async () => {
    // Templates "World Hub" and "Character Sheet" on Articles; no default yet
    await ensureWorldTemplates();
    await patchBlockConfig(fixture.pageId, fixture.colBlockId, { default_template_id: null });
    await openPage(fixture.pageId);

    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const setInputVal = (el, val) => {
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, 'value');
        desc.set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      for (let i = 0; i < 40; i++) {
        if (document.querySelector('.sidebar-tree')) break;
        await sleep(100);
      }
      for (let i = 0; i < 40; i++) {
        if (document.querySelector('.base-wrap .tpl-menu-trigger')) break;
        await sleep(100);
      }

      // Find the collection whose New ▾ menu lists "World Hub", and star it as the default template
      let baseWrap = null;
      let starBtn = null;
      for (const wrap of Array.from(document.querySelectorAll('.base-wrap'))) {
        wrap.querySelector('.tpl-menu-trigger')?.click();
        await sleep(200);
        starBtn = Array.from(document.querySelectorAll('.tpl-menu-popover button')).find(
          (el) => (el.getAttribute('title') || '').includes('Set "World Hub" as default')
        ) || null;
        if (starBtn) {
          baseWrap = wrap;
          break;
        }
        wrap.querySelector('.tpl-menu-trigger')?.click();
        await sleep(120);
      }
      starBtn?.click();
      await sleep(250);
      baseWrap?.focus();
      await sleep(120);

      // Press Shift+N on the collection -> should open CreateNodeModal pre-selected on ★ World Hub
      baseWrap?.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', code: 'KeyN', shiftKey: true, bubbles: true, cancelable: true }));
      await sleep(250);

      const picker = document.querySelector('.modal select.template-picker');
      const activeTplOnOpen = picker?.selectedOptions?.[0]?.textContent?.trim() || '';
      const pickTemplate = (name) => {
        const opt = Array.from(picker?.options ?? []).find((o) => o.dataset.name === name);
        if (!opt) return;
        picker.value = opt.value;
        picker.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const getFieldVal = (labelName) => {
        const fields = Array.from(document.querySelectorAll('.modal .field'));
        const hit = fields.find(f => f.querySelector('label span')?.textContent?.trim() === labelName);
        return hit?.querySelector('input, select')?.value || '';
      };
      const setFieldVal = (labelName, val) => {
        const fields = Array.from(document.querySelectorAll('.modal .field'));
        const hit = fields.find(f => f.querySelector('label span')?.textContent?.trim() === labelName);
        const inp = hit?.querySelector('input');
        if (inp) setInputVal(inp, val);
      };

      const statusOnOpen = getFieldVal('status');
      const bodyOnOpen = document.querySelector('.modal textarea')?.value || '';

      // Switch template inside Shift+N modal to "Character Sheet"
      pickTemplate('Character Sheet');
      await sleep(150);
      const statusAfterChar = getFieldVal('status');
      const roleAfterChar = getFieldVal('role');
      const bodyAfterChar = document.querySelector('.modal textarea')?.value || '';

      // Switch back to "World Hub", fill title + override status, and submit!
      pickTemplate('World Hub');
      await sleep(150);

      const titleInp = document.querySelector('.modal input[placeholder*="Title"]');
      if (titleInp) setInputVal(titleInp, 'Aethelgard');
      setFieldVal('status', 'published');
      await sleep(80);

      const createBtn = document.querySelector('.modal button[type="submit"]');
      createBtn?.click();
      await sleep(600);

      const modalClosed = !document.querySelector('.modal-backdrop');
      return {
        activeTplOnOpen,
        statusOnOpen,
        bodyOnOpen,
        statusAfterChar,
        roleAfterChar,
        bodyAfterChar,
        modalClosed,
      };
    })()`);

    assert(
      res.activeTplOnOpen.includes("World Hub") && res.activeTplOnOpen.includes("default"),
      `Shift+N should pre-select default template World Hub: ${JSON.stringify(res)}`,
    );
    assert(
      res.statusOnOpen === "draft" && res.bodyOnOpen === "Template notes",
      `Shift+N should pre-fill default template props & body: ${JSON.stringify(res)}`,
    );
    assert(
      res.statusAfterChar === "active" &&
        res.roleAfterChar === "Hero" &&
        res.bodyAfterChar === "Character bio",
      `Switching template in Shift+N should update pre-filled props & body: ${JSON.stringify(res)}`,
    );
    assert(res.modalClosed, `Shift+N modal should close after Create`);

    // Verify backend: "Aethelgard" has overridden status="published", is a text page, and has 2 cloned sub-collection blocks!
    const nodesResp = (await (
      await fetch(`${baseUrl}/api/v1/workspaces/${fixture.wsId}/nodes`)
    ).json()) as { nodes: any[] };
    const created = (nodesResp.nodes || []).find((n) => n.title === "Aethelgard");
    assert(created, `Expected created item "Aethelgard"`);
    assert(
      created.props?.status === "published" &&
        (created.view_mode === "text" || created.view_mode === "") &&
        created.props?._collection === "e2e_col",
      `Aethelgard props mismatch: ${JSON.stringify(created.props)}`,
    );

    const blocksResp = (await (
      await fetch(`${baseUrl}/api/v1/workspaces/${fixture.wsId}/blocks`)
    ).json()) as { blocks: any[] };
    const itemBlocks = (blocksResp.blocks || []).filter((b) => b.container_id === created.id);
    assert(
      itemBlocks.length === 2,
      `Expected 2 cloned blocks on Aethelgard created via Shift+N, got ${itemBlocks.length}`,
    );
    const parsed = itemBlocks.map((b) => ({ block: b, cfg: parseFlatDcf(String(b.config_dcf || "")) }));
    const peoples = parsed.find((x) => x.cfg.title === "Peoples");
    const overview = parsed.find((x) => x.cfg.title === "World Overview");
    assert(
      peoples &&
        overview &&
        peoples.cfg.collection_tag &&
        peoples.cfg.collection_tag !== "tpl_peoples" &&
        overview.cfg.source_collections === String(peoples.block.id),
      `Cloned blocks from Shift+N failed isolation/remapping: ${JSON.stringify(parsed)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("19. Plain n inside a focused collection adds an item to that collection, never a new Page", async () => {
    const hub = (await post(`/api/v1/workspaces/${fixture.wsId}/nodes`, {
      title: "N Probe Hub",
      view_mode: "text",
    })) as { id: number };
    await post(`/api/v1/workspaces/${fixture.wsId}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: 'title = "Tasks"\nscope = "local"\ncollection_tag = "nprobe"\nview = "table"\n',
    });
    await post(`/api/v1/workspaces/${fixture.wsId}/nodes`, {
      title: "Probe One",
      parent_id: hub.id,
      props: { _collection: "nprobe" },
    });

    const probeDoc = (await post(`/api/v1/workspaces/${fixture.wsId}/nodes`, {
      title: "N Probe Doc",
      parent_id: hub.id,
      body_md: "# N Probe Doc\n",
      view_mode: "text",
    })) as { id: number };
    const docCol = (await post(`/api/v1/workspaces/${fixture.wsId}/containers/${probeDoc.id}/blocks`, {
      kind: "collection",
      config_dcf: 'title = "Notes"\nscope = "local"\ncollection_tag = "nprobe_doc"\nview = "table"\n',
    })) as { id: number };
    await fetch(`${baseUrl}/api/v1/workspaces/${fixture.wsId}/nodes/${probeDoc.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body_md: `# N Probe Doc\n\nProse.\n\n:::trackr-embed ${docCol.id}:::\n` }),
    });
    await post(`/api/v1/workspaces/${fixture.wsId}/nodes`, {
      title: "Probe Note",
      parent_id: probeDoc.id,
      props: { _collection: "nprobe_doc" },
    });

    const scenario = async (label: string, url: string, focusJs: string) => {
      const before = (await listNodes()).length;
      await cdp.navigate("about:blank");
      await cdp.navigate(url);
      const r = await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        for (let i = 0; i < 50; i++) {
          if (document.querySelector('.base-wrap')) break;
          await sleep(100);
        }
        await sleep(900);
        ${focusJs}
        await sleep(150);
        const hashBefore = location.hash;
        const target = document.activeElement || document.body;
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', bubbles: true, cancelable: true }));
        await sleep(500);
        const ae = document.activeElement;
        return {
          hashBefore,
          hashAfter: location.hash,
          focusTag: ae?.tagName || '',
          focusPlaceholder: ae?.getAttribute?.('placeholder') || '',
          focusInBase: Boolean(ae?.closest?.('.base-wrap')),
        };
      })()`);
      const after = await listNodes();
      // A stray page is a new node that is not a collection row.
      const newDocs = after.slice(before).filter((n: any) => !n.props?._collection).length;
      return { label, newDocs, created: after.length - before, ...r };
    };

    const qo = `const qo = async () => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
        await sleep(220);
        const input = document.querySelector('.cmd-input');
        input.value = 'N Probe Doc';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(150);
        Array.from(document.querySelectorAll('.cmd-item')).find(
          el => el.querySelector('.cmd-item-label')?.textContent?.trim() === 'N Probe Doc'
        )?.click();
        for (let i = 0; i < 40; i++) {
          if (document.querySelector('.cm-embed-slot .base-wrap tbody tr')) break;
          await sleep(100);
        }
        await sleep(300);
      };
      await qo();`;
    const results = [] as any[];
    results.push(await scenario(
      "hub collection row clicked",
      `${baseUrl}/#node/${hub.id}`,
      `document.querySelector('.base-wrap tbody tr')?.click();`,
    ));
    results.push(await scenario(
      "doc embed row clicked",
      `${baseUrl}/#node/${hub.id}`,
      `${qo}
      document.querySelector('.cm-embed-slot .base-wrap tbody tr')?.click();`,
    ));
    results.push(await scenario(
      "doc embed wrapper focused",
      `${baseUrl}/#node/${hub.id}`,
      `${qo}
      document.querySelector('.cm-embed-slot .base-wrap')?.focus();`,
    ));
    for (const r of results) {
      assert(r.newDocs === 0 && r.hashAfter === r.hashBefore, `n created a new Page (${r.label}): ${JSON.stringify(r)}`);
      assert(
        r.focusInBase && r.focusPlaceholder.toLowerCase().startsWith("new page"),
        `n should focus the collection's inline quick-add (${r.label}): ${JSON.stringify(r)}`,
      );
    }

    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("20. Shift+N template picker: Alt+number / Alt+arrows switch, summary line, template-filled fields marked", async () => {
    // Articles with both templates and "World Hub" as its default
    const { worldHubId } = await ensureWorldTemplates();
    await patchBlockConfig(fixture.pageId, fixture.colBlockId, { default_template_id: `node_${worldHubId}` });
    await openPage(fixture.pageId);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 50; i++) {
        if (document.querySelector('.base-wrap .base-add-btn')) break;
        await sleep(100);
      }
      await sleep(500);
      const wrap = Array.from(document.querySelectorAll('.base-wrap')).find(w => w.textContent.includes('Articles')) || document.querySelector('.base-wrap');
      wrap.focus();
      wrap.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', code: 'KeyN', shiftKey: true, bubbles: true, cancelable: true }));
      await sleep(400);
      const title = document.querySelector('.modal input[placeholder*="Title"]');
      const alt = async (key, code) => {
        (document.activeElement || title).dispatchEvent(new KeyboardEvent('keydown', { key, code, altKey: true, bubbles: true, cancelable: true }));
        await sleep(120);
      };
      const picker = document.querySelector('.modal select.template-picker');
      const active = () => picker?.selectedOptions?.[0]?.dataset.name || '';
      const summary = () => document.querySelector('.create-modal-tpl-fills')?.textContent?.trim() || '';
      const field = (name) => Array.from(document.querySelectorAll('.modal .field')).find(f => f.querySelector('label span')?.textContent?.trim() === name);
      const names = Array.from(picker?.options ?? []).map((o) => o.dataset.name);
      const onOpen = { active: active(), summary: summary(), statusMarked: Boolean(field('status')?.classList.contains('from-template')) };
      const charIdx = names.indexOf('Character Sheet');
      await alt(String(charIdx), 'Digit' + charIdx);
      const afterDigit = { active: active(), summary: summary(), focusIsTitle: document.activeElement === title, role: field('role')?.querySelector('input')?.value || '' };
      await alt('ArrowRight', 'ArrowRight');
      const afterRight = active();
      await alt('0', 'Digit0');
      const afterBlank = { active: active(), summary: summary() };
      await alt('ArrowLeft', 'ArrowLeft');
      const afterWrapLeft = active();
      // Editing a template-filled field clears its "from template" mark
      const worldIdx = names.indexOf('World Hub');
      await alt(String(worldIdx), 'Digit' + worldIdx);
      const statusInp = field('status')?.querySelector('input');
      const markedBeforeEdit = Boolean(field('status')?.classList.contains('from-template'));
      if (statusInp) {
        const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        desc.set.call(statusInp, 'published');
        statusInp.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await sleep(80);
      const markedAfterEdit = Boolean(field('status')?.classList.contains('from-template'));
      return { names, onOpen, charIdx, afterDigit, afterRight, afterBlank, afterWrapLeft, markedBeforeEdit, markedAfterEdit, pageHash: location.hash };
    })()`);
    if (process.env.E2E_SHOT) {
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      await Bun.write(process.env.E2E_SHOT, Buffer.from(shot.data, "base64"));
    }
    await cdp.eval(`(async () => {
      document.querySelector('.modal')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 150));
    })()`);
    const r = JSON.stringify(res);
    assert(res.names[0] === "Blank" && res.charIdx > 0, `Picker should list Blank first, then templates: ${r}`);
    assert(
      res.names.includes("Meeting Notes") && res.names.indexOf("World Hub") < res.names.indexOf("Meeting Notes"),
      `The picker is the one template list, the collection's own templates first: ${r}`,
    );
    assert(
      res.onOpen.active === "World Hub" && res.onOpen.summary.startsWith("Fills status") && res.onOpen.statusMarked,
      `Default template should be selected with a summary and marked fields: ${r}`,
    );
    assert(
      res.afterDigit.active === "Character Sheet" &&
        res.afterDigit.role === "Hero" &&
        res.afterDigit.summary.includes("role") &&
        res.afterDigit.focusIsTitle,
      `Alt+number should switch template and keep focus in the title: ${r}`,
    );
    const expectRight = res.names[(res.charIdx + 1) % res.names.length];
    assert(res.afterRight === expectRight, `Alt+→ should move to the next template (${expectRight}): ${r}`);
    assert(
      res.afterBlank.active === "Blank" && res.afterBlank.summary.startsWith("Starts empty"),
      `Alt+0 should pick Blank: ${r}`,
    );
    assert(res.afterWrapLeft === res.names[res.names.length - 1], `Alt+← from Blank should wrap to the last template: ${r}`);
    assert(res.markedBeforeEdit && !res.markedAfterEdit, `Editing a template field should clear its mark: ${r}`);
    assert(res.pageHash === `#node/${fixture.pageId}`, `Alt+arrows must not navigate the browser: ${r}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("21. Deep link #node/<id> on load opens that page even when other tabs were restored", async () => {
    const hub = (await post(`/api/v1/workspaces/${fixture.wsId}/nodes`, {
      title: "Link Hub",
      view_mode: "text",
    })) as { id: number };
    const doc = (await post(`/api/v1/workspaces/${fixture.wsId}/nodes`, {
      title: "Linked Doc",
      parent_id: hub.id,
      body_md: "# Linked Doc\n",
      view_mode: "text",
    })) as { id: number };
    const titleAt = async (url: string) => {
      await cdp.navigate("about:blank");
      await cdp.navigate(url);
      return cdp.eval<string>(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        for (let i = 0; i < 50; i++) {
          if (document.title && !document.title.startsWith('Trackr')) break;
          await sleep(100);
        }
        await sleep(600);
        return document.title + ' @ ' + location.hash;
      })()`);
    };
    const first = await titleAt(`${baseUrl}/#node/${hub.id}`);
    const second = await titleAt(`${baseUrl}/#node/${doc.id}`);
    const third = await titleAt(`${baseUrl}/#node/${fixture.pageId}`);
    assert(first.startsWith("Link Hub") && first.endsWith(`#node/${hub.id}`), `Hub deep link failed: ${first}`);
    assert(second.startsWith("Linked Doc") && second.endsWith(`#node/${doc.id}`), `Doc deep link failed: ${second}`);
    assert(third.startsWith("E2E World") && third.endsWith(`#node/${fixture.pageId}`), `Page deep link failed: ${third}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("22. Copy and paste an item inside a collection (Ctrl+C / Ctrl+V) duplicates it", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "Clip Hub", view_mode: "text" })) as { id: number };
    await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: 'title = "Clips"\nscope = "local"\ncollection_tag = "clips"\nview = "table"\n',
    });
    await post(`${wsPath}/nodes`, {
      title: "Clip Source",
      parent_id: hub.id,
      props: { _collection: "clips", status: "draft" },
    });
    const countTitled = async (title: string) => (await listNodes()).filter((n) => n.title === title).length;
    const before = await countTitled("Clip Source");
    await openPage(hub.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40; i++) {
        if (document.querySelector('.base-wrap tbody tr')) break;
        await sleep(100);
      }
      document.querySelector('.base-wrap tbody tr')?.click();
      await sleep(120);
      const target = document.activeElement || document.body;
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(150);
      (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', ctrlKey: true, bubbles: true, cancelable: true }));
      await sleep(800);
      return { rows: document.querySelectorAll('.base-wrap tbody tr .editable-title-text').length };
    })()`);
    const after = await countTitled("Clip Source");
    assert(after === before + 1, `Ctrl+C / Ctrl+V should duplicate the item: ${JSON.stringify({ before, after, ...res })}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("23. n in the split pane makes the new page under the split pane's page", async () => {
    const splitHub = (await post(`${wsPath}/nodes`, { title: "Split Hub" })) as any;
    await openPage(fixture.spaceId);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', altKey: true, bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && !document.querySelector('.canvas-split-pane .empty-tab-link'); i++) await sleep(100);
      Array.from(document.querySelectorAll('.canvas-split-pane .empty-tab-link'))
        .find(b => b.textContent?.includes('Split Hub'))?.click();
      let title = null;
      for (let i = 0; i < 30 && !title; i++) {
        await sleep(100);
        title = document.querySelector('.canvas-split-pane .page-title-input');
      }
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', bubbles: true, cancelable: true }));
      await sleep(800);
      return { shown: Boolean(title) };
    })()`);
    assert(res.shown, `Split pane did not show Split Hub: ${JSON.stringify(res)}`);
    const created = (await listNodes()).filter((n) => n.id > splitHub.id && !n.props?._collection);
    assert(
      created.length === 1 && created[0].parent_id === splitHub.id,
      `New page should be filed under Split Hub (${splitHub.id}), not E2E Hub (${fixture.spaceId}): ${JSON.stringify(created.map((n) => ({ id: n.id, parent: n.parent_id, title: n.title })))}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("24. Alt+arrow moves a board card into Unassigned and clears the grouped property", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "Board Hub", view_mode: "text" })) as { id: number };
    const cardsBlk = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: 'title = "Cards"\nscope = "local"\ncollection_tag = "cards"\nview = "board"\n',
    })) as { id: number };
    const boardView = { id: "v_cards", name: "Board", type: "board", filters: [], sortField: "title", sortDir: "asc", groupBy: "stage" };
    await patchBlockConfig(hub.id, cardsBlk.id, { views_json: JSON.stringify([boardView]), active_view: boardView.id });
    const card = (await post(`${wsPath}/nodes`, {
      title: "Staged Card",
      parent_id: hub.id,
      props: { _collection: "cards", stage: "todo" },
    })) as { id: number };
    await post(`${wsPath}/nodes`, {
      title: "Loose Card",
      parent_id: hub.id,
      props: { _collection: "cards" },
    });
    await openPage(hub.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const key = (k, extra = {}) => (document.activeElement || document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
      for (let i = 0; i < 40 && document.querySelectorAll('.board-card').length < 2; i++) await sleep(100);
      const heads = Array.from(document.querySelectorAll('.board-col-head')).map(h => h.textContent || '');
      const todoIdx = heads.findIndex(h => h.includes('todo'));
      const blankIdx = heads.findIndex(h => h.includes('Unassigned'));
      document.querySelector('.base-wrap')?.focus();
      await sleep(100);
      // j focuses a card; plain arrows then step across columns to the "todo" card.
      const toTodo = todoIdx > blankIdx ? 'ArrowRight' : 'ArrowLeft';
      const focusedId = () => document.querySelector('.board-card.row-focused')?.getAttribute('data-item-id') ?? null;
      key('j');
      await sleep(120);
      for (let i = 0; i < 3 && focusedId() !== '${card.id}'; i++) {
        key(toTodo);
        await sleep(120);
      }
      const focused = focusedId();
      key(blankIdx < todoIdx ? 'ArrowLeft' : 'ArrowRight', { altKey: true });
      await sleep(800);
      return { heads, todoIdx, blankIdx, focused };
    })()`);
    const moved = (await listNodes()).find((n) => n.id === card.id);
    const stage = moved?.props?.stage;
    assert(
      res.focused === String(card.id) && (stage === undefined || stage === ""),
      `Moving the card into Unassigned should clear stage, not set it to "Unassigned": ${JSON.stringify({ stage, ...res })}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("25. Hovering an aliased [[Page|alias]] wikilink shows the target page's hover card", async () => {
    await post(`${wsPath}/nodes`, {
      title: "Hover Target",
      parent_id: fixture.spaceId,
      body_md: "Target body text",
    });
    const source = (await post(`${wsPath}/nodes`, {
      title: "Hover Source",
      parent_id: fixture.spaceId,
      body_md: "First line\n\nSee [[Hover Target|the alias]] here.\n",
    })) as { id: number };
    await openPage(source.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      let link = null;
      for (let i = 0; i < 40 && !link; i++) {
        link = Array.from(document.querySelectorAll('.cm-md-wikilink')).find(el => el.textContent?.includes('the alias')) ?? null;
        if (!link) await sleep(100);
      }
      link?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      for (let i = 0; i < 20 && !document.querySelector('.wikilink-hover-card'); i++) await sleep(100);
      return {
        found: Boolean(link),
        title: document.querySelector('.wikilink-hover-card .wikilink-hover-title')?.textContent ?? null,
      };
    })()`);
    assert(res.found && res.title === "Hover Target", `Hover card should show Hover Target: ${JSON.stringify(res)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("26. Live preview keeps code-fence state across long notes and edits above the viewport", async () => {
    const lines: string[] = [];
    for (let i = 1; i <= 600; i++) {
      if (i === 250) lines.push("```js");
      else if (i === 400) lines.push("```");
      else if (i > 250 && i < 400) lines.push(`code${i}`);
      else lines.push(`plain${i}`);
    }
    const doc = (await post(`${wsPath}/nodes`, {
      title: "Long Fence Doc",
      parent_id: fixture.spaceId,
      body_md: lines.join("\n"),
    })) as { id: number };
    await openPage(doc.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 50 && !document.querySelector('.cm-content'); i++) await sleep(100);
      const view = document.querySelector('.cm-content').cmTile.root.view;
      const isCode = (text) => {
        const el = Array.from(document.querySelectorAll('.cm-line')).find(l => l.textContent === text);
        return el ? el.classList.contains('cm-md-code-line') : null;
      };
      const at = (n) => view.state.doc.line(n).from;
      view.dispatch({ selection: { anchor: at(385) }, scrollIntoView: true });
      await sleep(400);
      const firstLine = view.state.doc.lineAt(view.viewport.from).number;
      const before = { firstLine, code395: isCode('code395'), plain401: isCode('plain401') };
      // An extra fence at the top flips every fence below it.
      view.dispatch({ changes: { from: 0, insert: '\x60\x60\x60\\n' }, scrollIntoView: true });
      await sleep(400);
      const after = { code395: isCode('code395'), plain401: isCode('plain401') };
      view.dispatch({ changes: { from: 0, to: 4 }, scrollIntoView: true });
      await sleep(400);
      const restored = { code395: isCode('code395'), plain401: isCode('plain401') };
      return { before, after, restored };
    })()`);
    const ok =
      res.before.code395 === true && res.before.plain401 === false &&
      res.after.code395 === false && res.after.plain401 === true &&
      res.restored.code395 === true && res.restored.plain401 === false;
    assert(ok, `Code-fence state below the viewport top is wrong: ${JSON.stringify(res)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("27. An automation built in the editor runs on the server when a property changes", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "Auto Hub", view_mode: "text" })) as { id: number };
    await openPage(hub.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const waitFor = async (sel) => { for (let i = 0; i < 50 && !document.querySelector(sel); i++) await sleep(100); return document.querySelector(sel); };
      const type = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
      const button = (root, text) => Array.from(root.querySelectorAll('button')).find(b => (b.textContent || '').includes(text));
      // The palette opens the Automations page.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && !document.querySelector('.cmd-input'); i++) await new Promise(r => setTimeout(r, 100));
      const cmdInput = document.querySelector('.cmd-input');
      cmdInput.value = 'Open Automations';
      cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 150));
      cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const page = await waitFor('.auto-page');
      if (!page) return { step: 'page' };
      button(page, 'New automation').click();
      const ed = await waitFor('.auto-editor');
      if (!ed) return { step: 'editor' };
      type(ed.querySelector('.model-identity-grid input'), 'Stamp finished');
      button(ed, 'When a property changes').click();
      await sleep(50);
      const field = (label) => Array.from(ed.querySelectorAll('.field')).find(f => f.querySelector('label span')?.textContent === label)?.querySelector('input');
      type(field('Property'), 'status');
      type(field('Changes to'), 'done');
      ed.querySelector('.auto-step-head button[title="Remove step"]').click();
      await sleep(50);
      button(ed.querySelector('.auto-add-steps'), 'Update a page').click();
      await sleep(50);
      button(ed.querySelector('.auto-step'), '+ Property').click();
      await sleep(50);
      const pair = ed.querySelectorAll('.auto-step .auto-pair-row:not(.auto-pair-head) input');
      type(pair[0], 'finished');
      type(pair[1], '{{today}}');
      ed.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && document.querySelector('.auto-editor'); i++) await sleep(100);
      await sleep(200);
      const row = Array.from(document.querySelectorAll('.auto-row')).find(r => r.textContent.includes('Stamp finished'));
      return { step: 'saved', editorClosed: !document.querySelector('.auto-editor'), desc: row?.querySelector('.auto-row-desc')?.textContent ?? null };
    })()`);
    assert(res.step === "saved" && res.editorClosed, `Editor flow failed: ${JSON.stringify(res)}`);
    assert(res.desc === "When status changes to “done” → update a page", `List should describe the automation: ${JSON.stringify(res)}`);

    const task = (await post(`${wsPath}/nodes`, { title: "Ship it", parent_id: hub.id, props: { status: "todo" } })) as { id: number };
    await new Promise((r) => setTimeout(r, 1500));
    await api("PATCH", `${wsPath}/nodes/${task.id}`, { props: { status: "Done" } });
    let finished: unknown;
    for (let i = 0; i < 40 && !finished; i++) {
      await new Promise((r) => setTimeout(r, 200));
      finished = (await listNodes()).find((n) => n.id === task.id)?.props?.finished;
    }
    assert(typeof finished === "string" && /^\d{4}-\d{2}-\d{2}$/.test(finished), `Server should stamp finished: ${JSON.stringify(finished)}`);
    const lastRun = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 80; i++) {
        const row = Array.from(document.querySelectorAll('.auto-row')).find(r => r.textContent.includes('Stamp finished'));
        const last = row?.querySelector('.auto-row-last');
        if (last) return last.textContent;
        await sleep(100);
      }
      return null;
    })()`);
    assert(typeof lastRun === "string" && lastRun.startsWith("✓"), `The list should show the server run: ${JSON.stringify(lastRun)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("28. A form automation's public form makes its page, keeping edits made in the same tick", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "Form Hub", view_mode: "text" })) as { id: number };
    const def = {
      version: 2,
      name: "Bug report",
      enabled: true,
      trigger: { kind: "form" },
      inputs: [
        { id: "title", label: "Title", type: "text", required: true },
        { id: "severity", label: "Severity", type: "select", choices: ["low", "high"] },
      ],
      steps: [{ kind: "create_item", containerId: hub.id, title: "{{input.title}}", props: { severity: "{{input.severity}}" } }],
    };
    const auto = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "automation",
      config_dcf: encodeFlatDcf({ title: def.name, automation_json: JSON.stringify(def) }),
    })) as { id: number };

    await resetBrowserState();
    await cdp.navigate(`${baseUrl}/#form=${auto.id}`);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 60 && !document.querySelector('.intake-form input'); i++) await sleep(100);
      const form = document.querySelector('.intake-form');
      if (!form) return { step: 'form' };
      const input = form.querySelector('input');
      input.value = 'Crash on save';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const select = form.querySelector('select');
      select.value = 'high';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      // Both edits land in the same tick (before Solid flushes); neither may be lost.
      await sleep(100);
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      for (let i = 0; i < 50 && !document.querySelector('.intake-success'); i++) await sleep(100);
      return { step: 'done', result: document.querySelector('.intake-success .npill')?.textContent ?? null };
    })()`);
    assert(res.step === "done" && res.result === "✓ Sent", `Form submission failed: ${JSON.stringify(res)}`);
    const created = (await listNodes()).find((n) => n.title === "Crash on save");
    assert(created && created.parent_id === hub.id && created.props?.severity === "high", `Form should create the item: ${JSON.stringify(created)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("29. A saved report opens in the Studio as its own layout and saves without losing it", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "Report Hub", view_mode: "text" })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "Kickoff notes", parent_id: hub.id, props: { owner: "Ana" }, body_md: "Agreed on scope." });
    // As the sweep at open stores an older v1 document report (layout document, owner, bodies).
    const docSpec = {
      version: 2,
      params: [],
      sources: [{ id: "src_items", name: "items" }],
      style: { pageSize: "letter", orientation: "portrait", margins: "normal", theme: "clean", fontFamily: "sans", fontSize: 10, accentColor: "#1d4ed8", currencySymbol: "$", showPageNumbers: true, headerText: "", footerText: "Generated from {{page}} · {{today}}" },
      blocks: [
        { id: "b_header", kind: "header", title: "{{report}}", subtitle: "{{page}} · {{count}} entries · {{today}}", align: "left", showAccentBar: true },
        { id: "b_items", kind: "items", sourceId: "src_items", fields: "owner", showBody: true, layout: "sections", emptyText: "No entries matched this report." },
      ],
    };
    const stored = { name: "Meeting digest", kind: "markdown", docSpec };
    const blk = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "report",
      config_dcf: encodeFlatDcf({ title: stored.name, report_json: JSON.stringify(stored) }),
    })) as { id: number };
    await openPage(hub.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const waitFor = async (sel) => { for (let i = 0; i < 50 && !document.querySelector(sel); i++) await sleep(100); return document.querySelector(sel); };
      // The palette opens the page's settings.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && !document.querySelector('.cmd-input'); i++) await new Promise(r => setTimeout(r, 100));
      const cmdInput = document.querySelector('.cmd-input');
      cmdInput.value = 'Page settings';
      cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 150));
      cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await waitFor('.csettings-tab');
      Array.from(document.querySelectorAll('.csettings-tab')).find(t => t.textContent.includes('Reports')).click();
      const row = await waitFor('.reports-row');
      if (!row) return { step: 'list' };
      const desc = row.querySelector('.reports-text .muted')?.textContent ?? '';
      Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Edit').click();
      const studio = await waitFor('.studio-modal');
      if (!studio) return { step: 'studio' };
      const blocks = Array.from(studio.querySelectorAll('.studio-block-head strong')).map(b => b.textContent);
      const preview = studio.querySelector('pre')?.textContent ?? '';
      Array.from(studio.querySelectorAll('button')).find(b => b.textContent.includes('Save report')).click();
      for (let i = 0; i < 30 && document.querySelector('.studio-modal'); i++) await sleep(100);
      return { step: 'saved', desc, blocks, preview };
    })()`);
    assert(res.step === "saved", `Report flow failed: ${JSON.stringify(res)}`);
    assert(res.blocks.includes("Item List") && !res.blocks.includes("Data Table"), `Studio should show the report's layout, not a starter: ${JSON.stringify(res.blocks)}`);
    assert(res.preview.includes("### Kickoff notes") && res.preview.includes("Agreed on scope."), `Preview should render the items: ${JSON.stringify(res.preview)}`);
    const saved = ((await api("GET", `${wsPath}/containers/${hub.id}/blocks`)) as any).blocks.find((b: any) => b.id === blk.id);
    assert(saved.kind === "report", `the saved block is a report: ${saved.kind}`);
    const after = JSON.parse(parseFlatDcf(saved.config_dcf).report_json);
    const items = after.docSpec?.blocks?.find((b: any) => b.kind === "items");
    assert(items && items.fields === "owner" && items.showBody === true, `Saved spec should keep the report's settings: ${JSON.stringify(after)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("30. Collection Export menu downloads the visible items as JSON and Markdown", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "Export Hub", view_mode: "text" })) as { id: number };
    await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: 'title = "Tasks"\nscope = "local"\ncollection_tag = "exp_tasks"\nview = "table"\n',
    });
    await post(`${wsPath}/nodes`, { title: "Write spec", parent_id: hub.id, props: { _collection: "exp_tasks", status: "Done" }, body_md: "First draft." });
    await post(`${wsPath}/nodes`, { title: "Review, then ship", parent_id: hub.id, props: { _collection: "exp_tasks", status: "Todo" } });
    await openPage(hub.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const files = [];
      const realCreate = URL.createObjectURL;
      URL.createObjectURL = (blob) => { files.push(blob); return realCreate.call(URL, blob); };
      const realClick = HTMLAnchorElement.prototype.click;
      const names = [];
      HTMLAnchorElement.prototype.click = function () { if (this.download) { names.push(this.download); return; } return realClick.call(this); };
      try {
        const exportAs = async (title) => {
          for (let i = 0; i < 40 && !document.querySelector('.base-view-trigger'); i++) await sleep(100);
          document.querySelector('.base-view-trigger')?.click();
          await sleep(150);
          const btn = document.querySelector('.popover-ghost[title="' + title + '"]');
          if (!btn) return false;
          btn.click();
          await sleep(150);
          return true;
        };
        if (!(await exportAs('Visible items as JSON'))) return { step: 'json-button' };
        if (!(await exportAs('Visible items as one Markdown file'))) return { step: 'md-button' };
        const texts = await Promise.all(files.map(f => f.text()));
        return { step: 'done', names, texts };
      } finally {
        URL.createObjectURL = realCreate;
        HTMLAnchorElement.prototype.click = realClick;
      }
    })()`);
    assert(res.step === "done" && res.texts.length === 2, `Export flow failed: ${JSON.stringify(res)}`);
    const json = JSON.parse(res.texts[0]);
    const titles = json.items.map((i: any) => i.title).sort();
    assert(json.count === 2 && titles.join("|") === "Review, then ship|Write spec", `JSON should hold the visible items: ${res.texts[0]}`);
    assert(!JSON.stringify(json).includes("_collection"), `JSON should not leak internal keys: ${res.texts[0]}`);
    assert(res.names[0].endsWith(".json") && res.names[1].endsWith(".md"), `Filenames: ${JSON.stringify(res.names)}`);
    assert(res.texts[1].includes("## Write spec") && res.texts[1].includes("First draft."), `Markdown export: ${res.texts[1]}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("31. [A] Server answers big or escaped data, limits CORS, and keeps PATCH all-or-nothing", async () => {
    const api = `${baseUrl}/api/v1/workspaces/${fixture.wsId}`;
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const r = await fetch(path.startsWith("http") ? path : `${api}${path}`, {
        method,
        headers: body === undefined ? headers : { "Content-Type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await r.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch {}
      return { status: r.status, headers: r.headers, json, text };
    };
    const created: number[] = [];
    try {
      // 40 x 300 KB notes used to exhaust the 32 MiB request arena and kill the server.
      const big = "x".repeat(300_000);
      for (let i = 0; i < 40; i++) {
        const r = await call("POST", "/nodes", { title: `A31 big ${i}`, body_md: big });
        assert(r.status === 201, `create big note: ${r.status}`);
        created.push(r.json.id);
      }
      const all = await call("GET", "/nodes");
      assert(all.status === 200 && all.json.nodes.filter((n: any) => n.title.startsWith("A31 big")).length === 40, `GET /nodes with big notes: ${all.status}`);
      const tooBig = await call("PATCH", `/nodes/${created[0]}`, { body_md: "z".repeat(17_000_000) });
      assert(tooBig.status === 413, `17 MB body should be 413, got ${tooBig.status}`);
      // Control characters escape to 6 bytes; props count toward the size too.
      const esc = await call("POST", "/nodes", { title: "A31 esc", body_md: "\u001b".repeat(40_000), props: { big: "p".repeat(70_000) } });
      assert(esc.status === 201 && esc.json.body_md.length === 40_000 && esc.json.props.big.length === 70_000, `escaped node: ${esc.status} ${esc.text.slice(0, 80)}`);
      created.push(esc.json.id);
      const events = await call("GET", "/events?since=0&limit=500");
      assert(events.status === 200 && Array.isArray(events.json?.events) && events.json.events.length > 0, `events page: ${events.status} ${events.text.slice(0, 80)}`);

      // LIKE wildcards are literal.
      const pct = await call("GET", "/search?q=%25");
      assert(pct.status === 200 && pct.json.nodes.length === 0, `search % should match nothing: ${pct.text.slice(0, 120)}`);

      // PATCH: an invalid prop rejects the whole request.
      await call("POST", "/models", { name: "a31task", schema_dcf: "priority: low | high = low" });
      const item = await call("POST", "/nodes", { title: "A31 item", models: ["a31task"] });
      created.push(item.json.id);
      const bad = await call("PATCH", `/nodes/${item.json.id}`, { title: "A31 renamed", props: { priority: "urgent" } });
      assert(bad.status === 422, `invalid prop should be 422, got ${bad.status}`);
      const after = await call("GET", `/nodes/${item.json.id}`);
      assert(after.json.title === "A31 item", `failed PATCH saved the title: ${after.json.title}`);
      const propsOnly = await call("PATCH", `/nodes/${item.json.id}`, { props: { priority: "high" } });
      assert(propsOnly.status === 200 && propsOnly.json.updated_at === item.json.updated_at, `props-only PATCH bumped updated_at`);

      // CORS: only own, loopback or allowlisted origins.
      const evil = await call("GET", `${baseUrl}/api/v1/meta`, undefined, { Origin: "https://evil.example" });
      assert(evil.status === 200 && !evil.headers.get("access-control-allow-origin"), `evil GET got ACAO ${evil.headers.get("access-control-allow-origin")}`);
      const evilPost = await call("POST", "/nodes", { title: "A31 evil" }, { Origin: "https://evil.example" });
      assert(evilPost.status === 403, `evil POST should be 403, got ${evilPost.status}`);
      const local = await call("GET", `${baseUrl}/api/v1/meta`, undefined, { Origin: "http://localhost:5173" });
      assert(local.headers.get("access-control-allow-origin") === "http://localhost:5173", `loopback origin not reflected`);

      // Uploaded markup never runs on Trackr's origin.
      const up = await fetch(`${api}/blobs?filename=page.xhtml`, { method: "POST", headers: { "Content-Type": "Application/XHTML+XML" }, body: "<html/>" });
      const att = (await up.json()).attachment;
      const served = await fetch(`${baseUrl}${att.url}`);
      assert(served.headers.get("content-security-policy") === "sandbox", `xhtml blob not sandboxed`);
      assert((served.headers.get("content-disposition") || "").startsWith("attachment"), `xhtml blob served inline`);
      await fetch(`${api}/blobs/${att.id}`, { method: "DELETE" });
    } finally {
      if (created.length) await call("POST", "/nodes/batch-delete", { ids: created });
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

}
