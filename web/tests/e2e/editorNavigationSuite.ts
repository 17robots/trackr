import { encodeFlatDcf, parseFlatDcf } from "../../src/api";
import { pageTileTarget } from "../../src/pageTile";
import { encodeReportConfig } from "../../src/reports";
import { assert } from "../e2eHarness";
import { FOCUS_DESC, r71Spec, type E2eFullCtx } from "./helpers";

export async function runEditorNavigationSuite(ctx: E2eFullCtx) {
  const {
    cdp,
    baseUrl,
    fixture,
    wsPath,
    api,
    post,
    listNodes,
    resetBrowserState,
    openPage,
    test,
    getNode,
    isTrashed,
    blocksOf,
    blockMenuPick,
    pressKey,
    sidebarDelete,
    automationBlock,
    rawCall,
    walkKeys,
    pressLevels,
    tableBlock,
  } = ctx;

  await test("41. [D] Alt+M moves a page instead of copying it: sub-pages and embedded blocks stay", async () => {
    const target = (await post(`${wsPath}/nodes`, { title: "D41 Target", view_mode: "text" })) as any;
    const page = (await post(`${wsPath}/nodes`, { title: "D41 Page", parent_id: fixture.spaceId, view_mode: "text" })) as any;
    const child = (await post(`${wsPath}/nodes`, { title: "D41 Child", parent_id: page.id })) as any;
    const embedded = (await post(`${wsPath}/containers/${page.id}/blocks`, {
      kind: "collection",
      config_dcf: 'title = "D41 Embedded"\nscope = "local"\nview = "table"\n',
    })) as any;
    await openPage(page.id);
    const moveTo = (label: string, hint: string) =>
      cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', altKey: true, bubbles: true, cancelable: true }));
        let input = null;
        for (let i = 0; i < 30 && !input; i++) {
          await sleep(100);
          input = Array.from(document.querySelectorAll('.cmd-input')).find(el => (el.placeholder || '').startsWith('Move "D41 Page"'));
        }
        if (!input) return 'no move dialog';
        input.value = ${JSON.stringify(label)};
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(150);
        const hit = Array.from(document.querySelectorAll('.cmd-item')).find(el =>
          el.querySelector('.cmd-item-label')?.textContent?.trim() === ${JSON.stringify(label)} &&
          (el.querySelector('.cmd-item-hint')?.textContent || '').startsWith(${JSON.stringify(hint)}));
        if (!hit) return 'no option';
        hit.click();
        for (let i = 0; i < 40 && document.querySelector('.cmd-palette'); i++) await sleep(100);
        await sleep(400);
        return 'ok';
      })()`);

    const r1 = await moveTo("D41 Target", "Page");
    assert(r1 === "ok", `Alt+M to a page: ${r1}`);
    const moved = await getNode(page.id);
    assert(moved.parent_id === target.id && !isTrashed(moved), `page should keep its id and move under D41 Target: ${JSON.stringify(moved)}`);
    const childAfter = await getNode(child.id);
    assert(childAfter.parent_id === page.id && !isTrashed(childAfter), `sub-page lost: ${JSON.stringify(childAfter)}`);
    assert((await blocksOf(page.id)).some((b) => b.id === embedded.id), "embedded block was deleted with the old page");

    const r2 = await moveTo("Articles", "E2E World");
    assert(r2 === "ok", `Alt+M to a collection: ${r2}`);
    const assigned = await getNode(page.id);
    assert(assigned.parent_id === fixture.pageId && assigned.props._collection === "e2e_col", `page should join Articles in place: ${JSON.stringify(assigned)}`);
    assert((await getNode(child.id)).parent_id === page.id, "sub-page lost after moving into a collection");
    assert((await blocksOf(page.id)).some((b) => b.id === embedded.id), "embedded block lost after moving into a collection");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("42. [D] Removing a sub-container tile keeps the container; deleting a container trashes it with undo", async () => {
    const parent = (await post(`${wsPath}/nodes`, { title: "D42 Parent", view_mode: "text" })) as any;
    const child = (await post(`${wsPath}/nodes`, { title: "D42 Child", parent_id: parent.id, view_mode: "text" })) as any;
    const leaf = (await post(`${wsPath}/nodes`, { title: "D42 Leaf", parent_id: child.id })) as any;
    const tile = (await post(`${wsPath}/containers/${parent.id}/blocks`, {
      kind: "page",
      config_dcf: encodeFlatDcf({ title: "D42 Child", node_id: String(child.id) }),
    })) as any;
    await openPage(parent.id);
    const picked = await blockMenuPick(tile.id, "Remove from page");
    assert(picked === "ok", `Remove from page: ${picked}`);
    assert(!(await blocksOf(parent.id)).some((b) => b.id === tile.id), "tile should be removed");
    const childAfter = await getNode(child.id);
    const leafAfter = await getNode(leaf.id);
    assert(childAfter.parent_id === parent.id && !isTrashed(childAfter), `sub-container should survive tile removal: ${JSON.stringify(childAfter)}`);
    assert(!isTrashed(leafAfter), "sub-container's page should survive tile removal");

    const del = await sidebarDelete(parent.id);
    assert(del === "ok", `sidebar Delete: ${del}`);
    for (const id of [parent.id, child.id, leaf.id]) {
      const n = await getNode(id);
      assert(isTrashed(n), `container delete should move ${id} to Trash, not erase it: ${JSON.stringify(n)}`);
    }
    await pressKey({ key: "z", code: "KeyZ", ctrlKey: true }, 900);
    for (const id of [parent.id, child.id, leaf.id]) {
      assert(!isTrashed(await getNode(id)), `undo should restore ${id}`);
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("43. [D] Deleting a global collection block leaves the items it shows", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "D43 Host", view_mode: "text" })) as any;
    const elsewhere = (await post(`${wsPath}/nodes`, { title: "D43 Elsewhere", parent_id: fixture.spaceId })) as any;
    const local = (await post(`${wsPath}/nodes`, { title: "D43 Local", parent_id: host.id })) as any;
    const blk = (await post(`${wsPath}/containers/${host.id}/blocks`, {
      kind: "collection",
      config_dcf: 'title = "D43 Everything"\nscope = "global"\nview = "table"\n',
    })) as any;
    await openPage(host.id);
    const picked = await blockMenuPick(blk.id, "Remove from page");
    assert(picked === "ok", `Remove collection block: ${picked}`);
    assert(!(await blocksOf(host.id)).some((b) => b.id === blk.id), "collection block should be removed");
    const alpha = (await listNodes()).find((n) => n.title === "Alpha");
    for (const n of [await getNode(elsewhere.id), await getNode(local.id), alpha]) {
      assert(n && !isTrashed(n), `a global collection does not own "${n?.title}": it must not go to Trash`);
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("44. [D] Undo of a page delete restores its sub-pages and tile; redo and undo repeat", async () => {
    const page = (await post(`${wsPath}/nodes`, { title: "D44 Page", parent_id: fixture.spaceId, view_mode: "text" })) as any;
    await post(`${wsPath}/containers/${fixture.spaceId}/blocks`, {
      kind: "page",
      config_dcf: encodeFlatDcf({ title: "D44 Page", node_id: String(page.id) }),
    });
    const sub = (await post(`${wsPath}/nodes`, { title: "D44 Sub", parent_id: page.id })) as any;
    const subsub = (await post(`${wsPath}/nodes`, { title: "D44 Subsub", parent_id: sub.id })) as any;
    const ids = [page.id, sub.id, subsub.id];
    const hasTile = async () =>
      (await blocksOf(fixture.spaceId)).some((b) => pageTileTarget(b) === page.id);
    const expectTrashed = async (want: boolean, step: string) => {
      for (const id of ids) {
        const n = await getNode(id);
        assert(isTrashed(n) === want, `${step}: node ${id} (${n.title}) trashed=${isTrashed(n)}, want ${want}`);
      }
      assert((await hasTile()) === !want, `${step}: page tile present=${!want ? "no" : "yes"}`);
    };
    await openPage(page.id);
    const del = await sidebarDelete(page.id);
    assert(del === "ok", `sidebar Delete: ${del}`);
    await expectTrashed(true, "delete");
    await pressKey({ key: "z", code: "KeyZ", ctrlKey: true }, 900);
    await expectTrashed(false, "undo");
    await pressKey({ key: "Z", code: "KeyZ", ctrlKey: true, shiftKey: true }, 900);
    await expectTrashed(true, "redo");
    await pressKey({ key: "z", code: "KeyZ", ctrlKey: true }, 900);
    await expectTrashed(false, "undo after redo");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("45. [D] In the focused split pane Escape stays on the page and Backspace goes up in that pane, not the left one", async () => {
    const left = (await post(`${wsPath}/nodes`, { title: "D45 Left", parent_id: fixture.spaceId, view_mode: "text" })) as any;
    const right = (await post(`${wsPath}/nodes`, { title: "D45 Right", parent_id: fixture.spaceId, view_mode: "text" })) as any;
    await resetBrowserState();
    const tab = (id: string, openNodeId: number) => ({
      id, containerId: fixture.spaceId, containerTab: "layout", expandedBlockId: null, openNodeId,
    });
    const saved = {
      url: baseUrl, workspaceId: fixture.wsId,
      tabs: [tab("t_d45_left", left.id), tab("t_d45_right", right.id)],
      activeTabId: "t_d45_left", splitTabId: "t_d45_right", splitRatio: 50,
    };
    await cdp.eval(`Object.keys(localStorage).filter((k) => k.startsWith('trackr.tabs.v1@')).forEach((k) => localStorage.removeItem(k)); localStorage.setItem('trackr.tabs.v1', ${JSON.stringify(JSON.stringify(saved))})`);
    await cdp.navigate(baseUrl);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const titleIn = (sel) => document.querySelector(sel + ' .page-header .page-title-input')?.value ?? null;
      const shown = () => ({ left: titleIn('.canvas-primary-pane'), right: titleIn('.canvas-split-pane') });
      for (let i = 0; i < 60; i++) {
        if (titleIn('.canvas-split-pane') && titleIn('.canvas-primary-pane')) break;
        await sleep(100);
      }
      await sleep(300);
      const before = shown();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      // Focus the split pane, then press Escape: nothing is selected, so both pages stay.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '\\\\', code: 'Backslash', altKey: true, bubbles: true, cancelable: true }));
      await sleep(120);
      const splitActive = document.querySelector('.canvas-split-pane')?.classList.contains('pane-active');
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(300);
      const afterEscape = shown();
      // Backspace takes the split pane up to the pages' parent.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && titleIn('.canvas-split-pane') === 'D45 Right'; i++) await sleep(100);
      await sleep(200);
      return { before, splitActive, afterEscape, afterBack: shown() };
    })()`);
    assert(res.before.left === "D45 Left" && res.before.right === "D45 Right", `split did not restore: ${JSON.stringify(res)}`);
    assert(res.splitActive, `Alt+\\ did not focus the split pane: ${JSON.stringify(res)}`);
    assert(res.afterEscape.left === "D45 Left" && res.afterEscape.right === "D45 Right", `Escape at rest should leave both pages open: ${JSON.stringify(res)}`);
    assert(res.afterBack.left === "D45 Left", `Backspace moved the left pane: ${JSON.stringify(res)}`);
    assert(res.afterBack.right === "E2E Hub", `Backspace should show the split pane's parent page: ${JSON.stringify(res)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });


  await test("46. [B] A token-protected form needs its token on /run too; a direct #form link applies choice defaults", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "B46 Hub", view_mode: "text" })) as { id: number };
    await api("PUT", `${wsPath}/secrets/b46_token`, { value: "s3cr3t-b46" });
    const auto = (await post(
      `${wsPath}/containers/${hub.id}/blocks`,
      automationBlock({
        name: "B46 Form",
        trigger: { kind: "form", secret: "b46_token" },
        inputs: [
          { id: "title", label: "Title", type: "text", required: true },
          { id: "sev", label: "Severity", type: "select", choices: ["low", "high"], required: true },
        ],
        steps: [{ kind: "create_item", title: "{{input.title}}", props: { sev: "{{input.sev}}" } }],
      }),
    )) as { id: number };
    const runPath = `${wsPath}/automations/${auto.id}/run`;
    const inputs = { title: "B46 via API", sev: "high" };
    const noToken = await rawCall("POST", runPath, { inputs });
    assert(noToken.status === 401, `/run without the token should be refused: ${noToken.status}`);
    const wrong = await rawCall("POST", runPath, { inputs }, { "X-Trackr-Token": "nope" });
    assert(wrong.status === 401, `/run with a wrong token should be refused: ${wrong.status}`);
    const ok = await rawCall("POST", runPath, { inputs, token: "s3cr3t-b46" });
    assert(ok.status === 200, `/run with the token should run: ${ok.status} ${await ok.text()}`);
    const hookNoToken = await rawCall("POST", `${wsPath}/hooks/${auto.id}`, inputs);
    assert(hookNoToken.status === 401, `hook without the token should be refused: ${hookNoToken.status}`);

    // The shared link carries ?token=; opened directly, the form renders before the blocks load.
    await resetBrowserState();
    await cdp.navigate(`${baseUrl}/?token=s3cr3t-b46#form=${auto.id}`);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 60 && !document.querySelector('.intake-form input'); i++) await sleep(100);
      const form = document.querySelector('.intake-form');
      if (!form) return { step: 'form' };
      await sleep(200);
      const input = form.querySelector('input');
      input.value = 'B46 via form';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(100);
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      for (let i = 0; i < 50 && !document.querySelector('.intake-success') && !document.querySelector('.intake-form .error-banner'); i++) await sleep(100);
      return { step: 'done', result: document.querySelector('.intake-success .npill')?.textContent ?? null, error: document.querySelector('.intake-form .error-banner')?.textContent ?? null };
    })()`);
    assert(res.step === "done" && res.result === "✓ Sent", `Form submission failed: ${JSON.stringify(res)}`);
    const nodes = await listNodes();
    const viaForm = nodes.find((n) => n.title === "B46 via form");
    assert(viaForm && viaForm.props?.sev === "low", `The first choice should be the default: ${JSON.stringify(viaForm)}`);
    assert(nodes.some((n) => n.title === "B46 via API" && n.props?.sev === "high"), "The token-carrying /run should have created its item");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("48. [B] The automation editor follows the trigger: values list, secret warnings, update target, weekdays", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "B48 Hub", view_mode: "text" })) as { id: number };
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
      const vars = () => ed.querySelector('.auto-vars')?.textContent ?? '';
      const warnings = () => Array.from(ed.querySelectorAll('.auto-warning')).map(w => w.textContent).join(' | ');
      type(ed.querySelector('.model-identity-grid input'), 'B48 editor');
      const manualVars = vars();
      button(ed, 'When a page is created').click();
      await sleep(80);
      const itemVars = vars();
      ed.querySelector('.auto-step-head button[title="Remove step"]').click();
      await sleep(50);
      button(ed.querySelector('.auto-add-steps'), 'Update a page').click();
      await sleep(50);
      const targetBefore = ed.querySelector('.auto-step select').value;
      button(ed, 'When I run it').click();
      await sleep(80);
      const targetAfter = ed.querySelector('.auto-step select').value;
      button(ed.querySelector('.auto-add-steps'), 'Show a notification').click();
      await sleep(50);
      const steps = ed.querySelectorAll('.auto-step');
      type(steps[steps.length - 1].querySelector('input'), 'Leak {{secret.b48_missing}}');
      await sleep(80);
      const secretWarnings = warnings();
      // Saving with update -> "created" but no create step is refused with a reason.
      ed.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await sleep(100);
      const updateError = ed.querySelector('.error-banner')?.textContent ?? '';
      button(ed, 'On a schedule').click();
      await sleep(50);
      const repeat = Array.from(ed.querySelectorAll('.field')).find(f => f.querySelector('label span')?.textContent === 'Repeat')?.querySelector('select');
      repeat.value = 'week';
      repeat.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(50);
      ed.querySelector('.auto-step-head button[title="Remove step"]').click();
      await sleep(50);
      ed.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await sleep(100);
      const weekError = ed.querySelector('.error-banner')?.textContent ?? '';
      ed.querySelector('.modal-head button[title="Close"]').click();
      return { step: 'done', manualVars, itemVars, targetBefore, targetAfter, secretWarnings, updateError, weekError };
    })()`);
    assert(res.step === "done", `Editor flow failed: ${JSON.stringify(res)}`);
    assert(!res.manualVars.includes("item.title") && res.itemVars.includes("{{item.title}}"), `Values list should follow the trigger: ${JSON.stringify(res)}`);
    assert(res.targetBefore === "item" && res.targetAfter === "created", `Update target should reset: ${JSON.stringify(res)}`);
    assert(res.secretWarnings.includes("secret.b48_missing") && res.secretWarnings.includes("left empty"), `Secret warnings should show: ${JSON.stringify(res)}`);
    assert(res.updateError.includes("no earlier step creates"), `Update with nothing created should not save: ${JSON.stringify(res)}`);
    assert(res.weekError.includes("weekday"), `An empty weekly schedule should not save: ${JSON.stringify(res)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("49. [B] Runs started elsewhere all reach the history, even more than one page between polls", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "B49 Hub", view_mode: "text" })) as { id: number };
    const auto = (await post(`${wsPath}/containers/${hub.id}/blocks`, automationBlock({ name: "B49 Burst", trigger: { kind: "manual" }, steps: [] }))) as { id: number };
    await openPage(hub.id);
    await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      // The palette opens the Automations page.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && !document.querySelector('.cmd-input'); i++) await new Promise(r => setTimeout(r, 100));
      const cmdInput = document.querySelector('.cmd-input');
      cmdInput.value = 'Open Automations';
      cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 150));
      cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      for (let i = 0; i < 50 && !document.querySelector('.auto-page'); i++) await sleep(100);
      await sleep(800);
    })()`);
    for (let i = 0; i < 60; i++) await post(`${wsPath}/automations/${auto.id}/run`, {});
    const count = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const tab = Array.from(document.querySelectorAll('.auto-tab')).find(b => b.textContent.includes('History'));
      tab?.click();
      let n = 0;
      for (let i = 0; i < 120; i++) {
        n = Array.from(document.querySelectorAll('.run-log-entry')).filter(e => e.textContent.includes('B49 Burst')).length;
        if (n >= 60) break;
        await sleep(100);
      }
      return n;
    })()`);
    assert(count === 60, `All 60 runs should be listed, got ${count}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("51. [C] Studio fields keep focus while typing; Escape blurs, closing asks before dropping edits", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "C51 Hub", view_mode: "text" })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "C51 Item", parent_id: hub.id, props: { Hours: 3 } });
    await openPage(hub.id);
    const opened = await cdp.eval(`(async () => {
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
      await waitFor('.reports-starters');
      Array.from(document.querySelectorAll('.reports-starters .preset-pill')).find(b => b.textContent.includes('Summary')).click();
      const studio = await waitFor('.studio-modal');
      if (!studio) return 'no studio';
      const input = await waitFor('.studio-modal .studio-col-row input');
      if (!input) return 'no column input';
      input.focus();
      input.select();
      return 'ok';
    })()`);
    assert(opened === "ok", `Opening the Studio failed: ${opened}`);
    for (const ch of "Hours spent") {
      await cdp.send("Input.insertText", { text: ch });
      await new Promise((r) => setTimeout(r, 40));
    }
    const typed = await cdp.eval(`(async () => {
      await new Promise(r => setTimeout(r, 300));
      const a = document.activeElement;
      return { focused: Boolean(a && a.matches('.studio-col-row input')), value: a ? a.value : null };
    })()`);
    assert(typed.focused && typed.value === "Hours spent", `Typing should keep focus and every character: ${JSON.stringify(typed)}`);

    const pressEscape = async () => {
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await new Promise((r) => setTimeout(r, 250));
      return cdp.eval(`({
        open: Boolean(document.querySelector('.studio-modal')),
        confirm: Boolean(document.querySelector('.studio-confirm-close')),
        inField: Boolean(document.activeElement && document.activeElement.matches('.studio-modal input, .studio-modal textarea')),
      })`);
    };
    const first = await pressEscape();
    assert(first.open && !first.confirm && !first.inField, `Escape in a field should only blur it: ${JSON.stringify(first)}`);
    const second = await pressEscape();
    assert(second.open && second.confirm, `Escape with unsaved edits should ask first: ${JSON.stringify(second)}`);
    const third = await pressEscape();
    assert(third.open && !third.confirm, `Escape on the question should keep editing: ${JSON.stringify(third)}`);

    const rest = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const studio = document.querySelector('.studio-modal');
      const backdrop = studio.parentElement;
      // A text selection dragged out of the dialog ends on the backdrop: that must not close it.
      studio.querySelector('input').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(200);
      const afterDrag = Boolean(document.querySelector('.studio-modal'));
      // The preview is sandboxed and Escape inside it stays inside.
      const frame = studio.querySelector('iframe.studio-iframe');
      const sandbox = frame ? frame.getAttribute('sandbox') : null;
      let bridged = false;
      if (frame && frame.contentDocument) {
        const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        frame.contentDocument.body.dispatchEvent(ev);
        bridged = ev.defaultPrevented;
      }
      await sleep(200);
      const afterFrameEscape = Boolean(document.querySelector('.studio-modal')) && !document.querySelector('.studio-confirm-close');
      // A broken script filter shows its error in the Data tab.
      Array.from(studio.querySelectorAll('button')).find(b => b.textContent.trim().startsWith('Data (')).click();
      await sleep(200);
      const addScriptBtn = Array.from(studio.querySelectorAll('.studio-filter-add-row button')).find(b => b.textContent.includes('Script'));
      if (addScriptBtn) {
        addScriptBtn.click();
        await sleep(120);
      }
      const script =
        studio.querySelector('.studio-filter-card textarea.expr-textarea') ||
        Array.from(studio.querySelectorAll('.studio-block-editor label')).find(l => l.textContent.includes('Script Filter'))?.querySelector('input');
      if (!script) return { step: 'script input' };
      script.focus();
      return { step: 'ok', afterDrag, sandbox, bridged, afterFrameEscape };
    })()`);
    assert(rest.step === "ok", `Studio flow failed: ${JSON.stringify(rest)}`);
    assert(rest.afterDrag, "A drag that ends on the backdrop should not close the Studio");
    assert(rest.sandbox === "allow-same-origin", `Preview iframe should be sandboxed: ${rest.sandbox}`);
    assert(rest.bridged && rest.afterFrameEscape, `Escape in the preview should stay in the Studio: ${JSON.stringify(rest)}`);
    await cdp.send("Input.insertText", { text: "Hours >" });
    const closed = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      await sleep(300);
      const err = (document.querySelector('.studio-source-error, .expr-preview-line.err')?.textContent ?? '').trim();
      const rows = document.querySelector('.studio-modal .tool-badge')?.textContent ?? '';
      Array.from(document.querySelectorAll('.studio-modal button')).find(b => b.title === 'Close').click();
      await sleep(200);
      const asked = Boolean(document.querySelector('.studio-confirm-close'));
      Array.from(document.querySelectorAll('.studio-confirm-close button')).find(b => b.textContent.includes('Discard')).click();
      for (let i = 0; i < 20 && document.querySelector('.studio-modal'); i++) await sleep(100);
      return { err, rows, asked, gone: !document.querySelector('.studio-modal') };
    })()`);
    assert(closed.err.includes("Filter script") && closed.rows.startsWith("0 "), `A broken filter should show its error and match nothing: ${JSON.stringify(closed)}`);
    assert(closed.asked && closed.gone, `Close should ask, then discard: ${JSON.stringify(closed)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("52. [C] Markdown import keeps note bodies; collection CSV export is named after the collection, with a BOM", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "C52 Hub", view_mode: "text" })) as { id: number };
    await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: 'title = "C52 Tasks"\nscope = "local"\ncollection_tag = "c52_tasks"\nview = "table"\n',
    });
    await post(`${wsPath}/nodes`, { title: "C52 Existing", parent_id: hub.id, props: { _collection: "c52_tasks", Zip: "02134" } });
    await openPage(hub.id);
    const note = '---\ntitle: "C52 Imported"\n"Est. hours": 4\nstatus: Open\n---\n\nThe imported body.\n';
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const openMenu = async () => {
        for (let i = 0; i < 40 && !document.querySelector('.base-view-trigger'); i++) await sleep(100);
        document.querySelector('.base-view-trigger')?.click();
        await sleep(150);
      };
      const realInputClick = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () {
        if (this.type !== 'file') return realInputClick.call(this);
        const dt = new DataTransfer();
        dt.items.add(new File([${JSON.stringify(note)}], 'c52.md', { type: 'text/markdown' }));
        this.files = dt.files;
        this.onchange?.(new Event('change'));
      };
      const files = [];
      const names = [];
      const realCreate = URL.createObjectURL;
      URL.createObjectURL = (blob) => { files.push(blob); return realCreate.call(URL, blob); };
      const realClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) { names.push(this.download); return; } return realClick.call(this); };
      try {
        await openMenu();
        const imp = document.querySelector('.popover-ghost[title="Import Markdown (.md) notes with YAML frontmatter"]');
        if (!imp) return { step: 'import button' };
        imp.click();
        for (let i = 0; i < 40 && !document.body.textContent.includes('C52 Imported'); i++) await sleep(100);
        await openMenu();
        const csv = document.querySelector('.popover-ghost[title="Visible items and columns as CSV"]');
        if (!csv) return { step: 'csv button' };
        csv.click();
        await sleep(200);
        const bytes = files.length ? new Uint8Array(await files[0].arrayBuffer()) : new Uint8Array();
        return { step: 'done', names, head: Array.from(bytes.slice(0, 3)), text: files.length ? await files[0].text() : '' };
      } finally {
        HTMLInputElement.prototype.click = realInputClick;
        URL.createObjectURL = realCreate;
        HTMLAnchorElement.prototype.click = realClick;
      }
    })()`);
    assert(res.step === "done", `Import/export flow failed: ${JSON.stringify(res)}`);
    const nodes = ((await api("GET", `${wsPath}/nodes`)) as any).nodes as any[];
    const imported = nodes.find((n) => n.title === "C52 Imported");
    assert(imported, "The imported note should be an item");
    assert(String(imported.body_md).includes("The imported body."), `The import should keep the body: ${JSON.stringify(imported.body_md)}`);
    assert(imported.props["Est. hours"] === 4 && imported.props.status === "Open", `The import should keep quoted keys: ${JSON.stringify(imported.props)}`);
    assert(res.names[0] === "c52-tasks.csv", `CSV should be named after the collection: ${JSON.stringify(res.names)}`);
    assert(JSON.stringify(res.head) === "[239,187,191]", `CSV should start with a UTF-8 BOM: ${JSON.stringify(res.head)}`);
    assert(res.text.includes("02134"), `CSV should keep the zip code text: ${res.text}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  // Loads the app with one tab per page id (the first one active).
  const openTabs = async (nodeIds: number[]) => {
    await resetBrowserState();
    await cdp.eval(`Object.keys(localStorage).filter((k) => k.startsWith('trackr.tabs.v1@')).forEach((k) => localStorage.removeItem(k)); localStorage.setItem('trackr.tabs.v1', JSON.stringify({
      url: ${JSON.stringify(baseUrl)},
      workspaceId: ${fixture.wsId},
      tabs: ${JSON.stringify(nodeIds)}.map((id, i) => ({ id: 'e2e-tab-' + i, containerId: ${fixture.spaceId}, containerTab: 'layout', expandedBlockId: null, openNodeId: id, graphFocusNodeId: null })),
      activeTabId: 'e2e-tab-0',
      splitTabId: null,
      splitRatio: 50,
    }))`);
    await cdp.navigate(`${baseUrl}/`);
    await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 60 && document.querySelectorAll('.ws-tab').length < ${nodeIds.length}; i++) await sleep(100);
      for (let i = 0; i < 60 && !document.querySelector('.page-title-input'); i++) await sleep(100);
      await sleep(400);
    })()`);
  };
  const pageTitle = () => cdp.eval<string | null>(`document.querySelector('.page-title-input')?.value ?? null`);

  await test("61. [E] Unsaved title and text are saved when the page changes before blur", async () => {
    const a = (await post(`${wsPath}/nodes`, { title: "E61 Alpha", parent_id: fixture.spaceId, view_mode: "text", body_md: "First line\n\nGo to [[E61 Beta]]\n" })) as any;
    const b = (await post(`${wsPath}/nodes`, { title: "E61 Beta", parent_id: fixture.spaceId, view_mode: "text", body_md: "Beta body\n" })) as any;
    await openTabs([a.id, b.id]);
    assert((await pageTitle()) === "E61 Alpha", `should start on E61 Alpha: ${await pageTitle()}`);

    // Title typed, then Alt+] to the next tab without leaving the field.
    const switched = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const input = document.querySelector('.page-title-input');
      input.focus();
      input.value = 'E61 Alpha renamed';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: ']', code: 'BracketRight', altKey: true, bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && document.querySelector('.page-title-input')?.value !== 'E61 Beta'; i++) await sleep(100);
      await sleep(800);
      return document.querySelector('.page-title-input')?.value;
    })()`);
    assert(switched === "E61 Beta", `Alt+] should show E61 Beta: ${switched}`);
    const alpha1 = await getNode(a.id);
    const beta1 = await getNode(b.id);
    assert(alpha1.title === "E61 Alpha renamed", `the typed title was lost: ${alpha1.title}`);
    assert(beta1.title === "E61 Beta", `the next page was renamed instead: ${beta1.title}`);

    // Text typed, then a [[link]] clicked within the 600 ms save delay.
    await cdp.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '[', code: 'BracketLeft', altKey: true, bubbles: true, cancelable: true }))`);
    await Bun.sleep(600);
    assert((await pageTitle()) === "E61 Alpha renamed", `Alt+[ should go back: ${await pageTitle()}`);
    await cdp.eval(`(async () => {
      const host = document.querySelector('.md-cm-host');
      host.dispatchEvent(new CustomEvent('trackr:editor-focus-edge', { detail: { edge: 'start', vimInsert: 'i' } }));
      await new Promise(r => setTimeout(r, 150));
    })()`);
    await cdp.send("Input.insertText", { text: "Typed fast. " });
    const clicked = await cdp.eval(`(async () => {
      const link = Array.from(document.querySelectorAll('.cm-md-wikilink')).find(el => el.textContent.includes('E61 Beta'));
      if (!link) return 'no link';
      link.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      for (let i = 0; i < 30 && document.querySelector('.page-title-input')?.value !== 'E61 Beta'; i++) await new Promise(r => setTimeout(r, 100));
      return document.querySelector('.page-title-input')?.value;
    })()`);
    assert(clicked === "E61 Beta", `clicking the link should open E61 Beta: ${clicked}`);
    await Bun.sleep(1200);
    const alpha2 = await getNode(a.id);
    const beta2 = await getNode(b.id);
    assert(String(alpha2.body_md).includes("Typed fast. First line"), `the typed text was lost: ${JSON.stringify(alpha2.body_md)}`);
    assert(beta2.body_md === "Beta body\n", `the link target's body changed: ${JSON.stringify(beta2.body_md)}`);
    const shown = await cdp.eval<string>(`document.querySelector('.page-editor-wrap .cm-content')?.textContent ?? ''`);
    assert(shown.includes("Beta body") && !shown.includes("Typed fast"), `the editor should show E61 Beta's text: ${shown}`);

    // Title typed in the split pane, then the pane closed (Alt+W) without leaving the field.
    await resetBrowserState();
    const tab = (id: string, openNodeId: number) => ({
      id, containerId: fixture.spaceId, containerTab: "layout", expandedBlockId: null, openNodeId,
    });
    const saved = {
      url: baseUrl, workspaceId: fixture.wsId,
      tabs: [tab("t_e61_left", a.id), tab("t_e61_right", b.id)],
      activeTabId: "t_e61_left", splitTabId: "t_e61_right", splitRatio: 50,
    };
    await cdp.eval(`Object.keys(localStorage).filter((k) => k.startsWith('trackr.tabs.v1@')).forEach((k) => localStorage.removeItem(k)); localStorage.setItem('trackr.tabs.v1', ${JSON.stringify(JSON.stringify(saved))})`);
    await cdp.navigate(baseUrl);
    const closed = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const titleIn = (sel) => document.querySelector(sel + ' .page-header[data-view="text"] .page-title-input');
      for (let i = 0; i < 60 && !(titleIn('.canvas-split-pane') && titleIn('.canvas-primary-pane')); i++) await sleep(100);
      await sleep(300);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '\\\\', code: 'Backslash', altKey: true, bubbles: true, cancelable: true }));
      await sleep(120);
      const input = titleIn('.canvas-split-pane');
      input.value = 'E61 Beta renamed';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', altKey: true, bubbles: true, cancelable: true }));
      await sleep(800);
      return document.querySelector('.canvas-split-pane') ? 'split still open' : null;
    })()`);
    assert(closed === null, `Alt+W should close the split pane: ${closed}`);
    const beta3 = await getNode(b.id);
    assert(beta3.title === "E61 Beta renamed", `the title typed before the pane closed was lost: ${beta3.title}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("62. [E] A paste upload finishes in the page it started in after switching pages", async () => {
    const a = (await post(`${wsPath}/nodes`, { title: "E62 Alpha", parent_id: fixture.spaceId, view_mode: "text", body_md: "Alpha text\n" })) as any;
    const b = (await post(`${wsPath}/nodes`, { title: "E62 Beta", parent_id: fixture.spaceId, view_mode: "text", body_md: "Beta text\n" })) as any;
    await openTabs([a.id, b.id]);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      // Hold blob uploads back so the page can change while one runs.
      const realFetch = window.fetch;
      window.fetch = async (input, init) => {
        if (String(input).includes('/blobs?')) await sleep(1500);
        return realFetch(input, init);
      };
      try {
        const host = document.querySelector('.md-cm-host');
        host.dispatchEvent(new CustomEvent('trackr:editor-focus-edge', { detail: { edge: 'end', vimInsert: 'i' } }));
        await sleep(150);
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([png], 'e62-shot.png', { type: 'image/png' }));
        document.querySelector('.page-editor-wrap .cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        await sleep(100);
        const placeholderShown = document.querySelector('.page-editor-wrap .cm-content').textContent.includes('uploading e62-shot.png');
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ']', code: 'BracketRight', altKey: true, bubbles: true, cancelable: true }));
        for (let i = 0; i < 30 && document.querySelector('.page-title-input')?.value !== 'E62 Beta'; i++) await sleep(100);
        await sleep(2500);
        return { placeholderShown, title: document.querySelector('.page-title-input')?.value, betaShown: document.querySelector('.page-editor-wrap .cm-content').textContent };
      } finally {
        window.fetch = realFetch;
      }
    })()`);
    assert(res.placeholderShown && res.title === "E62 Beta", `paste/switch setup failed: ${JSON.stringify(res)}`);
    const alpha = await getNode(a.id);
    const beta = await getNode(b.id);
    assert(/!\[e62-shot\.png\]\([^)]+\)/.test(alpha.body_md) && !alpha.body_md.includes("uploading"), `the image should replace the placeholder in E62 Alpha: ${JSON.stringify(alpha.body_md)}`);
    assert(beta.body_md === "Beta text\n" && !String(res.betaShown).includes("e62-shot"), `the image landed in E62 Beta: ${JSON.stringify(beta.body_md)} / ${res.betaShown}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("63. [E] Renaming a page rewrites links from the server copy and refuses titles that break links", async () => {
    const a = (await post(`${wsPath}/nodes`, { title: "E63 Target", parent_id: fixture.spaceId, view_mode: "text", body_md: "Target text\n" })) as any;
    const c = (await post(`${wsPath}/nodes`, { title: "E63 Linker", parent_id: fixture.spaceId, view_mode: "text", body_md: "See [[E63 Target]] and [[E63 Target#Goals|goals]]\n" })) as any;
    await openTabs([a.id]);
    // Edited elsewhere (MCP, automation) after the app loaded its copy.
    await api("PATCH", `${wsPath}/nodes/${c.id}`, { body_md: "See [[E63 Target]] and [[E63 Target#Goals|goals]]\nExternal edit\n" });
    const rename = (title: string) => cdp.eval(`(async () => {
      const input = document.querySelector('.page-title-input');
      input.focus();
      input.value = ${JSON.stringify(title)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 50));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 1200));
      return document.querySelector('.page-title-input')?.value;
    })()`);
    await rename("E63 Renamed");
    const linker = await getNode(c.id);
    assert(
      linker.body_md === "See [[E63 Renamed]] and [[E63 Renamed#Goals|goals]]\nExternal edit\n",
      `links should be rewritten on the latest body: ${JSON.stringify(linker.body_md)}`,
    );
    assert((await getNode(a.id)).title === "E63 Renamed", "the page should be renamed");

    const shown = await rename("E63 [bad] | name");
    const after = await getNode(a.id);
    assert(after.title === "E63 Renamed" && shown === "E63 Renamed", `a title with [ ] | should be refused: ${after.title} / ${shown}`);
    const err = await cdp.eval<string>(`document.body.textContent.includes("Page titles can't contain")`);
    assert(err, "refusing the title should explain why");
    assert((await getNode(c.id)).body_md.includes("[[E63 Renamed]]"), "links should stay intact");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("64. [E] A paste upload still finishes in its page after that page's tab is closed", async () => {
    const a = (await post(`${wsPath}/nodes`, { title: "E64 Alpha", parent_id: fixture.spaceId, view_mode: "text", body_md: "Alpha text\n" })) as any;
    const b = (await post(`${wsPath}/nodes`, { title: "E64 Beta", parent_id: fixture.spaceId, view_mode: "text", body_md: "Beta text\n" })) as any;
    // Alpha is the only tab, so closing it unmounts the page view mid-upload.
    await openTabs([a.id]);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const realFetch = window.fetch;
      window.fetch = async (input, init) => {
        if (String(input).includes('/blobs?')) await sleep(1500);
        return realFetch(input, init);
      };
      try {
        const host = document.querySelector('.md-cm-host');
        host.dispatchEvent(new CustomEvent('trackr:editor-focus-edge', { detail: { edge: 'end', vimInsert: 'i' } }));
        await sleep(150);
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([png], 'e64-shot.png', { type: 'image/png' }));
        document.querySelector('.page-editor-wrap .cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        await sleep(100);
        const placeholderShown = document.querySelector('.page-editor-wrap .cm-content').textContent.includes('uploading e64-shot.png');
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', altKey: true, bubbles: true, cancelable: true }));
        for (let i = 0; i < 30 && document.querySelector('.page-title-input'); i++) await sleep(100);
        const titleAfterClose = document.querySelector('.page-title-input')?.value ?? null;
        await sleep(2500);
        return { placeholderShown, titleAfterClose };
      } finally {
        window.fetch = realFetch;
      }
    })()`);
    assert(res.placeholderShown && res.titleAfterClose === null, `paste/close setup failed: ${JSON.stringify(res)}`);
    const alpha = await getNode(a.id);
    const beta = await getNode(b.id);
    assert(/!\[e64-shot\.png\]\([^)]+\)/.test(alpha.body_md) && !alpha.body_md.includes("uploading"), `the image should replace the placeholder in E64 Alpha: ${JSON.stringify(alpha.body_md)}`);
    assert(beta.body_md === "Beta text\n", `E64 Beta should be untouched: ${JSON.stringify(beta.body_md)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });


  await test("71. [R] A report step built in the editor takes a date from an input; a palette run attaches the file and downloads it", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "R71 Hub", view_mode: "text" })) as { id: number };
    const page = (await post(`${wsPath}/nodes`, { title: "R71 Timesheets", parent_id: hub.id, view_mode: "text" })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "R71 January task", parent_id: hub.id, props: { _collection: "r_work", day: "2026-01-02" } });
    await post(`${wsPath}/nodes`, { title: "R71 March task", parent_id: hub.id, props: { _collection: "r_work", day: "2026-03-02" } });
    const report = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "report",
      config_dcf: encodeReportConfig({ name: "R71 Hours", kind: "markdown", docSpec: r71Spec as any }),
    })) as { id: number };
    await openPage(hub.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const waitFor = async (sel) => { for (let i = 0; i < 50 && !document.querySelector(sel); i++) await sleep(100); return document.querySelector(sel); };
      const type = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
      const choose = (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
      const button = (root, text) => Array.from(root.querySelectorAll('button')).find(b => (b.textContent || '').includes(text));
      const field = (root, label) => Array.from(root.querySelectorAll('.field')).find(f => f.querySelector('label span')?.textContent === label);
      // The palette opens the Automations page.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && !document.querySelector('.cmd-input'); i++) await new Promise(r => setTimeout(r, 100));
      const cmdInput = document.querySelector('.cmd-input');
      cmdInput.value = 'Open Automations';
      cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 150));
      cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const pageEl = await waitFor('.auto-page');
      if (!pageEl) return { step: 'page' };
      button(pageEl, 'New automation').click();
      const ed = await waitFor('.auto-editor');
      if (!ed) return { step: 'editor' };
      type(ed.querySelector('.model-identity-grid input'), 'R71 Report');
      button(ed, '+ Field').click();
      await sleep(50);
      const row = ed.querySelector('.auto-input-row');
      type(row.querySelector('input'), 'Start');
      choose(row.querySelector('select'), 'date');
      ed.querySelector('.auto-step-head button[title="Remove step"]').click();
      await sleep(50);
      button(ed.querySelector('.auto-add-steps'), 'Generate a report').click();
      await sleep(50);
      const step = ed.querySelector('.auto-step');
      if (!step) return { step: 'add-step', steps: Array.from(ed.querySelectorAll('.auto-add-steps button')).map(b => b.textContent) };
      const saveOptions = Array.from(field(step, 'Save the file').querySelectorAll('option')).map(o => o.value);
      choose(field(step, 'Report').querySelector('select'), '${report.id}');
      await sleep(80);
      const paramRows = Array.from(step.querySelectorAll('.auto-report-params .auto-pair-row:not(.auto-pair-head)'));
      const paramLabel = paramRows[0]?.querySelector('.auto-param-name')?.textContent ?? null;
      type(paramRows[0].querySelector('input'), '{{input.start}}');
      choose(field(step, 'Save the file').querySelector('select'), 'page');
      await sleep(50);
      // The page picker searches: words in any order, then Enter picks the first match.
      const pagePick = field(step, 'Page').querySelector('input');
      pagePick.dispatchEvent(new FocusEvent('focus'));
      type(pagePick, 'timesheets r71');
      await sleep(50);
      const pageMatches = Array.from(step.querySelectorAll('.auto-search-option')).map(o => o.textContent);
      pagePick.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await sleep(50);
      const pagePicked = pagePick.value;
      const vars = Array.from(ed.querySelectorAll('.auto-var')).map(v => v.textContent);
      ed.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && document.querySelector('.auto-editor'); i++) await sleep(100);
      if (document.querySelector('.auto-editor')) return { step: 'save', error: document.querySelector('.auto-editor .error-banner')?.textContent };

      // Run it from the palette, catching the download.
      const files = [];
      const names = [];
      const realCreate = URL.createObjectURL;
      const realClick = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = (blob) => { files.push(blob); return realCreate.call(URL, blob); };
      HTMLAnchorElement.prototype.click = function () { if (this.download) { names.push(this.download); return; } return realClick.call(this); };
      try {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
        const input = await waitFor('.cmd-input');
        if (!input) return { step: 'palette' };
        type(input, 'Run: R71 Report');
        await sleep(120);
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        let prompt = null;
        for (let i = 0; i < 50 && !prompt; i++) {
          await sleep(100);
          prompt = Array.from(document.querySelectorAll('form.modal')).find(f => (f.querySelector('h3')?.textContent || '').includes('R71 Report'));
        }
        if (!prompt) return { step: 'prompt' };
        await sleep(150);
        type(prompt.querySelector('input[type=date]'), '2026-02-01');
        await sleep(50);
        prompt.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        for (let i = 0; i < 150 && names.length === 0; i++) await sleep(100);
        if (names.length === 0) return { step: 'download', toast: document.querySelector('.toast-pill')?.textContent ?? null, promptError: document.querySelector('form.modal .error-banner')?.textContent ?? null };
        const downloaded = files.length ? await files[files.length - 1].text() : null;

        // The history links the file.
        button(document.querySelector('.auto-tabs'), 'History').click();
        await sleep(100);
        const entry = Array.from(document.querySelectorAll('.run-log-entry')).find(e => e.textContent.includes('R71 Report'));
        entry?.querySelector('.run-log-row')?.click();
        await sleep(100);
        const link = entry?.querySelector('a.run-log-file');
        return { step: 'done', saveOptions, paramLabel, vars, pageMatches, pagePicked, names, downloaded, href: link?.getAttribute('href') ?? null, linkName: link?.getAttribute('download') ?? null };
      } finally {
        URL.createObjectURL = realCreate;
        HTMLAnchorElement.prototype.click = realClick;
      }
    })()`);
    assert(res.step === "done", `Report step flow failed: ${JSON.stringify(res)} ${cdp.errors.join("; ")}`);
    assert(JSON.stringify(res.saveOptions) === JSON.stringify(["page", "download"]), `A manual run offers no item to attach to: ${JSON.stringify(res.saveOptions)}`);
    assert(typeof res.paramLabel === "string" && res.paramLabel.startsWith("Start") && res.paramLabel.includes("default 2026-01-01"), `Param row: ${JSON.stringify(res.paramLabel)}`);
    assert(res.vars.includes("{{steps.<n>.file_url}}"), `Values help lists the file: ${JSON.stringify(res.vars)}`);
    assert(res.pageMatches.length === 1 && res.pageMatches[0].startsWith("R71 Timesheets") && res.pagePicked.startsWith("R71 Timesheets"), `The page search should find and pick R71 Timesheets: ${JSON.stringify({ m: res.pageMatches, p: res.pagePicked })}`);

    const atts = ((await api("GET", `${wsPath}/blobs?node_id=${page.id}`)) as { attachments: any[] }).attachments;
    const r71Runs = ((await api("GET", `${wsPath}/automation-runs?limit=5`)) as { runs: any[] }).runs.filter((r) => r.automation_name === "R71 Report");
    assert(atts.length === 1 && atts[0].filename === "r71-hours.md", `The file should be attached to the page: ${JSON.stringify({ atts, runs: r71Runs })}`);
    const content = await (await fetch(`${baseUrl}${atts[0].url}`)).text();
    assert(content.includes("Hours since 2026-02-01") && content.includes("R71 March task") && !content.includes("R71 January task"), `The input should reach the report's date param: ${content}`);
    assert(res.names.length === 1 && res.names[0] === "r71-hours.md" && res.downloaded === content, `The run from the app should download the file: ${JSON.stringify({ names: res.names, downloaded: res.downloaded })}`);
    assert(res.href?.includes(atts[0].hash) && res.linkName === "r71-hours.md", `The history should link the file: ${JSON.stringify(res)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("72. [R] Page settings lists the page's automations and opens the full page", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "R72 Hub", view_mode: "text" })) as { id: number };
    const other = (await post(`${wsPath}/nodes`, { title: "R72 Elsewhere", view_mode: "text" })) as { id: number };
    await post(`${wsPath}/containers/${hub.id}/blocks`, automationBlock({ name: "R72 Mine", trigger: { kind: "manual" }, steps: [{ kind: "notify", message: "hi" }] }));
    await post(`${wsPath}/containers/${other.id}/blocks`, automationBlock({ name: "R72 Theirs", trigger: { kind: "manual" }, steps: [{ kind: "notify", message: "hi" }] }));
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
      const tabs = await waitFor('.csettings-tabs');
      if (!tabs) return { step: 'settings' };
      const tab = Array.from(tabs.querySelectorAll('.csettings-tab')).find(b => b.textContent.includes('Automations'));
      if (!tab) return { step: 'tab' };
      const badge = tab.querySelector('.csettings-badge')?.textContent ?? null;
      tab.click();
      await waitFor('.auto-settings');
      await sleep(100);
      const rows = Array.from(document.querySelectorAll('.auto-settings .auto-row-title strong')).map(e => e.textContent);
      const newBtn = Array.from(document.querySelectorAll('.auto-settings button')).find(b => b.textContent.includes('New automation'));
      newBtn?.click();
      const editor = Boolean(await waitFor('.auto-editor'));
      document.querySelector('.auto-editor .modal-head .icon-btn')?.click();
      for (let i = 0; i < 20 && document.querySelector('.auto-editor'); i++) await sleep(50);
      Array.from(document.querySelectorAll('.auto-settings button')).find(b => b.textContent.includes('All automations, history and secrets'))?.click();
      const page = Boolean(await waitFor('.auto-page'));
      return { step: 'done', badge, rows, editor, page };
    })()`);
    assert(res.step === "done", `Settings flow failed: ${JSON.stringify(res)}`);
    assert(res.badge === "1" && JSON.stringify(res.rows) === JSON.stringify(["R72 Mine"]), `Only this page's automations: ${JSON.stringify(res)}`);
    assert(res.editor && res.page, `New automation and the full page should open: ${JSON.stringify(res)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("73. [R] The palette's Open Automations opens the Automations page", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "R73 Hub", view_mode: "text" })) as { id: number };
    await openPage(hub.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const before = Boolean(document.querySelector('.auto-page'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      let input = null;
      for (let i = 0; i < 30 && !input; i++) { await sleep(100); input = document.querySelector('.cmd-input'); }
      if (!input) return { step: 'palette' };
      input.value = 'Open Automations';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(120);
      const top = document.querySelector('.cmd-item.active .cmd-item-label, .cmd-item .cmd-item-label')?.textContent?.trim() ?? null;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      let page = false;
      for (let i = 0; i < 40 && !page; i++) { await sleep(100); page = Boolean(document.querySelector('.auto-page')); }
      return { step: 'done', before, top, page };
    })()`);
    assert(res.step === "done" && !res.before && res.page, `Open Automations should open the page: ${JSON.stringify(res)}`);
    assert(res.top === "Open Automations", `It should be the top match: ${JSON.stringify(res)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("74. [R] + New report and the palette's New Report open a blank report in the Studio", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "R74 Hub", view_mode: "text" })) as { id: number };
    await openPage(hub.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const waitFor = async (sel) => { for (let i = 0; i < 50 && !document.querySelector(sel); i++) await sleep(100); return document.querySelector(sel); };
      const closeStudio = async () => {
        document.querySelector('.studio-modal .modal-head .icon-btn, .studio-modal button[title="Close"]')?.click();
        for (let i = 0; i < 20 && document.querySelector('.studio-modal'); i++) await sleep(50);
        return !document.querySelector('.studio-modal');
      };
      // The palette opens the page's settings.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && !document.querySelector('.cmd-input'); i++) await new Promise(r => setTimeout(r, 100));
      const cmdInput = document.querySelector('.cmd-input');
      cmdInput.value = 'Page settings';
      cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 150));
      cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const tabs = await waitFor('.csettings-tabs');
      if (!tabs) return { step: 'settings' };
      Array.from(tabs.querySelectorAll('.csettings-tab')).find(b => b.textContent.includes('Reports'))?.click();
      const starters = await waitFor('.reports-starters');
      if (!starters) return { step: 'reports' };
      const pills = Array.from(starters.querySelectorAll('.preset-pill')).map(b => b.textContent.trim());
      Array.from(starters.querySelectorAll('button')).find(b => b.textContent.trim() === 'Studio' || b.textContent.includes('New report'))?.click();
      const studio = await waitFor('.studio-modal');
      const buttonName = studio?.querySelector('.studio-name-input')?.value ?? null;
      const closedFirst = await closeStudio();

      // From anywhere on the page: Ctrl+P → New Report.
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      const input = await waitFor('.cmd-input');
      if (!input) return { step: 'palette' };
      input.value = 'New Report';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(120);
      const top = document.querySelector('.cmd-item.active .cmd-item-label, .cmd-item .cmd-item-label')?.textContent?.trim() ?? null;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const studio2 = await waitFor('.studio-modal');
      const paletteName = studio2?.querySelector('.studio-name-input')?.value ?? null;
      await closeStudio();
      return { step: 'done', pills, buttonName, closedFirst, top, paletteName };
    })()`);
    assert(res.step === "done", `New report flow failed: ${JSON.stringify(res)}`);
    assert(JSON.stringify(res.pills) === JSON.stringify(["▣ Invoice", "⊞ Work log", "Σ Summary"]), `Templates stay next to the button: ${JSON.stringify(res.pills)}`);
    assert(res.buttonName === "R74 Hub report" && res.closedFirst, `+ New report should open a blank report: ${JSON.stringify(res)}`);
    assert(res.top === "New Report" && res.paletteName === "R74 Hub report", `The palette should open a blank report too: ${JSON.stringify(res)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("75. [V] Plain V toggles Views popup, Shift+V cycles views (Ctrl+V doesn't); Alt+V adds a view", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "V75 Hub", view_mode: "text" })) as { id: number };
    const views = [
      { id: "v75_all", name: "V75 All", type: "table", filters: [], sortField: "title", sortDir: "asc" },
      { id: "v75_board", name: "V75 Board", type: "board", filters: [], sortField: "title", sortDir: "asc" },
    ];
    const blk = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({ title: "V75 Tasks", scope: "local", collection_tag: "v75", view: "table", views_json: JSON.stringify(views), active_view: "v75_all" }),
    })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "V75 Row", parent_id: hub.id, props: { _collection: "v75", status: "open" } });
    await openPage(hub.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const current = () => document.querySelector('.base-wrap .base-view-trigger span:nth-child(2)')?.textContent?.trim() ?? null;
      const key = (k, opts = {}) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
      for (let i = 0; i < 40 && !document.querySelector('.base-wrap tbody tr'); i++) await sleep(100);
      document.querySelector('.base-wrap tbody tr')?.click();
      await sleep(150);
      const start = current();
      key('v', { code: 'KeyV', ctrlKey: true });
      await sleep(200);
      const afterCtrlV = current();
      key('v', { code: 'KeyV' });
      await sleep(200);
      const viewsPopupOpened = Boolean(document.querySelector('.base-wrap .views-popover'));
      key('v', { code: 'KeyV' });
      await sleep(150);
      const viewsPopupClosed = !document.querySelector('.base-wrap .views-popover');
      key('V', { code: 'KeyV', shiftKey: true });
      await sleep(200);
      const afterShiftV = current();

      key('√', { code: 'KeyV', altKey: true });
      let input = null;
      for (let i = 0; i < 20 && !input; i++) { await sleep(50); input = document.querySelector('.base-wrap .popover-subform input'); }
      if (!input) return { step: 'alt-v', start, afterCtrlV, viewsPopupOpened, viewsPopupClosed, afterShiftV };
      await sleep(50);
      const focused = document.activeElement === input;
      input.value = 'V75 Mine';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      await sleep(50);
      const pickedType = document.querySelector('.base-wrap .popover-subform .layout-pill.active')?.textContent?.trim() ?? null;
      input.form.requestSubmit();
      await sleep(400);
      const afterAdd = current();
      const popoverGone = !document.querySelector('.base-wrap .popover-subform');
      key('V', { code: 'KeyV', shiftKey: true });
      await sleep(200);
      const afterNextShiftV = current();
      return { step: 'done', start, afterCtrlV, viewsPopupOpened, viewsPopupClosed, afterShiftV, focused, pickedType, afterAdd, popoverGone, afterNextShiftV };
    })()`);
    assert(res.step === "done", `Keyboard view flow failed: ${JSON.stringify(res)}`);
    assert(res.start === "V75 All" && res.afterCtrlV === "V75 All", `Ctrl+V with nothing copied must not switch views: ${JSON.stringify(res)}`);
    assert(res.viewsPopupOpened && res.viewsPopupClosed, `Plain V should toggle the Views popup: ${JSON.stringify(res)}`);
    assert(res.afterShiftV === "V75 Board", `Shift+V should switch to the next view: ${JSON.stringify(res)}`);
    assert(res.focused && res.pickedType?.includes("Tracker"), `Alt+V should focus the name and ↑↓ pick the type: ${JSON.stringify(res)}`);
    assert(res.afterAdd === "V75 Mine" && res.popoverGone, `Enter should add and show the new view: ${JSON.stringify(res)}`);
    assert(res.afterNextShiftV === "V75 All", `Keys should return to the collection after adding: ${JSON.stringify(res)}`);
    const list = ((await api("GET", `${wsPath}/containers/${hub.id}/blocks`)) as any);
    const saved = ((Array.isArray(list) ? list : list.blocks) as any[]).find((b) => b.id === blk.id);
    const savedViews = JSON.parse(parseFlatDcf(String(saved.config_dcf)).views_json || "[]");
    assert(savedViews.some((v: any) => v.name === "V75 Mine" && v.type === "tracker"), `The new view should be saved: ${JSON.stringify(savedViews)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("76. [J] j on the last line of page text with no block below keeps the cursor there", async () => {
    const body = "# J76\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n1. First\n2. Last line";
    const hub = (await post(`${wsPath}/nodes`, { title: "J76 Hub", view_mode: "text", body_md: body })) as { id: number };
    await openPage(hub.id);
    const ready = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('.node-page-shell .page-editor-wrap .cm-content'); i++) await sleep(100);
      const content = document.querySelector('.node-page-shell .page-editor-wrap .cm-content');
      const view = content?.cmView?.view ?? content?.cmTile?.view;
      if (!view) return JSON.stringify({ body: !!document.querySelector('.node-page-shell .page-editor-wrap'), cms: document.querySelectorAll('.cm-content').length, title: document.title, h: document.querySelector('h1')?.textContent });
      view.focus();
      view.dispatch({ selection: { anchor: view.state.doc.line(view.state.doc.lines - 1).from } });
      await sleep(100);
      window.__j76 = () => {
        const head = view.state.selection.main.head;
        return {
          line: view.state.doc.lineAt(head).number,
          lines: view.state.doc.lines,
          inEditor: Boolean(document.activeElement?.closest('.page-editor-wrap')),
        };
      };
      return true;
    })()`);
    assert(ready === true, `J76 page text editor did not mount: ${ready}`);
    const presses: unknown[] = [];
    for (const key of ["j", "j", "j", "ArrowDown"]) {
      const code = key === "j" ? "KeyJ" : "ArrowDown";
      const vk = key === "j" ? 74 : 40;
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...(key === "j" ? { text: "j" } : {}) });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
      await Bun.sleep(150);
      presses.push(await cdp.eval("window.__j76()"));
    }
    const last = presses[presses.length - 1] as { line: number; lines: number; inEditor: boolean };
    assert(
      presses.every((p: any) => p.inEditor) && last.line === last.lines,
      `j past the last line should stay on it with focus kept: ${JSON.stringify(presses)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });


  await test("77. [J] k and j walk past tables, math, note embeds and collections one line at a time", async () => {
    await post(`${wsPath}/nodes`, { title: "J77 Target", body_md: "# Sec\nhello" });
    const doc = (await post(`${wsPath}/nodes`, { title: "J77 Doc", body_md: "x", view_mode: "text" })) as { id: number };
    const blk = (await post(`${wsPath}/containers/${doc.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({ title: "J77 Rows", scope: "local", collection_tag: "j77", view: "table" }),
    })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "J77 Row", parent_id: doc.id, props: { _collection: "j77" } });
    const body = `L1 text\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nL7 text\n\n$$\nx^2\n$$\n\nL13 text\n\n![[J77 Target]]\n\nL17 text\n\n:::trackr-embed ${blk.id}:::\n\nL21 text\nL22 last`;
    await api("PATCH", `${wsPath}/nodes/${doc.id}`, { body_md: body });
    await openPage(doc.id);
    const ready = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('.cm-embed-slot .base-wrap'); i++) await sleep(100);
      await sleep(300);
      const c = document.querySelector('.page-editor-wrap .cm-content');
      const v = c?.cmView?.view ?? c?.cmTile?.view ?? c?.cmTile?.root?.view;
      if (!v) return false;
      v.focus();
      v.dispatch({ selection: { anchor: v.state.doc.line(22).from } });
      return true;
    })()`);
    assert(ready === true, "J77 editor did not mount");
    const up = await walkKeys(Array(17).fill("k"));
    const down = await walkKeys(Array(17).fill("j"));
    const lines = (trail: string[]) => trail.filter((t) => t.startsWith("page:")).map((t) => Number(t.slice(5)));
    const upLines = lines(up);
    const downLines = lines(down);
    const textLines = [21, 17, 13, 7, 1];
    assert(
      upLines.every((n, i) => i === 0 || n < upLines[i - 1]) && textLines.every((n) => upLines.includes(n)) && up.includes("card"),
      `k should step up one line at a time and stop on the collection: ${JSON.stringify(up)}`,
    );
    assert(
      downLines.every((n, i) => i === 0 || n > downLines[i - 1]) && [21, 17, 13, 7, 22].every((n) => downLines.includes(n)) && down.includes("card"),
      `j should step down one line at a time and stop on the collection: ${JSON.stringify(down)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("78. [J] j and k on a page walk properties, page text and its blocks without dropping focus", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "J78 Hub", view_mode: "text", body_md: "One\nTwo", props: { status: "open" } })) as { id: number };
    await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({ title: "J78 Rows", scope: "local", collection_tag: "j78", view: "table" }),
    });
    await openPage(hub.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.cm-embed-slot .base-wrap'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    const down = await walkKeys(["j", "j", "j", "j", "j", "j", "j", "j"]);
    const up = await walkKeys(["k", "k", "k", "k", "k", "k", "k"]);
    assert(
      JSON.stringify(down) === JSON.stringify(["title", "prop:0", "prop:1", "page:1", "page:2", "page:3", "card", "page:5"]),
      `j should walk properties, page text, then the block: ${JSON.stringify(down)}`,
    );
    assert(
      JSON.stringify(up) === JSON.stringify(["card", "page:3", "page:2", "page:1", "prop:1", "prop:0", "title"]),
      `k should walk back up past the block and the properties to the title: ${JSON.stringify(up)}`,
    );

    // With no properties and no blocks, the page text keeps focus at the bottom; k at the top goes to the title.
    const bare = (await post(`${wsPath}/nodes`, { title: "J78 Bare", view_mode: "text", body_md: "One\nTwo" })) as { id: number };
    await openPage(bare.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.page-editor-wrap .cm-content'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    const bareTrail = await walkKeys(["j", "j", "j", "j", "j", "k", "k", "k", "k", "k"]);
    assert(
      JSON.stringify(bareTrail) === JSON.stringify(["title", "prop:0", "page:1", "page:2", "page:2", "page:1", "prop:0", "title", "title", "title"]),
      `Page text with nothing below should keep focus, and k at the top should reach the title: ${JSON.stringify(bareTrail)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("79. [J] j past a collection's last row goes to the next block; k past its first row goes back up", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "J79 Hub", view_mode: "text", body_md: "Intro" })) as { id: number };
    const stack: number[] = [];
    for (const tag of ["J79 First", "J79 Second"]) {
      const slug = tag.toLowerCase().replace(" ", "_");
      stack.push(((await post(`${wsPath}/containers/${hub.id}/blocks`, {
        kind: "collection",
        config_dcf: encodeFlatDcf({ title: tag, scope: "local", collection_tag: slug, view: "table", sort_field: "title", sort_dir: "asc" }),
      })) as { id: number }).id);
      for (const n of [1, 2]) await post(`${wsPath}/nodes`, { title: `${tag} ${n}`, parent_id: hub.id, props: { _collection: slug } });
    }
    await api("PATCH", `${wsPath}/nodes/${hub.id}`, { body_md: `Intro\n\n:::trackr-row 12:${stack.join(",")}:::\n` });
    await openPage(hub.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && document.querySelectorAll('.base-wrap tbody tr').length < 4; i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    const trail = await walkKeys(["j", "j", "j", "j", "j", "Enter", "j", "j", "Enter", "j", "j", "k", "k", "Enter", "k", "k", "k"]);
    // The two blocks share a row's stack; j past the first's last row reaches the second.
    const expected = [
      "title", "prop:0", "page:1", "page:2", "card:J79 First",
      "row:J79 First 1", "row:J79 First 2", "card:J79 Second", "row:J79 Second 1", "row:J79 Second 2",
      "page:4", "card:J79 Second", "card:J79 First", "row:J79 First 1", "page:2", "page:1", "prop:0",
    ];
    assert(JSON.stringify(trail) === JSON.stringify(expected), `Hub collection exits went wrong: ${JSON.stringify(trail)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("80. [J] In reading view, j and k scroll the page text and k at the top returns to the properties", async () => {
    const lines = Array.from({ length: 200 }, (_, i) => `Line ${i + 1}`).join("\n");
    const doc = (await post(`${wsPath}/nodes`, { title: "J80 Doc", body_md: lines, view_mode: "text" })) as { id: number };
    await openPage(doc.id);
    const switched = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Live'))?.click();
      await sleep(200);
      const item = [...document.querySelectorAll('.popover-item')].find(b => b.textContent.includes('Reading view'));
      item?.click();
      await sleep(300);
      document.activeElement?.blur?.();
      window.__j80 = () => {
        const focused = document.querySelector('.node-page-shell .item-row-focused')?.getAttribute('data-item-slot') ?? 'text';
        return focused + '@' + Math.round(document.querySelector('.node-page-scroll')?.scrollTop ?? -1);
      };
      return Boolean(item);
    })()`);
    assert(switched === true, "Could not switch J80 to reading view");
    const trail: string[] = [];
    for (const key of ["j", "j", "j", "j", "j", "k", "k", "k", "k", "k"]) {
      const code = key === "j" ? "KeyJ" : "KeyK";
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: key === "j" ? 74 : 75, text: key });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: key === "j" ? 74 : 75 });
      await Bun.sleep(150);
      trail.push(String(await cdp.eval("window.__j80()")));
    }
    const expected = ["0@0", "1@0", "text@0", "text@80", "text@160", "text@80", "text@0", "1@0", "0@0", "0@0"];
    assert(JSON.stringify(trail) === JSON.stringify(expected), `Reading view j/k went wrong: ${JSON.stringify(trail)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });


  await test("81. [Esc] Escape steps out one level at a time on hubs, docs, item pages and peeks, and never leaves the page", async () => {
    // A page whose text starts with a block: row -> the block -> nothing.
    const hub = (await post(`${wsPath}/nodes`, { title: "E81 Hub", view_mode: "text" })) as { id: number };
    await tableBlock(hub.id, "E81 Rows", hub.id, 2);
    await openPage(hub.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.base-wrap tbody tr'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    const hubTrail = await pressLevels(["j", "j", "j", "Enter", "j", "Escape", "Escape", "Escape", "Escape"]);
    assert(
      JSON.stringify(hubTrail) === JSON.stringify([
        "E81 Hub prop", "E81 Hub prop", "E81 Hub card", "E81 Hub row:E81 Rows 1", "E81 Hub row:E81 Rows 2",
        "E81 Hub card", "E81 Hub none", "E81 Hub none", "E81 Hub none",
      ]),
      `Hub Escape ladder: ${JSON.stringify(hubTrail)}`,
    );

    // Doc: row -> card -> text -> out of the editor -> stays on the page.
    const doc = (await post(`${wsPath}/nodes`, { title: "E81 Doc", parent_id: hub.id, body_md: "x", view_mode: "text" })) as { id: number };
    const blk = await tableBlock(doc.id, "E81 Embed", doc.id, 2);
    await api("PATCH", `${wsPath}/nodes/${doc.id}`, { body_md: `Top\n\n:::trackr-embed ${blk}:::\n\nBottom` });
    await openPage(doc.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.cm-embed-slot .base-wrap tbody tr'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    const docTrail = await pressLevels(["j", "j", "j", "j", "j", "Enter", "Escape", "Escape", "Escape", "Escape"]);
    assert(
      JSON.stringify(docTrail.slice(4, 10)) === JSON.stringify([
        "E81 Doc card", "E81 Doc row:E81 Embed 1", "E81 Doc card", "E81 Doc text", "E81 Doc none", "E81 Doc none",
      ]),
      `Doc Escape ladder: ${JSON.stringify(docTrail)}`,
    );

    // Item page: highlighted property clears, then Escape stays on the page.
    const item = (await api("GET", `${wsPath}/nodes`) as any);
    const itemId = ((Array.isArray(item) ? item : item.nodes) as any[]).find((n) => n.title === "E81 Rows 1").id;
    await openPage(itemId);
    const itemTrail = await pressLevels(["j", "j", "Escape", "Escape"]);
    assert(
      JSON.stringify(itemTrail) === JSON.stringify(["E81 Rows 1 prop", "E81 Rows 1 prop", "E81 Rows 1 none", "E81 Rows 1 none"]),
      `Item page Escape ladder: ${JSON.stringify(itemTrail)}`,
    );

    // Peek: highlighted property -> peek -> back to the row it came from.
    await openPage(hub.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.base-wrap tbody tr'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    const peekTrail = await pressLevels(["j", "j", "j", "Enter", "C-Enter", "j", "Escape", "Escape"]);
    assert(
      peekTrail[4].startsWith("peek ") && peekTrail[5] === "peek E81 Hub prop" && peekTrail[6].startsWith("peek ") && !peekTrail[6].endsWith("prop") && peekTrail[7] === "E81 Hub row:E81 Rows 1",
      `Peek Escape ladder: ${JSON.stringify(peekTrail)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("82. [Esc] Timeline, tracker and chart stop at their ends, hand j/k on, and drop their highlight on Escape", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "E82 Hub", view_mode: "text" })) as { id: number };
    const above = await tableBlock(hub.id, "E82 Above", hub.id, 1);
    const stack: number[] = [];
    for (const type of ["timeline", "tracker", "chart"]) {
      const tag = `e82_${type}`;
      const views = [{ id: `${tag}_v`, name: type, type, filters: [], sortField: "title", sortDir: "asc", dateField: "date" }];
      const b = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
        kind: "collection",
        config_dcf: encodeFlatDcf({ title: `E82 ${type}`, scope: "local", collection_tag: tag, view: type, views_json: JSON.stringify(views), active_view: `${tag}_v` }),
      })) as { id: number };
      stack.push(b.id);
      for (const [n, date] of [[1, "2026-12-08"], [2, "2026-12-10"]] as const) {
        await post(`${wsPath}/nodes`, { title: `E82 ${type} ${n}`, parent_id: hub.id, props: { _collection: tag, date, done: n === 1 } });
      }
    }
    await api("PATCH", `${wsPath}/nodes/${hub.id}`, { body_md: `:::trackr-embed ${above}:::\n\n:::trackr-row 12:${stack.join(",")}:::\n` });
    await openPage(hub.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && document.querySelectorAll('[data-block-id]').length < 4; i++) await new Promise(r => setTimeout(r, 100)); await new Promise(r => setTimeout(r, 400)); document.activeElement?.blur?.(); })()`);
    const order = String(await cdp.eval(`[...document.querySelectorAll('[data-block-id]')].map(b => (b.textContent || '').match(/E82 \\w+/)?.[0]).join(',')`));
    assert(order === "E82 Above,E82 timeline,E82 tracker,E82 chart", `Unexpected block order: ${order}`);
    // Timeline: in, down to the end, on to the tracker block; Escape inside clears its row.
    // The views sit in one row's stack under the table, with a line of text below.
    const trail = await pressLevels([
      "j", "j", "j", "j", "j", "Enter", "j", "j",
      "Enter", "j", "Escape",
      "j", "Enter", "j", "j",
      "k", "k", "Enter", "k", "k", "k", "k",
    ]);
    const expected = [
      "E82 Hub prop", "E82 Hub prop", "E82 Hub card", "E82 Hub text",
      "E82 Hub card:E82 timeline", "E82 Hub row:E82 timeline 1", "E82 Hub row:E82 timeline 2", "E82 Hub card:E82 tracker",
      "E82 Hub row:E82 tracker 1", "E82 Hub row:E82 tracker 2", "E82 Hub card:E82 tracker",
      "E82 Hub card:E82 chart", "E82 Hub row:2026-12-08", "E82 Hub row:2026-12-10", "E82 Hub text",
      "E82 Hub card:E82 chart", "E82 Hub card:E82 tracker", "E82 Hub row:E82 tracker 1", "E82 Hub card:E82 timeline",
      "E82 Hub text", "E82 Hub card", "E82 Hub prop",
    ];
    assert(JSON.stringify(trail) === JSON.stringify(expected), `View edges and Escape went wrong: ${JSON.stringify(trail)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("83. [O] Shift+O on a page adds a container", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "G83 Hub", view_mode: "text" })) as { id: number };
    await tableBlock(hub.id, "G83 Rows", hub.id, 0);
    // Shift+O is the add-container key now.
    await openPage(hub.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('[data-block-id]'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "O", code: "KeyO", windowsVirtualKeyCode: 79, text: "O", modifiers: 8 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "O", code: "KeyO", windowsVirtualKeyCode: 79, modifiers: 8 });
    await Bun.sleep(200);
    const modal = String(await cdp.eval(`document.querySelector('.modal')?.textContent?.trim().slice(0, 40) ?? ''`));
    assert(modal.includes("Add Page Tile"), `Shift+O should open Add Page Tile: ${JSON.stringify(modal)}`);
    await cdp.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await Bun.sleep(200);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("84. [R] k reaches a page's title; Enter or Shift+R renames, Escape cancels", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "R84 Hub", view_mode: "text", props: { status: "open" } })) as { id: number };
    await openPage(hub.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.page-header[data-view="text"] .page-title-input'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    const key = async (k: string, shift = false) => {
      const code = k.length === 1 ? "Key" + k.toUpperCase() : k;
      const vk = k.length === 1 ? k.toUpperCase().charCodeAt(0) : k === "Enter" ? 13 : 27;
      const mods = shift ? { modifiers: 8 } : {};
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...mods, ...(k.length === 1 ? { text: k } : k === "Enter" ? { text: "\r" } : {}) });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, ...mods });
      await Bun.sleep(180);
      return String(await cdp.eval(FOCUS_DESC));
    };
    const type = async (text: string) => {
      await cdp.send("Input.insertText", { text });
      await Bun.sleep(120);
    };
    const title = async () => String(await cdp.eval(`document.querySelector('.page-header[data-view="text"] .page-title-input')?.value ?? ''`));
    const walk = [await key("j"), await key("k"), await key("k"), await key("j"), await key("k")];
    assert(JSON.stringify(walk) === JSON.stringify(["title", "title", "title", "prop:0", "title"]), `k should stop on the title: ${JSON.stringify(walk)}`);
    // Enter edits; Escape drops the draft and keeps the highlight.
    const editing = await key("Enter");
    await cdp.eval(`document.querySelector('.page-header[data-view="text"] .page-title-input').select()`);
    await type("Dropped");
    const cancelled = await key("Escape");
    assert(editing === "title-edit" && cancelled === "title" && (await title()) === "R84 Hub", `Escape should cancel the rename: ${editing} ${cancelled} ${await title()}`);
    // Shift+R edits from anywhere; Enter saves.
    await key("Escape");
    const renaming = await key("R", true);
    await type("R84 Renamed");
    const saved = await key("Enter");
    await Bun.sleep(300);
    const stored = (await api("GET", `${wsPath}/nodes/${hub.id}`)) as { title: string };
    // Enter saves the title and goes on into the page text, as it does on every text page.
    assert(renaming === "title-edit" && saved === "page:1" && stored.title === "R84 Renamed", `Shift+R rename failed: ${renaming} ${saved} ${stored.title}`);
    const cleared = await key("Escape");
    assert(cleared === "none", `Escape should leave the page text: ${cleared}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("85. [J] k from the end of page text with several tables moves up one line", async () => {
    const table = (n: number) => `| Col ${n} | Other |\n| --- | --- |\n| a${n} | b |\n| c${n} | d |\n| e${n} | f |`;
    const body = ["Top", "", table(1), "", "Middle one", "", table(2), "", "Middle two", "", table(3), "", "Near end", "Second last", "Last line"].join("\n");
    const lineCount = body.split("\n").length;
    const doc = (await post(`${wsPath}/nodes`, { title: "J85 Doc", body_md: body, view_mode: "text" })) as { id: number };
    for (const [id, sel] of [[doc.id, ".page-editor-wrap .cm-content"]] as const) {
      await openPage(id);
      const ready = await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        for (let i = 0; i < 40 && document.querySelectorAll('${sel.split(" ")[0]} .cm-md-table-widget').length < 3; i++) await sleep(100);
        await sleep(300);
        const c = document.querySelector('${sel}');
        const v = c?.cmView?.view ?? c?.cmTile?.view ?? c?.cmTile?.root?.view;
        if (!v) return 'no editor';
        v.focus();
        v.dispatch({ selection: { anchor: v.state.doc.length }, scrollIntoView: true });
        await sleep(300);
        return Math.round(v.contentHeight) + '/' + Math.round(v.contentDOM.getBoundingClientRect().height);
      })()`);
      const [mapped, real] = String(ready).split("/").map(Number);
      assert(Math.abs(mapped - real) <= 2, `CodeMirror's height map should match the page (${sel}): ${ready}`);
      const trail = (await walkKeys(["k", "k", "k"])).map((t) => t.replace(/^\w+:/, ""));
      assert(
        JSON.stringify(trail) === JSON.stringify([String(lineCount - 1), String(lineCount - 2), String(lineCount - 3)]),
        `k from the last line should step up one line at a time (${sel}): ${JSON.stringify(trail)}`,
      );
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("86. [Keys] Every page has the same keys: on an item page they act on the item, and its block keys stay", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "K86 Hub", view_mode: "text" })) as { id: number };
    await tableBlock(hub.id, "K86 Rows", hub.id, 0);
    const item = (await post(`${wsPath}/nodes`, {
      title: "K86 Item", parent_id: hub.id, body_md: "Hello",
      props: { _collection: "k86_rows" },
    })) as { id: number };
    const allNodes = async () => {
      const r = (await api("GET", `${wsPath}/nodes`)) as unknown;
      return (Array.isArray(r) ? r : (r as { nodes: unknown[] }).nodes) as { id: number; parent_id: number | null; title: string }[];
    };
    const press = async (k: string) => {
      const shift = k !== k.toLowerCase();
      const code = /^[a-z]$/i.test(k) ? "Key" + k.toUpperCase() : k === "[" ? "BracketLeft" : k === "]" ? "BracketRight" : "Digit" + k;
      const vk = /^[a-z]$/i.test(k) ? k.toUpperCase().charCodeAt(0) : k === "[" ? 219 : k === "]" ? 221 : k.charCodeAt(0);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text: k, ...(shift ? { modifiers: 8 } : {}) });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, ...(shift ? { modifiers: 8 } : {}) });
      await Bun.sleep(250);
    };
    const pageState = `document.title.split(' —')[0] + (document.querySelector('.modal h3') ? ' +' + document.querySelector('.modal h3').textContent.trim() : '')`;
    const openItem = async () => {
      await openPage(item.id);
      await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.page-header[data-view="text"] .page-title-input'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    };

    // 4 was a hub tab key; it does nothing now.
    await openItem();
    const countBefore = (await allNodes()).length;
    await press("4");
    const after4 = String(await cdp.eval(pageState));
    assert(after4 === "K86 Item" && (await allNodes()).length === countBefore, `4 should do nothing: ${after4}`);

    // N makes a child of the item itself and opens it; u goes to the item's parent.
    await openItem();
    await press("n");
    await Bun.sleep(300);
    const child = (await allNodes()).find((n) => n.parent_id === item.id);
    const afterN = String(await cdp.eval(pageState));
    assert(child && afterN === child.title, `N should open a new child of the item: ${JSON.stringify({ child, afterN })}`);
    await openItem();
    await press("u");
    const afterU = String(await cdp.eval(pageState));
    assert(afterU === "K86 Hub", `u should open the item's parent: ${afterU}`);

    await openPage(item.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.page-header[data-view="text"] .page-title-input'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    await press("O");
    const added = String(await cdp.eval(pageState));
    assert(added === "K86 Item +▣Add Page Tile", `Shift+O should still add a block to the page: ${added}`);
    await cdp.eval(`document.querySelector('.modal-backdrop')?.click()`);

    // A doc in its hub's collection opens over its hub (like the Schema page);
    // Shift+C/O must not close it to reach the hub.
    await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({ title: "K86 Docs", scope: "local", collection_tag: "k86_docs", view: "list" }),
    });
    const doc = (await post(`${wsPath}/nodes`, { title: "K86 Doc", parent_id: hub.id, body_md: "Text", props: { _collection: "k86_docs" } })) as { id: number };
    for (const [k, title] of [["O", "▣Add Page Tile"], ["C", "⊞Add Collection"]] as const) {
      await openPage(doc.id);
      await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.page-header[data-view="text"] .page-title-input'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
      const shown = String(await cdp.eval(pageState));
      await press(k);
      const state = String(await cdp.eval(pageState));
      assert(state === `${shown} +${title}`, `Shift+${k} on a collection doc should keep the page open: ${shown} -> ${state}`);
      await cdp.eval(`document.querySelector('.modal-backdrop')?.click()`);
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("87. [P] l on the + Add property row reaches Hide / Show; Enter toggles and Escape clears it", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "P87 Hub", view_mode: "text", props: { status: "open" } })) as { id: number };
    const doc = (await post(`${wsPath}/nodes`, { title: "P87 Doc", body_md: "Text", view_mode: "text", props: { status: "open" } })) as { id: number };
    const look = `(() => {
      const btn = document.querySelector('.page-props-toggle');
      const hl = [...document.querySelectorAll('.item-row-focused')].map(e => e.classList.contains('page-props-toggle') ? 'toggle' : e.classList.contains('page-add-prop-quiet') ? 'add' : e.classList.contains('page-header-hero') ? 'title' : 'row').join('|') || 'none';
      return (btn?.textContent?.trim().startsWith('Show') ? 'hidden' : 'shown') + ':' + hl;
    })()`;
    const press = async (k: string) => {
      const code = k === "Enter" ? "Enter" : k === "Escape" ? "Escape" : "Key" + k.toUpperCase();
      const vk = k === "Enter" ? 13 : k === "Escape" ? 27 : k.toUpperCase().charCodeAt(0);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(k.length === 1 ? { text: k } : k === "Enter" ? { text: "\r" } : {}) });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
      await Bun.sleep(200);
      return String(await cdp.eval(look));
    };
    for (const [id, name, startKeys] of [[hub.id, "hub", ["j", "j", "j"]], [doc.id, "doc", ["j", "j", "j"]]] as const) {
      await openPage(id);
      await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.page-props-toggle'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
      for (const k of startKeys) await press(k);
      const trail = [await press("l"), await press("Enter"), await press("k"), await press("j"), await press("l"), await press("Escape")];
      const expected = ["shown:toggle", "hidden:toggle", "hidden:title", "hidden:add", "hidden:toggle", "hidden:none"];
      assert(JSON.stringify(trail) === JSON.stringify(expected), `Hide / Show keys on the ${name} page went wrong: ${JSON.stringify(trail)}`);
      const title = String(await cdp.eval(`document.title.split(' —')[0]`));
      assert(title.startsWith("P87"), `Escape should clear the highlight, not close the ${name} page: ${title}`);
      await press("p");
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("88. [:w] :w inside a page's collection saves instead of closing the tab", async () => {
    const doc = (await post(`${wsPath}/nodes`, { title: "W88 Doc", body_md: "x", view_mode: "text" })) as { id: number };
    const blk = await tableBlock(doc.id, "W88 Rows", doc.id, 2);
    await api("PATCH", `${wsPath}/nodes/${doc.id}`, { body_md: `Top\n\n:::trackr-embed ${blk}:::\n\nBottom` });
    await openPage(doc.id);
    const inCollection = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('.cm-embed-slot .base-wrap tbody tr'); i++) await sleep(100);
      const wrap = document.querySelector('.cm-embed-slot .base-wrap');
      if (!(wrap instanceof HTMLElement)) return false;
      wrap.focus();
      await sleep(150);
      return Boolean(document.activeElement?.closest('.base-wrap'));
    })()`);
    assert(inCollection === true, "W88 collection did not take focus");
    const tabsBefore = Number(await cdp.eval(`document.querySelectorAll('.ws-tab').length`));
    const type = async (key: string) => {
      const code = key === ":" ? "Semicolon" : key === "Enter" ? "Enter" : "Key" + key.toUpperCase();
      const vk = key === ":" ? 186 : key === "Enter" ? 13 : key.toUpperCase().charCodeAt(0);
      const mods = key === ":" ? { modifiers: 8 } : {};
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...mods, text: key === "Enter" ? "\r" : key });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, ...mods });
      await Bun.sleep(150);
      return String(await cdp.eval(`document.querySelector('.vim-ex-line')?.textContent?.trim() ?? '-'`));
    };
    const shown = [await type(":"), await type("w"), await type("Enter")];
    assert(JSON.stringify(shown) === JSON.stringify([":", ":w", "-"]), `The command line should show :w then close: ${JSON.stringify(shown)}`);
    const after = await cdp.eval(`({ title: document.title.split(' —')[0], tabs: document.querySelectorAll('.ws-tab').length, toast: document.querySelector('.toast-pill')?.textContent?.trim() ?? '', inCollection: Boolean(document.activeElement?.closest('.base-wrap')) })`) as { title: string; tabs: number; toast: string; inCollection: boolean };
    assert(after.title === "W88 Doc" && after.tabs === tabsBefore, `:w should keep the page and tab open: ${JSON.stringify(after)}`);
    assert(after.toast.startsWith("Saved") && after.inCollection, `:w should save and leave focus in the collection: ${JSON.stringify(after)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("89. [L] l and → at the end of a row move on but never expand a collapsed block; z a still does", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "L89 Hub", view_mode: "text" })) as { id: number };
    const ids: number[] = [];
    for (const title of ["L89 Left", "L89 Right"]) {
      const b = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
        kind: "collection",
        config_dcf: encodeFlatDcf({ title, scope: "local", collection_tag: title.toLowerCase().replace(" ", "_"), view: "table", collapsed: "true" }),
      })) as { id: number };
      ids.push(b.id);
    }
    await api("PATCH", `${wsPath}/nodes/${hub.id}`, { body_md: `:::trackr-row 6:${ids[0]} 6:${ids[1]}:::\n` });
    await openPage(hub.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.cm-embed-slot [data-block-id]'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    const press = async (key: string) => {
      const arrow = key.startsWith("Arrow");
      const code = arrow ? key : "Key" + key.toUpperCase();
      const vk = key === "ArrowRight" ? 39 : key.toUpperCase().charCodeAt(0);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...(arrow ? {} : { text: key }) });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
      await Bun.sleep(250);
      return String(await cdp.eval(`(() => {
        const f = document.querySelector('[data-block-id].kbd-focused');
        const name = f ? (f.textContent || '').match(/L89 \\w+/)?.[0] : 'none';
        const open = ${JSON.stringify(ids)}.map((id) => document.querySelector('[data-block-id="' + id + '"] .base-wrap') ? 'open' : 'shut');
        return name + ' ' + open.join('/');
      })()`));
    };
    await press("j");
    await press("j");
    const trail = [await press("j"), await press("l"), await press("l"), await press("ArrowRight"), await press("z"), await press("a")];
    const expected = ["L89 Left shut/shut", "L89 Right shut/shut", "L89 Right shut/shut", "L89 Right shut/shut", "L89 Right shut/shut", "L89 Right shut/open"];
    assert(JSON.stringify(trail) === JSON.stringify(expected), `l / → at the end of a row should not expand: ${JSON.stringify(trail)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

}
