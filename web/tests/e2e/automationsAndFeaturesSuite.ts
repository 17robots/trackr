import { spawn, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { encodeFlatDcf, parseFlatDcf } from "../../src/api";
import { waitForHttp } from "../cdp";
import { BINARY_PATH, TRACKR_ROOT, assert } from "../e2eHarness";
import type { E2eFullCtx } from "./helpers";

export async function runAutomationsAndFeaturesSuite(ctx: E2eFullCtx) {
  const {
    cdp,
    baseUrl,
    dbPath,
    extraPort,
    fixture,
    wsPath,
    api,
    post,
    listNodes,
    openPage,
    test,
    isTrashed,
    blocksOf,
    blockMenuPick,
    automationBlock,
    extraServer,
    until,
    removeVault,
    nodeBody,
    submitAddBlock,
    focusLine,
    runPaletteCommand,
    fill,
    safeEval,
  } = ctx;

  // --- items_match automations: the two examples, a cascade, Preview, the rule summary, history ---
  const localDay = (daysAgo: number) => {
    const d = new Date(Date.now() - daysAgo * 86400000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const waitUntil = async (what: string, ok: () => Promise<boolean>, ms = 10000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await ok()) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Timed out waiting for: ${what}`);
  };
  const nodeProps = async (id: number) => ((await api("GET", `${wsPath}/nodes/${id}`)) as { props: Record<string, unknown> }).props;
  const openAutomations = `
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const waitFor = async (sel) => { for (let i = 0; i < 50 && !document.querySelector(sel); i++) await sleep(100); return document.querySelector(sel); };
      const type = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
      const choose = (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
      const button = (root, text) => Array.from(root.querySelectorAll('button')).find(b => (b.textContent || '').includes(text));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && !document.querySelector('.cmd-input'); i++) await sleep(100);
      const cmdInput = document.querySelector('.cmd-input');
      cmdInput.value = 'Open Automations';
      cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const page = await waitFor('.auto-page');`;

  await test("160. [Automations] An event more than 1 month old: built in the editor with a collection, a filter and a relative amount; the rule reads as one line, Preview lists what matches now, pages that matched before saving are skipped, a new one is updated, and history names it", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "E160 Hub", view_mode: "text" })) as { id: number };
    const blk = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: 'title = "E160 Events"\nscope = "local"\ncollection_tag = "e160_events"\nview = "table"\n',
    })) as { id: number };
    // Rows made through the one create_page get the collection's tag and page.
    const before = (await post(`${wsPath}/nodes`, { title: "E160 Launch", collection_block: blk.id, props: { Date: localDay(60) } })) as { id: number; parent_id: number; props: Record<string, unknown> };
    assert(before.parent_id === hub.id && before.props._collection === "e160_events", `A row made with collection_block joins it: ${JSON.stringify(before)}`);
    await post(`${wsPath}/nodes`, { title: "E160 Soon", collection_block: blk.id, props: { Date: localDay(-3) } });
    await openPage(hub.id);
    const res = await cdp.eval(`(async () => {${openAutomations}
      if (!page) return { step: 'page' };
      button(page, 'New automation').click();
      const ed = await waitFor('.auto-editor');
      if (!ed) return { step: 'editor' };
      type(ed.querySelector('.model-identity-grid input'), 'E160 Archive old events');
      button(ed, 'When pages match filters').click();
      await sleep(80);
      choose(ed.querySelector('select[aria-label="Pages from"]'), 'col:${blk.id}');
      await sleep(50);
      button(ed.querySelector('.auto-filters'), '+ Filter').click();
      await sleep(50);
      const row = ed.querySelector('[data-testid="auto-filter-row"]');
      type(row.querySelector('input[aria-label="Field"]'), 'Date');
      choose(row.querySelector('select[aria-label="Condition"]'), 'ago_more');
      await sleep(50);
      type(row.querySelector('input[aria-label="Amount"]'), '1');
      choose(row.querySelector('select[aria-label="Unit"]'), 'months');
      await sleep(50);
      ed.querySelector('.auto-step-head button[title="Remove step"]').click();
      await sleep(50);
      button(ed.querySelector('.auto-add-steps'), 'Update a page').click();
      await sleep(50);
      button(ed.querySelector('.auto-step'), '+ Property').click();
      await sleep(50);
      const pair = ed.querySelectorAll('.auto-step .auto-pair-row:not(.auto-pair-head) input');
      type(pair[0], 'Status');
      type(pair[1], 'Archived');
      await sleep(80);
      const summary = ed.querySelector('[data-testid="auto-rule-summary"]')?.textContent ?? '';
      const runExisting = ed.querySelector('.auto-direct-toggle input')?.checked;
      button(ed, 'Preview matches').click();
      let preview = '';
      for (let i = 0; i < 40 && !preview; i++) { await sleep(100); preview = ed.querySelector('[data-testid="auto-preview-result"]')?.textContent ?? ''; }
      ed.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && document.querySelector('.auto-editor'); i++) await sleep(100);
      return { step: 'saved', summary, runExisting, preview, error: document.querySelector('.auto-editor .error-banner')?.textContent ?? '' };
    })()`);
    assert(res.step === "saved" && !res.error, `Editor flow failed: ${JSON.stringify(res)} ${cdp.errors.join("; ")}`);
    assert(res.summary === "When Date is more than 1 month ago (pages in E160 Events · E160 Hub): set Status to Archived on it.", `Rule summary: ${JSON.stringify(res.summary)}`);
    assert(res.runExisting === false, `"Also run for pages that match now" starts off: ${JSON.stringify(res)}`);
    assert(res.preview.includes("1 page matches now") && res.preview.includes("E160 Launch") && !res.preview.includes("E160 Soon"), `Preview lists the page that matches now: ${JSON.stringify(res.preview)}`);

    // The page that matched before saving is noted, not run for; a new one runs once.
    await new Promise((r) => setTimeout(r, 2500));
    assert((await nodeProps(before.id)).Status === undefined, "A page that already matched is skipped");
    const fresh = (await post(`${wsPath}/nodes`, { title: "E160 Retro", collection_block: blk.id, props: { Date: localDay(45) } })) as { id: number };
    await waitUntil("the new old event is archived", async () => (await nodeProps(fresh.id)).Status === "Archived");
    const runs = ((await api("GET", `${wsPath}/automation-runs?limit=20`)) as { runs: any[] }).runs.filter((r) => r.automation_name === "E160 Archive old events");
    assert(runs.length === 1 && runs[0].trigger === "items_match" && runs[0].item_id === fresh.id, `One run, for the new page: ${JSON.stringify(runs)}`);
    assert(JSON.stringify(runs[0].steps[0].items) === JSON.stringify([fresh.id]), `The run lists the page it touched: ${JSON.stringify(runs[0].steps)}`);

    const hist = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const tab = Array.from(document.querySelectorAll('.auto-tab')).find(b => b.textContent.includes('History'));
      tab?.click();
      let row = null;
      for (let i = 0; i < 60 && !row; i++) { await sleep(100); row = Array.from(document.querySelectorAll('.run-log-row')).find(r => r.textContent.includes('E160 Archive old events')); }
      if (!row) return { found: false };
      const trigger = row.textContent;
      row.click();
      // The page's title shows once the app has the page (a page made elsewhere arrives with the next sync).
      let items = '';
      for (let i = 0; i < 50 && !items.includes('E160 Retro'); i++) { await sleep(100); items = row.parentElement.querySelector('[data-testid="run-log-items"]')?.textContent ?? ''; }
      return { found: true, trigger, items };
    })()`);
    assert(hist.found && hist.trigger.includes("pages matched") && hist.items.includes("E160 Retro"), `History names the page the run touched: ${JSON.stringify(hist)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("161. [Automations] Done = yes for more than a day goes to Trash on the tick alone, as one restorable step that does not run again", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "E161 Tasks", view_mode: "text" })) as { id: number };
    const auto = (await post(`${wsPath}/containers/${hub.id}/blocks`, automationBlock({
      name: "E161 Clean up",
      trigger: {
        kind: "items_match",
        containerId: hub.id,
        filters: [
          { field: "Done", op: "is", value: "yes" },
          { field: "Done", op: "unchanged_for", value: "1 day" },
        ],
      },
      steps: [{ kind: "trash_item" }],
    }))) as { id: number };
    const done = (await post(`${wsPath}/nodes`, { title: "E161 Shipped", parent_id: hub.id, props: { Done: true } })) as { id: number };
    const open = (await post(`${wsPath}/nodes`, { title: "E161 Open", parent_id: hub.id, props: { Done: false } })) as { id: number };
    await new Promise((r) => setTimeout(r, 2000));
    assert((await nodeProps(done.id))._trashed === undefined, "Done for less than a day stays");
    // Two days pass: only the change time moves (no event), so only the tick can see it.
    const db = new Database(dbPath);
    db.exec("PRAGMA busy_timeout = 5000");
    const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString().replace(/\.\d+Z$/, "Z");
    db.query("UPDATE prop_times SET changed_at = ? WHERE node_id = ? AND key = 'Done'").run(twoDaysAgo, done.id);
    db.close();
    await waitUntil("the done task goes to Trash", async () => (await nodeProps(done.id))._trashed === "true");
    assert((await nodeProps(open.id))._trashed === undefined, "The open task stays");
    const runs = ((await api("GET", `${wsPath}/automation-runs?automation=${auto.id}`)) as { runs: any[] }).runs;
    assert(runs.length === 1 && runs[0].steps[0].kind === "trash_item" && JSON.stringify(runs[0].steps[0].items) === JSON.stringify([done.id]), `History: ${JSON.stringify(runs)}`);
    await post(`${wsPath}/trash/restore`, { node_id: done.id });
    assert((await nodeProps(done.id))._trashed === undefined, "It comes back from Trash");
    await new Promise((r) => setTimeout(r, 2500));
    assert((await nodeProps(done.id))._trashed === undefined, "and is not trashed again: it matched already");
    assert(((await api("GET", `${wsPath}/automation-runs?automation=${auto.id}`)) as { runs: any[] }).runs.length === 1, "one run in all");
  });

  await test("162. [Automations] A project marked Done marks its open tasks in another collection Done (filters with {{item.id}}), stamps today, and the editor reads the rule back in one line", async () => {
    const projectsPage = (await post(`${wsPath}/nodes`, { title: "E162 Projects", view_mode: "text" })) as { id: number };
    const tasksPage = (await post(`${wsPath}/nodes`, { title: "E162 Tasks", view_mode: "text" })) as { id: number };
    const projects = (await post(`${wsPath}/containers/${projectsPage.id}/blocks`, {
      kind: "collection", config_dcf: 'title = "Projects"\nscope = "local"\ncollection_tag = "e162_projects"\n',
    })) as { id: number };
    const tasks = (await post(`${wsPath}/containers/${tasksPage.id}/blocks`, {
      kind: "collection", config_dcf: 'title = "Tasks"\nscope = "local"\ncollection_tag = "e162_tasks"\n',
    })) as { id: number };
    const alpha = (await post(`${wsPath}/nodes`, { title: "E162 Alpha", collection_block: projects.id })) as { id: number };
    const beta = (await post(`${wsPath}/nodes`, { title: "E162 Beta", collection_block: projects.id })) as { id: number };
    const a1 = (await post(`${wsPath}/nodes`, { title: "E162 A1", collection_block: tasks.id, props: { Project: String(alpha.id), Status: "Doing" } })) as { id: number };
    const a2 = (await post(`${wsPath}/nodes`, { title: "E162 A2", collection_block: tasks.id, props: { Project: String(alpha.id) } })) as { id: number };
    const b1 = (await post(`${wsPath}/nodes`, { title: "E162 B1", collection_block: tasks.id, props: { Project: String(beta.id), Status: "Doing" } })) as { id: number };
    await post(`${wsPath}/containers/${projectsPage.id}/blocks`, automationBlock({
      name: "E162 Cascade",
      trigger: { kind: "prop_changed", prop: "Status", to: "Done", collection: "e162_projects" },
      steps: [{
        kind: "update_item",
        target: "matches",
        match: { collectionBlock: tasks.id, filters: [{ field: "Project", op: "is", value: "{{item.id}}" }, { field: "Status", op: "is_not", value: "Done" }] },
        props: { Status: "Done", Closed: "today" },
      }],
    }));
    await new Promise((r) => setTimeout(r, 1500));
    await api("PATCH", `${wsPath}/nodes/${alpha.id}`, { props: { Status: "Done" } });
    await waitUntil("Alpha's tasks are Done", async () => (await nodeProps(a1.id)).Status === "Done" && (await nodeProps(a2.id)).Status === "Done");
    assert((await nodeProps(a1.id)).Closed === localDay(0), "today is stamped as a date");
    assert((await nodeProps(b1.id)).Status === "Doing", "Beta's task is untouched");

    await openPage(projectsPage.id);
    const res = await cdp.eval(`(async () => {${openAutomations}
      if (!page) return { step: 'page' };
      let row = null;
      for (let i = 0; i < 40 && !row; i++) { await sleep(100); row = Array.from(document.querySelectorAll('.auto-row')).find(r => r.textContent.includes('E162 Cascade')); }
      if (!row) return { step: 'row' };
      button(row, 'Edit').click();
      const ed = await waitFor('.auto-editor');
      if (!ed) return { step: 'editor' };
      await sleep(100);
      const summary = ed.querySelector('[data-testid="auto-rule-summary"]')?.textContent ?? '';
      const target = ed.querySelector('.auto-step select')?.value;
      button(ed, '×').click();
      return { step: 'done', summary, target };
    })()`);
    assert(res.step === "done" && res.target === "matches", `Editor: ${JSON.stringify(res)}`);
    assert(
      res.summary === "When Status changes to “Done” in collection “e162_projects”: set Status to Done, Closed to today on every page in Tasks · E162 Tasks where Project is “{{item.id}}” and Status is not “Done”.",
      `Rule summary: ${JSON.stringify(res.summary)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("163. [Shape] An older vault opens in one shape, twice: a section is a heading, its notes and its rows (searchable), a hoist a subtree collection, an inline tile a card, a collection page has its table", async () => {
    const db = `/tmp/trackr-e2e-shape-${process.pid}.trackr`;
    removeVault(db);
    const port = extraPort(5);
    const url = `http://127.0.0.1:${port}`;
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`${url}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
      return r.json() as Promise<any>;
    };
    const start = async () => {
      const proc = extraServer(db, port);
      await waitForHttp(`${url}/api/v1/meta`);
      return proc;
    };
    const stop = async (proc: ChildProcess) => {
      const gone = new Promise((r) => proc.once("exit", r));
      proc.kill("SIGKILL");
      await gone;
    };
    let server = await start();
    try {
      const wsId = ((await call("GET", "/api/v1/workspaces")).workspaces ?? [])[0]?.id ?? 1;
      const ws = `/api/v1/workspaces/${wsId}`;
      // Made the way the app makes them now, then put back in the older shapes below.
      const trip = await call("POST", `${ws}/nodes`, { title: "S163 Trip", body_md: "S163 intro" });
      const go = await call("POST", `${ws}/containers/${trip.id}/blocks`, { kind: "button", config_dcf: encodeFlatDcf({ label: "S163 Go", action: "none" }) });
      const under = await call("POST", `${ws}/nodes`, { title: "S163 Under", parent_id: trip.id, body_md: "S163 under text" });
      await call("POST", `${ws}/nodes`, { title: "S163 Deep", parent_id: under.id });
      const rolled = await call("POST", `${ws}/containers/${trip.id}/blocks`, { kind: "collection", config_dcf: encodeFlatDcf({ title: "S163 Rolled" }) });
      const tile = await call("POST", `${ws}/containers/${trip.id}/blocks`, { kind: "page", config_dcf: encodeFlatDcf({ title: "S163 Under", node_id: String(under.id) }) });
      const shelf = await call("POST", `${ws}/nodes`, { title: "S163 Shelf", view_mode: "collection" });
      await stop(server);

      const sql = new Database(db);
      sql.exec("PRAGMA busy_timeout = 5000");
      const sec = Number((sql.query("SELECT MAX(id) AS m FROM container_blocks").get() as { m: number }).m) + 1;
      sql.query("INSERT INTO container_blocks (id, workspace_id, container_id, kind, config_dcf, x, y, w, h) VALUES (?, ?, ?, 'section', ?, 0, 0, 12, 4)")
        .run(sec, wsId, trip.id, 'title = "S163 Plan"\nbody = "Pack the S163 zephyrine tent"');
      sql.query("UPDATE container_blocks SET config_dcf = ? WHERE id = ?").run(`${go.config_dcf}\nsection_id = ${sec}`, go.id);
      sql.query("UPDATE container_blocks SET kind = 'hoist' WHERE id = ?").run(rolled.id);
      sql.query("UPDATE container_blocks SET config_dcf = ? WHERE id = ?").run(`${tile.config_dcf}\ninline = true`, tile.id);
      sql.query("UPDATE nodes SET body_md = ? WHERE id = ?").run(`S163 intro\n\n:::trackr-embed ${sec}:::\n\n:::trackr-embed ${rolled.id}:::\n\n:::trackr-embed ${tile.id}:::\n\nS163 end`, trip.id);
      sql.query("DELETE FROM container_blocks WHERE container_id = ?").run(shelf.id);
      for (const name of ["hoists", "tile_display", "layout_pages", "sections", "collection_pages"]) sql.query("INSERT OR IGNORE INTO pending_sweeps (name) VALUES (?)").run(name);
      sql.close();

      let firstBody = "";
      for (const round of [1, 2]) {
        server = await start();
        const page = await call("GET", `${ws}/nodes/${trip.id}`);
        const blocks = ((await call("GET", `${ws}/containers/${trip.id}/blocks`)).blocks ?? []) as any[];
        const body = String(page.body_md);
        const at = (s: string) => body.indexOf(s);
        assert(at("## S163 Plan") > at("S163 intro") && at("Pack the S163 zephyrine tent") > at("## S163 Plan") && at(`:::trackr-embed ${go.id}:::`) > at("zephyrine") && at(`:::trackr-embed ${go.id}:::`) < at(`:::trackr-embed ${rolled.id}:::`), `round ${round}: the section is a heading, its notes and its rows where it stood: ${body}`);
        assert(!blocks.some((b) => b.kind === "section" || b.kind === "hoist"), `round ${round}: no section or hoist is left: ${JSON.stringify(blocks.map((b) => b.kind))}`);
        const g = blocks.find((b) => b.id === go.id);
        assert(g && !parseFlatDcf(g.config_dcf).section_id, `round ${round}: the block keeps its id, without section_id`);
        const r = blocks.find((b) => b.id === rolled.id);
        assert(r?.kind === "collection" && parseFlatDcf(r.config_dcf).scope === "subtree", `round ${round}: the hoist is a subtree collection: ${JSON.stringify(r)}`);
        const t = parseFlatDcf(blocks.find((b) => b.id === tile.id)?.config_dcf ?? "");
        assert(t.display === "card" && t.inline === undefined, `round ${round}: the inline tile is a card: ${JSON.stringify(t)}`);
        const shelfBlocks = ((await call("GET", `${ws}/containers/${shelf.id}/blocks`)).blocks ?? []) as any[];
        assert(shelfBlocks.length === 1 && shelfBlocks[0].kind === "collection", `round ${round}: the collection page has its table`);
        const hits = ((await call("GET", `${ws}/search?q=zephyrine`)).nodes ?? []) as any[];
        assert(hits.some((n) => n.id === trip.id), `round ${round}: search finds the section's notes: ${JSON.stringify(hits.map((n) => n.title))}`);
        if (round === 1) firstBody = body;
        else assert(body === firstBody, `the second open changes nothing: ${body}`);
        if (round === 1) {
          await cdp.navigate(`${url}/#node/${trip.id}`);
          const shown = await until(
            "the page opens as heading, notes and rows",
            () => safeEval(`(() => {
              const c = document.querySelector('.page-editor-wrap .cm-content');
              return { text: c?.textContent ?? '', go: !!document.querySelector('.page-editor-wrap .cm-embed-slot [data-block-id="${go.id}"]'), rolled: document.querySelector('.page-editor-wrap .cm-embed-slot [data-block-id="${rolled.id}"]')?.textContent ?? '' };
            })()`, { text: "", go: false, rolled: "" }),
            (v) => v.text.includes("S163 Plan") && v.text.includes("zephyrine") && v.go && v.rolled.includes("S163 Deep"),
          );
          assert(!shown.text.includes(":::"), `no row markup shows: ${shown.text}`);
        }
        await stop(server);
      }
    } finally {
      try { server.kill("SIGKILL"); } catch {}
      removeVault(db);
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("164. [Blocks] Shift+H's command adds a collection of the pages under this one (scope subtree) in the page's text", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "H164 Host", body_md: "H164 intro" })) as { id: number };
    const child = (await post(`${wsPath}/nodes`, { title: "H164 Child", parent_id: host.id })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "H164 Grand", parent_id: child.id });
    await openPage(host.id);
    assert((await runPaletteCommand("Add a collection of the pages under this one")) === "ran", "the command opens the form");
    assert((await submitAddBlock("H164 All")) === "ok", "the form is submitted");
    const made = await until("a subtree collection is made", async () => (await blocksOf(host.id)).filter((b) => b.kind === "collection"), (l) => l.length === 1);
    const cfg = parseFlatDcf(made[0].config_dcf);
    assert(cfg.scope === "subtree", `its scope is subtree: ${JSON.stringify(cfg)}`);
    const body = await nodeBody(host.id);
    assert(body.indexOf("H164 intro") < body.indexOf(`:::trackr-embed ${made[0].id}:::`), `it is placed in the text: ${body}`);
    await until("it lists the pages under the page, nested ones too", () => safeEval(`document.querySelector('.cm-embed-slot [data-block-id="${made[0].id}"]')?.textContent ?? ''`, ""), (t) => t.includes("H164 Child") && t.includes("H164 Grand"));
    assert(!(await blocksOf(host.id)).some((b) => b.kind === "hoist"), "no hoist block is made");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("165. [Models] Browse All opens a model as a global collection page; the second time opens the same page", async () => {
    await api("POST", `${wsPath}/models`, { name: "m165", schema_dcf: "priority: low | high = low" }).catch(() => null);
    const host = (await post(`${wsPath}/nodes`, { title: "M165 Host", body_md: "" })) as { id: number };
    const elsewhere = (await post(`${wsPath}/nodes`, { title: "M165 Elsewhere", body_md: "" })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "M165 One", parent_id: host.id, models: ["m165"] });
    await post(`${wsPath}/nodes`, { title: "M165 Two", parent_id: elsewhere.id, models: ["m165"] });
    const browse = async () => {
      await openPage(host.id);
      assert((await runPaletteCommand("Page settings")) === "ran", "the palette opens the page's settings");
      return cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        let tab = null;
        for (let i = 0; i < 30 && !tab; i++) { await sleep(100); tab = Array.from(document.querySelectorAll('.csettings-tab')).find((t) => t.textContent.includes('Models')); }
        if (!tab) return 'no models tab';
        tab.click();
        let btn = null;
        for (let i = 0; i < 30 && !btn; i++) {
          await sleep(100);
          const card = Array.from(document.querySelectorAll('.model-card')).find((c) => c.querySelector('strong')?.textContent?.trim() === 'm165');
          btn = card ? Array.from(card.querySelectorAll('button')).find((b) => b.textContent.includes('Browse All')) : null;
        }
        if (!btn) return 'no browse button';
        btn.click();
        return 'ok';
      })()`);
    };
    const pagesTitled = async () => (await listNodes()).filter((n: any) => n.title === "m165" && n.view_mode === "collection" && !isTrashed(n));
    assert((await browse()) === "ok", "Browse All is offered");
    const made = await until("a collection page for the model is made", pagesTitled, (l) => l.length === 1);
    const blocks = await blocksOf(made[0].id);
    const cfg = parseFlatDcf(blocks.find((b) => b.kind === "collection")?.config_dcf ?? "");
    assert(cfg.scope === "global" && cfg.model === "m165", `its table is global, filtered to the model: ${JSON.stringify(cfg)}`);
    await until("it opens, listing the model's pages from anywhere", () => safeEval(`document.querySelector('.notion-db-block.fullpage')?.textContent ?? ''`, ""), (t) => t.includes("M165 One") && t.includes("M165 Two"));
    assert((await browse()) === "ok", "Browse All again");
    await until("the same page opens", () => safeEval(`location.hash`, ""), (h) => h === `#node/${made[0].id}`);
    assert((await pagesTitled()).length === 1, "no second page is made");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("166. [Tiles] A tile's look is one key: display is card, seamless or none", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "D166 Host", body_md: "D166 intro" })) as { id: number };
    const shown = (await post(`${wsPath}/nodes`, { title: "D166 Shown", parent_id: host.id, body_md: "D166 shown text" })) as { id: number };
    const tile = ((await post(`${wsPath}/containers/${host.id}/blocks`, { kind: "page", config_dcf: encodeFlatDcf({ title: "D166 Shown", node_id: String(shown.id) }) })) as { id: number }).id;
    await openPage(host.id);
    const cfgOf = async () => parseFlatDcf((await blocksOf(host.id)).find((b) => b.id === tile)?.config_dcf ?? "");
    assert((await blockMenuPick(tile, "Show page text inline")) === "ok", "Show page text inline");
    let cfg = await until("it is a card", cfgOf, (c) => c.display === "card");
    assert(cfg.inline === undefined, `no second key: ${JSON.stringify(cfg)}`);
    await until("the card shows the page's text", () => safeEval(`document.querySelector('.cm-embed-slot [data-block-id="${tile}"]')?.textContent ?? ''`, ""), (t) => t.includes("D166 shown text"));
    assert((await blockMenuPick(tile, "Blend into the text")) === "ok", "Blend into the text");
    cfg = await until("it blends in", cfgOf, (c) => c.display === "seamless");
    assert((await blockMenuPick(tile, "Show as a link")) === "ok", "Show as a link");
    cfg = await until("it is a link row", cfgOf, (c) => !c.display);
    assert(cfg.inline === undefined, `still one key: ${JSON.stringify(cfg)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("167. [Blocks] A block added from the app lands at the cursor, and one from MCP after the block it names", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "P167 Host", body_md: "P167 one\nP167 two\nP167 three" })) as { id: number };
    // Focus moves as in a focused window: the page keeps the cursor while the palette and the form are open.
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await openPage(host.id);
    await until("the editor shows the text", () => safeEval(`document.querySelector('.page-editor-wrap .cm-content')?.textContent ?? ''`, ""), (t) => t.includes("P167 three"));
    assert(await focusLine(1), "the cursor goes to the end of the first line");
    assert((await runPaletteCommand("Add a button block")) === "ran", "the command opens the form");
    assert((await submitAddBlock("")) === "ok", "the form is submitted");
    const btn = await until("the button is made", async () => (await blocksOf(host.id)).filter((b) => b.kind === "button"), (l) => l.length === 1);
    const marker = `:::trackr-embed ${btn[0].id}:::`;
    let body = await until("the button is placed", () => nodeBody(host.id), (b) => b.includes(marker));
    assert(body.indexOf("P167 one") < body.indexOf(marker) && body.indexOf(marker) < body.indexOf("P167 two"), `it lands at the cursor: ${body}`);
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });

    const mcp = spawn(process.execPath, [join(TRACKR_ROOT, "mcp", "trackr-mcp.ts")], { cwd: TRACKR_ROOT, env: { ...process.env, TRACKR_URL: baseUrl }, stdio: ["pipe", "pipe", "ignore"] });
    try {
      let out = "";
      mcp.stdout?.on("data", (c: Buffer) => { out += c.toString(); });
      const reply = async (id: number) => {
        for (let i = 0; i < 100; i++) {
          const line = out.split("\n").find((l) => l.includes(`"id":${id},`) || l.includes(`"id":${id}}`));
          if (line) return JSON.parse(line);
          await Bun.sleep(50);
        }
        throw new Error(`no MCP reply ${id}: ${out}`);
      };
      const send = (msg: unknown) => mcp.stdin?.write(`${JSON.stringify(msg)}\n`);
      send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } });
      await reply(1);
      send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "trackr_embed_collection", arguments: { workspace_id: fixture.wsId, host_node_id: host.id, title: "P167 MCP", after_block: btn[0].id } } });
      const made = await reply(2);
      assert(!made.result?.isError, `MCP embeds the collection: ${JSON.stringify(made)}`);
      const res = JSON.parse(made.result.content[0].text) as { block: { id: number; kind: string }; collection_tag: string };
      assert(res.block.kind === "collection", `a collection block: ${JSON.stringify(res)}`);
      const mcpMarker = `:::trackr-embed ${res.block.id}:::`;
      body = await nodeBody(host.id);
      assert(body.indexOf(marker) < body.indexOf(mcpMarker) && body.indexOf(mcpMarker) < body.indexOf("P167 two"), `it lands right after the block it names: ${body}`);
      await post(`${wsPath}/nodes`, { title: "P167 Row", parent_id: host.id, props: { _collection: res.collection_tag } });
      send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "trackr_query_collection", arguments: { workspace_id: fixture.wsId, collection_block: res.block.id } } });
      const rows = JSON.parse((await reply(3)).result.content[0].text) as { nodes: { title: string }[] };
      assert(rows.nodes.length === 1 && rows.nodes[0].title === "P167 Row", `MCP lists the block's rows as the app does: ${JSON.stringify(rows)}`);
    } finally {
      mcp.kill("SIGKILL");
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("168. [Capture] Browser Web Clipper (#capture?...) pre-fills Quick Capture, and trackr capture CLI works locally and against a server", async () => {
    // 1. Browser Web Clipper hash opens Quick Capture pre-filled with title, URL, and selection body.
    await cdp.navigate(`${baseUrl}/#capture?title=Clipped%20Article&url=https%3A%2F%2Fexample.org%2Fpost&body=Key%20quote`);
    await until("Quick Capture modal opens pre-filled", () => safeEval(`({ title: document.querySelector('.qc-title-input')?.value ?? '', body: document.querySelector('.qc-body-input')?.value ?? '' })`, { title: "", body: "" }), (v) => v.title === "Clipped Article" && v.body.includes("https://example.org/post") && v.body.includes("Key quote"));
    await cdp.eval(`document.querySelector('.quick-capture-card .btn.primary')?.click()`);
    await until("clipped page appears in workspace", async () => {
      const res = (await (await fetch(`${baseUrl}${wsPath}/nodes`)).json()) as { nodes: { title: string; body_md: string }[] };
      return res.nodes.find((n) => n.title === "Clipped Article") ?? null;
    }, (n) => !!n && n.body_md.includes("https://example.org/post") && n.body_md.includes("Key quote"));

    // 2. CLI `trackr capture` against the running server.
    const remoteProc = Bun.spawnSync([BINARY_PATH, "capture", "CLI Remote Note", "--url", "https://example.com/cli", "--body", "From terminal", "--server", baseUrl, "--json"], { cwd: TRACKR_ROOT });
    assert(remoteProc.exitCode === 0, `trackr capture --server succeeded: ${remoteProc.stderr.toString()}`);
    const remoteNode = JSON.parse(remoteProc.stdout.toString()) as { id: number; title: string; body_md: string };
    assert(remoteNode.id > 0 && remoteNode.title === "CLI Remote Note" && remoteNode.body_md.includes("https://example.com/cli"), `remote capture created node: ${JSON.stringify(remoteNode)}`);

    // 3. CLI `trackr capture` against a standalone throwaway local DB.
    const tmpDb = `/tmp/trackr-e2e-capture-${process.pid}.trackr`;
    rmSync(tmpDb, { force: true });
    try {
      const localProc = Bun.spawnSync([BINARY_PATH, "capture", "CLI Local Note", "--db", tmpDb, "--body", "Offline thought", "--json"], { cwd: TRACKR_ROOT });
      assert(localProc.exitCode === 0, `trackr capture --db succeeded: ${localProc.stderr.toString()}`);
      const localNode = JSON.parse(localProc.stdout.toString()) as { id: number; title: string; body_md: string };
      assert(localNode.id > 0 && localNode.title === "CLI Local Note" && localNode.body_md === "Offline thought", `local capture created node: ${JSON.stringify(localNode)}`);
    } finally {
      for (const s of ["", "-wal", "-shm"]) rmSync(`${tmpDb}${s}`, { force: true });
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("169. [Mobile PWA] iPhone viewport shows bottom nav, slide-over drawer + backdrop, bottom-sheet Quick Capture, and touch editor formatting bar", async () => {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 3,
      mobile: true,
    });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    try {
      await cdp.navigate(`${baseUrl}/`);
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await until("mobile bottom bar renders and sidebar starts collapsed", () =>
        safeEval(`({
          barVisible: getComputedStyle(document.querySelector('.mobile-nav-wrap')).display !== 'none',
          collapsed: !!document.querySelector('.shell.collapsed'),
        })`, { barVisible: false, collapsed: false }),
        (v) => v.barVisible && v.collapsed,
      );

      // Pages button opens slide-over drawer + backdrop; tapping backdrop closes it.
      await cdp.eval(`document.querySelector('.mobile-bottom-bar button[aria-label="Pages"]').click()`);
      await until("drawer and backdrop open", () =>
        safeEval(`({ open: !document.querySelector('.shell.collapsed'), backdrop: !!document.querySelector('.mobile-drawer-backdrop') })`, { open: false, backdrop: false }),
        (v) => v.open && v.backdrop,
      );
      await cdp.eval(`document.querySelector('.mobile-drawer-backdrop').click()`);
      await until("backdrop dismisses drawer", () => safeEval(`!!document.querySelector('.shell.collapsed')`, false), (v) => v);

      // Quick Capture button opens as bottom sheet; dismissing it while title input is focused
      // must clear mobile-editing-open and bring the mobile bottom bar back immediately.
      await cdp.eval(`document.querySelector('.mobile-bottom-bar button[aria-label="Quick Capture"]').click()`);
      await until("Quick Capture bottom sheet opens with focused title input", () =>
        safeEval(`(() => {
          const inp = document.querySelector('.qc-title-input');
          if (!inp) return false;
          if (document.activeElement !== inp) inp.focus();
          return document.documentElement.classList.contains('mobile-editing-open');
        })()`, false),
        (v) => v,
      );
      // Simulate swipe-down / backdrop dismiss unmounting the focused input without prior manual blur.
      await cdp.eval(`document.querySelector('.quick-capture-backdrop').click()`);
      await until("bottom nav bar returns after dismissing Quick Capture", () =>
        safeEval(`(() => {
          const modal = document.querySelector('.quick-capture-card');
          const nav = document.querySelector('.mobile-nav-wrap');
          return !modal &&
            !document.documentElement.classList.contains('mobile-editing-open') &&
            !!nav &&
            getComputedStyle(nav).display !== 'none';
        })()`, false),
        (v) => v,
      );

      // Re-open Quick Capture and create a note, verifying bottom nav returns after submit too.
      await cdp.eval(`document.querySelector('.mobile-bottom-bar button[aria-label="Quick Capture"]').click()`);
      await until("Quick Capture bottom sheet re-opens", () => safeEval(`!!document.querySelector('.qc-title-input')`, false), (v) => v);
      await fill([[".qc-title-input", "iPhone Mobile Note"]]);
      await cdp.eval(`document.querySelector('.quick-capture-card .btn.primary').click()`);
      const mobileNode = await until("captured mobile note exists", async () => {
        const res = (await (await fetch(`${baseUrl}${wsPath}/nodes`)).json()) as { nodes: { id: number; title: string }[] };
        return res.nodes.find((n) => n.title === "iPhone Mobile Note") ?? null;
      }, (n) => !!n);
      await until("bottom nav bar returns after Quick Capture submit", () =>
        safeEval(`(() => {
          const nav = document.querySelector('.mobile-nav-wrap');
          return !document.documentElement.classList.contains('mobile-editing-open') &&
            !!nav &&
            getComputedStyle(nav).display !== 'none';
        })()`, false),
        (v) => v,
      );

      // Verify no page-header-bar buttons overlap each other on a 390px phone screen, and Split/⌘O are hidden.
      const headerAudit = await safeEval(`(() => {
        const btns = Array.from(document.querySelectorAll('.page-header-bar button')).filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        let overlap = false;
        for (let i = 0; i < btns.length; i++) {
          const a = btns[i].getBoundingClientRect();
          for (let j = i + 1; j < btns.length; j++) {
            const b = btns[j].getBoundingClientRect();
            if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) {
              overlap = true;
            }
          }
        }
        const desktopOnlyHidden = Array.from(document.querySelectorAll('.tabbar-desktop-only')).every((el) => getComputedStyle(el).display === 'none');
        return { count: btns.length, overlap, desktopOnlyHidden };
      })()`, { count: 0, overlap: true, desktopOnlyHidden: false });
      assert(headerAudit.count >= 2 && !headerAudit.overlap && headerAudit.desktopOnlyHidden, `mobile header clean with zero overlaps: ${JSON.stringify(headerAudit)}`);

      // Focusing editor on phone reveals touch formatting toolbar and checklist button works.
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await openPage(mobileNode!.id);
      await until("editor mounts", () => safeEval(`!!document.querySelector('.page-editor-wrap .cm-content')`, false), (v) => v);
      await cdp.eval(`document.querySelector('.page-editor-wrap .cm-content').focus()`);
      await until("touch formatting toolbar docked cleanly at top of visualViewport and bottom nav hidden while editing", () =>
        safeEval(`(() => {
          const tb = document.querySelector('.touch-format-toolbar');
          const nav = document.querySelector('.mobile-nav-wrap');
          if (!tb || !nav) return false;
          const tbStyle = getComputedStyle(tb);
          const navStyle = getComputedStyle(nav);
          const r = tb.getBoundingClientRect();
          const vvTop = window.visualViewport ? window.visualViewport.offsetTop : 0;
          return tbStyle.display !== 'none' && Math.abs(r.top - vvTop) <= 2 && Number(tbStyle.zIndex) >= 120 && navStyle.display === 'none';
        })()`, false),
        (v) => v,
      );
      await cdp.eval(`document.querySelector('.touch-format-toolbar button[aria-label="Checklist"]').click()`);
      await until("checklist item renders checkbox immediately without raw - [ ] flash", () =>
        safeEval(`!!document.querySelector('.page-editor-wrap .cm-md-checkbox')`, false),
        (v) => v,
      );
      // Indent & outdent + Quick Insert (+) opens the slash menu cleanly on mobile.
      await cdp.eval(`document.querySelector('.touch-format-toolbar button[aria-label="Indent"]').click()`);
      const indented = await until("indent saves to server", () => nodeBody(mobileNode!.id), (b) => b.startsWith("  - [ ]"));
      assert(indented.startsWith("  - [ ]"), `expected indented checklist: ${JSON.stringify(indented)}`);
      await cdp.eval(`document.querySelector('.touch-format-toolbar button[aria-label="Outdent"]').click()`);
      const outdented = await until("outdent saves to server", () => nodeBody(mobileNode!.id), (b) => b.startsWith("- [ ]"));
      assert(outdented.startsWith("- [ ]"), `expected outdented checklist: ${JSON.stringify(outdented)}`);
      await cdp.eval(`document.querySelector('.touch-format-toolbar button[aria-label="Quick insert"]').click()`);
      await until("quick insert opens slash menu portaled to body without covering the / line", () =>
        safeEval(`(() => {
          const m = document.querySelector('.slash-menu.floating');
          const scroll = document.querySelector('.node-page-scroll');
          const line = document.querySelector('.page-editor-wrap .cm-activeLine, .page-editor-wrap .cm-line');
          const pb = scroll ? parseFloat(getComputedStyle(scroll).paddingBottom) : 0;
          if (!m || !line || m.parentElement !== document.body || pb < 300) return false;
          const mr = m.getBoundingClientRect();
          const lr = line.getBoundingClientRect();
          return mr.top >= lr.bottom - 2 || mr.bottom <= lr.top + 2;
        })()`, false),
        (v) => v,
      );
      // Simulate iOS keyboard dismiss (blur) while caret sits right after `/`, then reopen keyboard (focus):
      // slash menu must close on dismiss and cleanly reopen on focus even when selection hasn't moved.
      await cdp.eval(`document.querySelector('.touch-format-toolbar button[aria-label="Done editing"]').click()`);
      await until("slash menu closes when keyboard dismissed", () => safeEval(`!document.querySelector('.slash-menu.floating')`, false), (v) => v);
      await cdp.eval(`document.querySelector('.page-editor-wrap .cm-content').focus()`);
      await until("slash menu reopens on refocus over /", () => safeEval(`!!document.querySelector('.slash-menu.floating')`, false), (v) => v);
      // Pick Heading 1 from slash menu: auto-starts on its own line, hides raw `# `, and accepts typing cleanly without jumping!
      await cdp.eval(`(() => {
        const item = [...document.querySelectorAll('.slash-menu .slash-item')].find((b) => b.textContent?.includes('Heading 1'));
        item?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      })()`);
      await until("heading 1 renders cleanly without raw # syntax", () =>
        safeEval(`(() => {
          const h1 = document.querySelector('.page-editor-wrap .cm-line.cm-md-h1');
          return !!h1 && !h1.textContent?.includes('#');
        })()`, false),
        (v) => v,
      );
      await cdp.send("Input.insertText", { text: "Mobile Title" });
      const withHeading = await until("typing into Heading 1 saves # Mobile Title", () => nodeBody(mobileNode!.id), (b) => b.includes("# Mobile Title"));
      assert(withHeading.includes("# Mobile Title"), `expected # Mobile Title in body: ${JSON.stringify(withHeading)}`);
      // Dismiss editor, verify + Embed and View dropdown stay anchored inside 390x844 above the bottom nav,
      // then open page ⋯ action sheet and verify Delete page is inside the viewport & works!
      await cdp.eval(`document.querySelector('.touch-format-toolbar button[aria-label="Done editing"]').click()`);
      await until("mobile bottom nav returns after Done editing", () =>
        safeEval(`(() => {
          const nav = document.querySelector('.mobile-nav-wrap');
          return !!nav && getComputedStyle(nav).display !== 'none';
        })()`, false),
        (v) => v,
      );
      // Verify + Embed opens portaled, fits horizontally (0..390), and clears the bottom nav bar.
      await cdp.eval(`document.querySelector('.embed-menu-anchor button')?.click()`);
      const embedBox = await until("embed menu stays anchored below button inside 390x844 above bottom nav", () =>
        safeEval(`(() => {
          const btn = document.querySelector('.embed-menu-anchor button');
          const m = document.querySelector('.embed-menu-popover');
          const nav = document.querySelector('.mobile-nav-wrap');
          if (!btn || !m || !nav) return null;
          const br = btn.getBoundingClientRect();
          const mr = m.getBoundingClientRect();
          const nr = nav.getBoundingClientRect();
          return {
            portaled: m.parentElement === document.body,
            left: Math.round(mr.left),
            right: Math.round(mr.right),
            top: Math.round(mr.top),
            bottom: Math.round(mr.bottom),
            btnBottom: Math.round(br.bottom),
            navTop: Math.round(nr.top),
          };
        })()`, null as { portaled: boolean; left: number; right: number; top: number; bottom: number; btnBottom: number; navTop: number } | null),
        (v) => !!v && v.portaled && v.left >= 0 && v.right <= 391 && v.top >= v.btnBottom && v.bottom <= v.navTop + 1,
      );
      assert(embedBox && embedBox.portaled, `embed menu fits cleanly on phone: ${JSON.stringify(embedBox)}`);
      await cdp.eval(`document.querySelector('.embed-menu-anchor button')?.click()`);
      // Verify View dropdown opens anchored right under its button (not jumped to bottom / cut off behind nav).
      await cdp.eval(`document.querySelector('.page-view-btn')?.click()`);
      const viewBox = await until("view dropdown stays anchored below button inside 390x844 above bottom nav", () =>
        safeEval(`(() => {
          const btn = document.querySelector('.page-view-btn');
          const m = document.querySelector('.page-view-popover');
          const nav = document.querySelector('.mobile-nav-wrap');
          if (!btn || !m || !nav) return null;
          const br = btn.getBoundingClientRect();
          const mr = m.getBoundingClientRect();
          const nr = nav.getBoundingClientRect();
          return {
            portaled: m.parentElement === document.body,
            left: Math.round(mr.left),
            right: Math.round(mr.right),
            top: Math.round(mr.top),
            bottom: Math.round(mr.bottom),
            btnBottom: Math.round(br.bottom),
            navTop: Math.round(nr.top),
          };
        })()`, null as { portaled: boolean; left: number; right: number; top: number; bottom: number; btnBottom: number; navTop: number } | null),
        (v) => !!v && v.portaled && v.left >= 0 && v.right <= 391 && v.top >= v.btnBottom && v.top <= v.btnBottom + 24 && v.bottom <= v.navTop + 1,
      );
      assert(viewBox && viewBox.portaled, `view dropdown fits cleanly under button on phone: ${JSON.stringify(viewBox)}`);
      await cdp.eval(`document.querySelector('.page-view-btn')?.click()`);
      await until("page menu button visible", () => safeEval(`!!document.querySelector('.page-menu-btn')`, false), (v) => v);
      await cdp.eval(`document.querySelector('.page-menu-btn').click()`);
      const menuBox = await until("page menu opens cleanly inside 390x844 viewport above bottom nav with Delete visible", () =>
        safeEval(`(() => {
          const m = document.querySelector('.page-menu-popover');
          const del = document.querySelector('.page-menu-delete');
          const nav = document.querySelector('.mobile-nav-wrap');
          if (!m || !del || !nav) return null;
          const r = m.getBoundingClientRect();
          const nr = nav.getBoundingClientRect();
          return { left: r.left, right: r.right, bottom: r.bottom, navTop: nr.top, hasDel: !!del };
        })()`, null as { left: number; right: number; bottom: number; navTop: number; hasDel: boolean } | null),
        (v) => !!v && v.hasDel && v.left >= 0 && v.right <= 391 && v.bottom <= v.navTop + 1,
      );
      assert(menuBox && menuBox.hasDel, `page menu fits cleanly on phone: ${JSON.stringify(menuBox)}`);
      await cdp.eval(`document.querySelector('.page-menu-delete').click()`);
      await until("deleted mobile note moves to Trash", async () => {
        const res = (await (await fetch(`${baseUrl}${wsPath}/nodes`)).json()) as { nodes: { id: number; props?: Record<string, unknown> }[] };
        const found = res.nodes.find((n) => n.id === mobileNode!.id);
        return !found || !!found.props?._trashed;
      }, (v) => v);

      // Verify a multi-column Collection page fits 390px cleanly without overflowing the document horizontally.
      const colPage = (await post(`${wsPath}/nodes`, { title: "Mobile Tasks", view_mode: "collection" })) as { id: number };
      await post(`${wsPath}/nodes`, {
        title: "Mobile Row One",
        parent_id: colPage.id,
        props: { Status: "In Progress", Priority: "High", Owner: "Alex", Due: "2026-12-20" },
      });
      await openPage(colPage.id);
      const colFit = await until("multi-column collection table fits 390px viewport cleanly", () =>
        safeEval(`(() => {
          const table = document.querySelector('table.data-table');
          if (!table) return null;
          const firstTh = table.querySelector('th.table-name-th');
          const nameTd = table.querySelector('td.table-name-cell');
          const secondTd = nameTd?.nextElementSibling;
          const openPill = nameTd?.querySelector('.table-open-pill');
          const thCount = table.querySelectorAll('thead th').length;
          const nameR = nameTd?.getBoundingClientRect();
          const secR = secondTd?.getBoundingClientRect();
          return {
            docScrollW: document.documentElement.scrollWidth,
            thW: firstTh ? Math.round(firstTh.getBoundingClientRect().width) : 0,
            thCount,
            noColOverlap: !!(nameR && secR && secR.left >= nameR.right - 1),
            openPillHidden: !openPill || getComputedStyle(openPill).display === 'none',
          };
        })()`, null as { docScrollW: number; thW: number; thCount: number; noColOverlap: boolean; openPillHidden: boolean } | null),
        (v) => !!v && v.thCount >= 4 && v.docScrollW <= 391 && v.thW > 0 && v.thW <= 200 && v.noColOverlap && v.openPillHidden,
      );
      assert(colFit && colFit.noColOverlap && colFit.openPillHidden, `collection fits 390px phone cleanly without overlap: ${JSON.stringify(colFit)}`);
      // Verify New ▾ Templates popover portals above the sticky table on mobile (never painted behind rows!).
      await cdp.eval(`document.querySelector('.tpl-menu-trigger')?.click()`);
      const tplDiag = await until("templates popover portals cleanly above mobile table", () =>
        safeEval(`(() => {
          const trig = document.querySelector('.tpl-menu-trigger');
          const m = document.querySelector('.tpl-menu-popover');
          const portal = m?.closest('.collection-toolbar-portal');
          const r = m ? m.getBoundingClientRect() : null;
          const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(40, r.height / 2)) : null;
          return {
            hasTrig: !!trig,
            hasMenu: !!m,
            hasPortal: !!portal,
            inBaseWrap: !!(portal && portal.closest('.base-wrap')),
            hitInside: !!(m && hit && m.contains(hit)),
            hitClass: hit?.className ?? null,
            rect: r ? { t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) } : null,
          };
        })()`, null as Record<string, unknown> | null),
        (v) => !!v && v.hasMenu === true && v.hasPortal === true && v.inBaseWrap === false && v.hitInside === true,
      );
      assert(tplDiag && tplDiag.hitInside, `expected templates popover on top of mobile table: ${JSON.stringify(tplDiag)}`);
      await cdp.eval(`document.querySelector('.collection-toolbar-portal > .mobile-sheet-backdrop')?.click()`);
      await until("templates popover closes on backdrop tap", () => safeEval(`!document.querySelector('.tpl-menu-popover')`, false), (v) => v);

      // Verify switching a Collection page with child rows to Text view shows the safety banner
      // and clicking "Switch to Collection" restores the Collection view cleanly!
      await cdp.eval(`document.querySelector('.page-view-btn')?.click()`);
      await until("view picker opens", () => safeEval(`!!document.querySelector('.page-view-popover')`, false), (v) => v);
      await cdp.eval(`document.querySelector('.page-view-popover .page-view-option[data-view="text"]')?.click()`);
      await until("hidden child pages banner appears on Text view", () =>
        safeEval(`(() => {
          const b = document.querySelector('.hidden-children-banner');
          return !!b && b.textContent?.includes('1 child page');
        })()`, false),
        (v) => v,
      );
      await cdp.eval(`document.querySelector('.hidden-children-banner .btn.primary')?.click()`);
      await until("Switch to Collection restores table view", () => safeEval(`!!document.querySelector('table.data-table')`, false), (v) => v);

      // Verify Calendar view on a 390x844 phone keeps a compact month grid and shows selected-day events immediately below it.
      const todayIso = new Date().toISOString().slice(0, 10);
      const calPage = (await post(`${wsPath}/nodes`, { title: "Mobile Calendar", view_mode: "collection" })) as { id: number };
      await post(`${wsPath}/nodes`, {
        title: "Dentist Appointment",
        parent_id: calPage.id,
        props: { Date: todayIso, Status: "Planned" },
      });
      await openPage(calPage.id);
      await until("collection toolbar renders", () => safeEval(`!!document.querySelector('.base-header')`, false), (v) => v);
      // Add a Calendar view via the '+' view button if not present, or switch directly via view tab / menu.
      const calAddBtn = await safeEval(`(() => {
        const btns = Array.from(document.querySelectorAll('.base-header button'));
        const add = btns.find((b) => b.getAttribute('title')?.includes('Add view') || b.textContent?.trim() === '+');
        if (add) { add.click(); return true; }
        return false;
      })()`, false);
      if (calAddBtn) {
        await until("Calendar option in add-view menu", () =>
          safeEval(`(() => {
            const b = Array.from(document.querySelectorAll('.popover-item')).find((x) => x.textContent?.includes('Calendar'));
            if (b) { b.click(); return true; }
            return false;
          })()`, false),
          (v) => v,
        );
        const calCheck = await until("mobile calendar grid is compact and Agenda shows today's event on screen", () =>
          safeEval(`(() => {
            const grid = document.querySelector('.calendar-grid');
            const agenda = document.querySelector('.calendar-mobile-agenda');
            if (!grid || !agenda) return null;
            const gRect = grid.getBoundingClientRect();
            const aRect = agenda.getBoundingClientRect();
            const text = agenda.textContent || '';
            return {
              gridH: Math.round(gRect.height),
              agendaTop: Math.round(aRect.top),
              agendaVisible: getComputedStyle(agenda).display !== 'none' && aRect.top < 740,
              hasEvent: text.includes('Dentist Appointment'),
            };
          })()`, null as { gridH: number; agendaTop: number; agendaVisible: boolean; hasEvent: boolean } | null),
          (v) => !!v && v.gridH <= 320 && v.agendaVisible && v.hasEvent,
        );
        assert(calCheck && calCheck.hasEvent && calCheck.agendaVisible, `mobile calendar shows day events cleanly: ${JSON.stringify(calCheck)}`);
      }

      // Verify mobile Tab Switcher sheet opens cleanly from the count badge and closes cleanly.
      await cdp.eval(`document.querySelector('.tabbar-mobile-count').click()`);
      const switcherBox = await until("mobile tab switcher sheet opens inside 390x844 viewport", () =>
        safeEval(`(() => {
          const s = document.querySelector('.tab-switcher-sheet');
          if (!s) return null;
          const r = s.getBoundingClientRect();
          return { left: r.left, right: r.right, bottom: r.bottom, rows: s.querySelectorAll('.tab-switcher-row').length };
        })()`, null as { left: number; right: number; bottom: number; rows: number } | null),
        (v) => !!v && v.rows >= 1 && v.left >= 0 && v.right <= 391 && v.bottom <= 845,
      );
      assert(switcherBox && switcherBox.rows >= 1, `tab switcher sheet fits phone: ${JSON.stringify(switcherBox)}`);
      await cdp.eval(`document.querySelector('.tab-switcher-backdrop').click()`);
      await until("mobile tab switcher closes", () => safeEval(`!document.querySelector('.tab-switcher-sheet')`, false), (v) => v);
    } finally {
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
      await cdp.send("Emulation.clearDeviceMetricsOverride");
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("170. [v0.5.0] Events head, server .ics feed, public /s/:token share link, cover banner, outline & mermaid diagram", async () => {
    const page = (await post(`${wsPath}/nodes`, {
      title: "v050 Showcase",
      body_md: [
        "# Architecture",
        "Overview text",
        "## Diagram",
        "```mermaid",
        "flowchart TD",
        "  A[Client] --> B[Server]",
        "```",
      ].join("\n"),
      props: { cover: "gradient:aurora", Date: "2026-12-20", Status: "Ready" },
    })) as { id: number };

    // 1. /events/head returns monotonically positive seq
    const headRes = await fetch(`${baseUrl}${wsPath}/events/head`);
    assert(headRes.ok, `events/head status ${headRes.status}`);
    const headJson = (await headRes.json()) as { seq: number };
    assert(typeof headJson.seq === "number" && headJson.seq > 0, `events/head seq: ${JSON.stringify(headJson)}`);

    // 2. /calendar.ics returns RFC-5545 calendar including our dated page
    const icsRes = await fetch(`${baseUrl}${wsPath}/calendar.ics?date_field=Date`);
    assert(icsRes.ok, `calendar.ics status ${icsRes.status}`);
    const icsText = await icsRes.text();
    assert(
      icsText.includes("BEGIN:VCALENDAR") && icsText.includes("SUMMARY:v050 Showcase") && icsText.includes("DTSTART;VALUE=DATE:20261220"),
      `calendar.ics payload: ${icsText.slice(0, 400)}`,
    );

    // 3. Share link create -> unauthenticated GET /s/:token -> revoke -> 404
    const shCreate = (await post(`${wsPath}/nodes/${page.id}/share`, {})) as { shared: boolean; token: string };
    assert(shCreate.shared && shCreate.token.length >= 16, `share create: ${JSON.stringify(shCreate)}`);
    const pubRes = await fetch(`${baseUrl}/s/${shCreate.token}`);
    assert(pubRes.ok, `public /s/:token status ${pubRes.status}`);
    const pubHtml = await pubRes.text();
    assert(
      pubHtml.includes("v050 Showcase") && pubHtml.includes("Status") && pubHtml.includes("Ready") && pubHtml.includes("Trackr Publish"),
      `public HTML missing content`,
    );
    const revRes = await fetch(`${baseUrl}${wsPath}/nodes/${page.id}/share`, { method: "DELETE" });
    assert(revRes.ok, `share revoke status ${revRes.status}`);
    const afterRev = await fetch(`${baseUrl}/s/${shCreate.token}`);
    assert(afterRev.status === 404, `revoked share should return 404, got ${afterRev.status}`);

    // 4. UI renders Cover Banner, Outline button, and Mermaid SVG diagram cleanly
    await openPage(page.id);
    const uiState = await until("v0.5.0 page features render", () =>
      safeEval(`(() => {
        const cover = Boolean(document.querySelector('.page-cover-banner.is-gradient'));
        const outlineBtn = [...document.querySelectorAll('.ghost-tool')].find((b) => /(?:Outline|Jump)/.test(b.textContent || ''));
        const mermaidSvg = Boolean(document.querySelector('.md-mermaid-svg'));
        return { cover, hasOutlineBtn: Boolean(outlineBtn), mermaidSvg };
      })()`, null as { cover: boolean; hasOutlineBtn: boolean; mermaidSvg: boolean } | null),
      (v) => !!v && v.cover && v.hasOutlineBtn && v.mermaidSvg,
    );
    assert(uiState && uiState.cover && uiState.hasOutlineBtn && uiState.mermaidSvg, `v0.5.0 UI state: ${JSON.stringify(uiState)}`);

    // 5. v0.14.0: Reverse-chronological Activity Feed (/events?order=desc), ephemeral Live Presence, and Public Collection Sharing
    const evDesc = (await api("GET", `${wsPath}/events?order=desc&limit=5`)) as { events: { seq: number }[] };
    assert(evDesc.events.length >= 2 && evDesc.events[0].seq > evDesc.events[1].seq, `events?order=desc should be newest-first: ${JSON.stringify(evDesc.events.slice(0, 3))}`);

    const p1 = (await post(`${wsPath}/presence`, { node_id: page.id, client_id: "tab-alpha", name: "Alice" })) as { viewers: { client_id: string; name: string }[] };
    assert(Array.isArray(p1.viewers), `presence response shape: ${JSON.stringify(p1)}`);
    const p2 = (await post(`${wsPath}/presence`, { node_id: page.id, client_id: "tab-beta", name: "Bob" })) as { viewers: { client_id: string; name: string }[] };
    assert(p2.viewers.some((v) => v.client_id === "tab-alpha" && v.name === "Alice") && !p2.viewers.some((v) => v.client_id === "tab-beta"), `presence should return other viewer only: ${JSON.stringify(p2)}`);

    // Share a collection page and confirm /s/:token renders a read-only HTML table of its items.
    const pubCol = (await post(`${wsPath}/nodes`, { title: "Public Roadmap", view_mode: "collection" })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "Ship v0.14", parent_id: pubCol.id, props: { Status: "Live" } });
    const pubColShare = (await post(`${wsPath}/nodes/${pubCol.id}/share`, {})) as { shared: boolean; token: string };
    const pubColHtml = await (await fetch(`${baseUrl}/s/${pubColShare.token}`)).text();
    assert(
      pubColHtml.includes("pub-table") && pubColHtml.includes("Ship v0.14") && pubColHtml.includes("Live"),
      `shared collection HTML should render items table`,
    );
    await fetch(`${baseUrl}${wsPath}/nodes/${pubCol.id}/share`, { method: "DELETE" });

    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("171. [v0.16.0] Desktop Sync & Sharing toggle, OIDC linked sign-in providers & PKCE start redirect", async () => {
    const shareDir = `/tmp/trackr-e2e-v016-sharing-${process.pid}`;
    rmSync(shareDir, { recursive: true, force: true });
    const sharePort = extraPort(6);
    const shareProc = spawn(BINARY_PATH, ["serve", "--vaults", shareDir, "--port", String(sharePort), "--desktop"], {
      cwd: TRACKR_ROOT,
      stdio: "ignore",
    });
    const shareOrigin = `http://127.0.0.1:${sharePort}`;
    try {
      await waitForHttp(`${shareOrigin}/api/v1/meta`);

      // 1. Desktop sharing status before enabling
      const s0 = (await (await fetch(`${shareOrigin}/api/v1/desktop/sharing`)).json()) as {
        enabled: boolean;
        accounts_active: boolean;
        pairing_url: string;
      };
      assert(s0.enabled === false && s0.accounts_active === false && s0.pairing_url.length > 0, `initial sharing: ${JSON.stringify(s0)}`);

      // 2. Enable Sync & Sharing + create owner admin in one call
      const enRes = await fetch(`${shareOrigin}/api/v1/desktop/sharing`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: true,
          port: 8443,
          public_url: "https://home.example.ts.net",
          admin_username: "owner",
          admin_password: "correct horse battery",
        }),
      });
      const s1Raw = await enRes.text();
      assert(enRes.ok, `enable sharing failed: ${enRes.status} ${s1Raw}`);
      const s1 = JSON.parse(s1Raw) as {
        enabled: boolean;
        accounts_active: boolean;
        pairing_url: string;
        needs_restart: boolean;
        token?: string;
      };
      assert(
        s1.enabled === true &&
          s1.accounts_active === true &&
          s1.pairing_url === "https://home.example.ts.net" &&
          s1.needs_restart === true &&
          Boolean(s1.token),
        `enabled sharing state: ${JSON.stringify(s1)}`,
      );
      const bearer = { Authorization: `Bearer ${s1.token}` };

      // 3. Configure Google + Trackr Account OIDC providers as admin
      const pRes = await fetch(`${shareOrigin}/api/v1/server/auth-providers`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...bearer },
        body: JSON.stringify({
          id: "google",
          client_id: "test-google-cid",
          client_secret: "super-secret-value",
          enabled: true,
          allow_linking: true,
        }),
      });
      assert(pRes.ok, `upsert provider failed: ${pRes.status}`);

      // 4. Public /api/v1/meta and /api/v1/auth/providers expose safe metadata only (never client_secret)
      const metaJson = (await (await fetch(`${shareOrigin}/api/v1/meta`)).json()) as {
        auth_providers?: Array<{ id: string; label: string; kind: string; allow_linking: boolean; client_secret?: string }>;
      };
      assert(
        Array.isArray(metaJson.auth_providers) &&
          metaJson.auth_providers.length === 1 &&
          metaJson.auth_providers[0].id === "google" &&
          metaJson.auth_providers[0].label === "Google" &&
          metaJson.auth_providers[0].client_secret === undefined,
        `meta auth_providers: ${JSON.stringify(metaJson.auth_providers)}`,
      );

      // 5. OAuth start returns 302 redirect with PKCE S256 + state + callback URI
      const startRes = await fetch(`${shareOrigin}/api/v1/auth/oauth/google/start?mode=register&invite=abc123`, {
        redirect: "manual",
      });
      assert(startRes.status === 302, `expected 302 oauth start, got ${startRes.status}`);
      const loc = startRes.headers.get("location") || "";
      assert(
        loc.startsWith("https://accounts.google.com/o/oauth2/v2/auth?") &&
          loc.includes("code_challenge_method=S256") &&
          loc.includes("client_id=test-google-cid") &&
          loc.includes("state="),
        `unexpected oauth redirect: ${loc}`,
      );

      // 6. Signed-in user identities endpoint returns empty list cleanly
      const idRes = await fetch(`${shareOrigin}/api/v1/auth/identities`, { headers: bearer });
      assert(idRes.ok, `identities status ${idRes.status}`);
      const idJson = (await idRes.json()) as { identities: unknown[] };
      assert(Array.isArray(idJson.identities) && idJson.identities.length === 0, `identities: ${JSON.stringify(idJson)}`);

      // 7. Cleanly remove provider and disable sharing
      const delProv = await fetch(`${shareOrigin}/api/v1/server/auth-providers/google`, { method: "DELETE", headers: bearer });
      assert(delProv.ok, `delete provider status ${delProv.status}`);
      const disRes = await fetch(`${shareOrigin}/api/v1/desktop/sharing`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...bearer },
        body: JSON.stringify({ enabled: false }),
      });
      assert(disRes.ok, `disable sharing status ${disRes.status}`);
      const s2 = (await disRes.json()) as { enabled: boolean };
      assert(s2.enabled === false, `expected sharing disabled: ${JSON.stringify(s2)}`);
    } finally {
      shareProc.kill("SIGTERM");
      rmSync(shareDir, { recursive: true, force: true });
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

}
