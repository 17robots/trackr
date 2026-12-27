import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { encodeFlatDcf, parseFlatDcf } from "../../src/api";
import { encodeReportConfig } from "../../src/reports";
import { CdpClient, waitForHttp } from "../cdp";
import { BINARY_PATH, TRACKR_ROOT, assert } from "../e2eHarness";
import { r71Spec, type E2eFullCtx } from "./helpers";

export async function runTrashAndUndoSuite(ctx: E2eFullCtx) {
  const {
    cdp,
    baseUrl,
    cdpPort,
    extraPort,
    fixture,
    wsPath,
    api,
    post,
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
    until,
    nodeBody,
    collectionBlock,
    tapKey,
    rowPage,
    focusLine,
    safeEval,
    addAccount,
    rowSelected,
    selectInRow,
    pressDelete,
    pressUndo,
    confirmShown,
  } = ctx;

  // Opens Trash from the palette (Ctrl+O, "trash").
  const openTrash = () =>
    cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', code: 'KeyO', ctrlKey: true, bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && !document.querySelector('.cmd-input'); i++) await sleep(100);
      const inp = document.querySelector('.cmd-input');
      if (!(inp instanceof HTMLInputElement)) return 'no palette';
      inp.value = 'trash';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && !document.querySelector('.trash-list'); i++) await sleep(100);
      return document.querySelector('.trash-list') ? 'ok' : 'no trash';
    })()`);
  const stampOf = (n: any) => String(n?.props?._trashed_at ?? "");

  await test("145. [Trash] Selected rows' Delete puts the pages, the pages under them and a tile showing one of those in Trash as one step; one undo brings it all back, the tile in its row", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "G145 Host", body_md: "" })) as { id: number };
    const list = await collectionBlock(host.id, "G145 List");
    await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `G145 intro\n\n:::trackr-embed ${list}:::` });
    const r1 = (await post(`${wsPath}/nodes`, { title: "G145 One", parent_id: host.id, props: { _collection: "g145_list" } })) as { id: number };
    const r2 = (await post(`${wsPath}/nodes`, { title: "G145 Two", parent_id: host.id, props: { _collection: "g145_list" } })) as { id: number };
    const under = (await post(`${wsPath}/nodes`, { title: "G145 Under Two", parent_id: r2.id })) as { id: number };
    const other = (await post(`${wsPath}/nodes`, { title: "G145 Other", body_md: "" })) as { id: number };
    const side = await collectionBlock(other.id, "G145 Side");
    const tile = ((await post(`${wsPath}/containers/${other.id}/blocks`, { kind: "page", config_dcf: encodeFlatDcf({ title: "G145 Under Two", node_id: String(under.id) }) })) as { id: number }).id;
    const otherBody = `G145 other\n\n:::trackr-row 6:${side} 6:${tile}:::\n\nG145 end`;
    await api("PATCH", `${wsPath}/nodes/${other.id}`, { body_md: otherBody });
    await openPage(host.id);
    await until("the list shows both rows", () => safeEval(`document.querySelector('.cm-embed-slot [data-block-id="${list}"]')?.textContent ?? ''`, ""), (t) => t.includes("G145 One") && t.includes("G145 Two"));
    const clicked = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const slot = document.querySelector('.cm-embed-slot [data-block-id="${list}"]');
      const all = slot?.querySelector('.table-name-th .row-check-box');
      if (!all) return 'no select-all box';
      all.click();
      await sleep(200);
      const del = Array.from(document.querySelectorAll('.bulk-action-bar button')).find((b) => (b.textContent || '').startsWith('Delete ('));
      if (!del) return 'no Delete button';
      const label = del.textContent;
      del.click();
      return label;
    })()`);
    assert(clicked === "Delete (2)", `the bar deletes the two rows: ${clicked}`);
    const gone = await until("both rows and the page under one go to Trash", async () => Promise.all([r1.id, r2.id, under.id].map(getNode)), (ns) => ns.every(isTrashed));
    assert(new Set(gone.map(stampOf)).size === 1, `one step, one stamp: ${gone.map(stampOf)}`);
    await until("the tile showing the page under a row leaves its row", () => nodeBody(other.id), (b) => b === `G145 other\n\n:::trackr-embed ${side}:::\n\nG145 end`);
    assert(!(await blocksOf(other.id)).some((x) => x.id === tile), "the tile is in Trash with them");
    await pressKey({ key: "z", code: "KeyZ", ctrlKey: true }, 900);
    await until("one undo brings all three back", async () => Promise.all([r1.id, r2.id, under.id].map(getNode)), (ns) => ns.every((n) => !isTrashed(n)));
    const back = await until("the tile is back in its row", () => nodeBody(other.id), (b) => b === otherBody);
    assert(back === otherBody, `the other page's text is as it was: ${JSON.stringify(back)}`);
    assert((await blocksOf(other.id)).some((x) => x.id === tile), "the tile comes back with its id");
    await until("the list shows both rows again", () => safeEval(`document.querySelector('.cm-embed-slot [data-block-id="${list}"]')?.textContent ?? ''`, ""), (t) => t.includes("G145 One") && t.includes("G145 Two"));
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("146. [Trash] Restoring a page from Trash brings back the page under it and its tile in its row on another page, keeping text changed since", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "G146 Host", parent_id: fixture.spaceId, view_mode: "text" })) as { id: number };
    const shown = (await post(`${wsPath}/nodes`, { title: "G146 Shown", parent_id: fixture.spaceId, view_mode: "text" })) as { id: number };
    const child = (await post(`${wsPath}/nodes`, { title: "G146 Child", parent_id: shown.id })) as { id: number };
    const a = await collectionBlock(host.id, "G146 A");
    const tile = ((await post(`${wsPath}/containers/${host.id}/blocks`, { kind: "page", config_dcf: encodeFlatDcf({ title: "G146 Shown", node_id: String(shown.id) }) })) as { id: number }).id;
    await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `G146 intro\n\n:::trackr-row 6:${a} 6:${tile}:::\n\nG146 tail` });
    await openPage(shown.id);
    const del = await sidebarDelete(shown.id);
    assert(del === "ok", `sidebar Delete: ${del}`);
    await until("the page and the page under it go to Trash", async () => Promise.all([shown.id, child.id].map(getNode)), (ns) => ns.every(isTrashed));
    await until("the tile leaves its row", () => nodeBody(host.id), (b) => b === `G146 intro\n\n:::trackr-embed ${a}:::\n\nG146 tail`);
    // The host's text changes elsewhere meanwhile.
    await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `G146 intro, edited\n\n:::trackr-embed ${a}:::\n\nG146 tail` });
    await openPage(host.id);
    assert((await openTrash()) === "ok", "Trash opens");
    const restored = await cdp.eval(`(async () => {
      const row = Array.from(document.querySelectorAll('.trash-row')).find((r) => r.querySelector('.trash-row-title')?.textContent === 'G146 Shown');
      if (!row) return 'not in Trash: ' + Array.from(document.querySelectorAll('.trash-row-title')).map((t) => t.textContent).join(', ');
      row.querySelector('button[title="Restore page"]').click();
      await new Promise(r => setTimeout(r, 300));
      return 'ok';
    })()`);
    assert(restored === "ok", `Restore: ${restored}`);
    await until("the page and the page under it are back", async () => Promise.all([shown.id, child.id].map(getNode)), (ns) => ns.every((n) => !isTrashed(n)));
    const want = `G146 intro, edited\n\n:::trackr-row 6:${a} 6:${tile}:::\n\nG146 tail`;
    const body = await until("the tile is back in its row, with the edit kept", () => nodeBody(host.id), (b) => b === want);
    assert(body === want, `host text: ${JSON.stringify(body)}`);
    assert((await blocksOf(host.id)).some((x) => x.id === tile), "the tile comes back with its id");
    await cdp.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    await until("the host page draws the tile again", () => safeEval(`!!document.querySelector('.cm-embed-slot [data-block-id="${tile}"]')`, false), (v) => v);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("147. [Trash] A collection named by another collection's sources and by a report a button runs comes back with its id after undo; they still find it", async () => {
    const page = (await post(`${wsPath}/nodes`, { title: "G147", body_md: "" })) as { id: number };
    const col = await collectionBlock(page.id, "G147 Tasks");
    const row = (await post(`${wsPath}/nodes`, { title: "G147 Row", parent_id: page.id, props: { _collection: "g147_tasks" } })) as { id: number };
    const overview = ((await post(`${wsPath}/containers/${page.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({ title: "G147 Overview", scope: "local", view: "table", source_collections: String(col) }),
    })) as { id: number }).id;
    const spec = {
      version: 2,
      params: [],
      sources: [{ id: "s1", name: "tasks", collectionBlockId: col }],
      style: r71Spec.style,
      blocks: [{ id: "b1", kind: "items", sourceId: "s1", fields: "", showBody: false, layout: "sections" }],
    };
    const report = ((await post(`${wsPath}/containers/${page.id}/blocks`, {
      kind: "report",
      config_dcf: encodeReportConfig({ name: "G147 Report", kind: "markdown", docSpec: spec as any }),
    })) as { id: number }).id;
    const auto = ((await post(`${wsPath}/containers/${page.id}/blocks`, automationBlock({
      name: "G147 Run",
      trigger: { kind: "manual" },
      steps: [
        { kind: "generate_report", reportId: report, params: {}, saveTo: "page", pageId: page.id, filename: "g147" },
        { kind: "notify", message: "{{steps.1.text}}" },
      ],
    }))) as { id: number }).id;
    const button = ((await post(`${wsPath}/containers/${page.id}/blocks`, {
      kind: "button",
      config_dcf: encodeFlatDcf({ label: "G147 Go", action: "automation", automation_id: String(auto) }),
    })) as { id: number }).id;
    const body = `G147 intro\n\n:::trackr-row 6:${col} 6:${overview}:::\n\n:::trackr-embed ${button}:::`;
    await api("PATCH", `${wsPath}/nodes/${page.id}`, { body_md: body });
    const runs = async () => ((await api("GET", `${wsPath}/automation-runs?automation=${auto}&limit=20`)) as { runs: any[] }).runs;
    await openPage(page.id);
    const overviewText = () => safeEval(`document.querySelector('.cm-embed-slot [data-block-id="${overview}"]')?.textContent ?? ''`, "");
    await until("the overview lists the collection's row", overviewText, (t) => t.includes("G147 Row"));

    await selectInRow(col);
    await pressDelete();
    await until("Delete asks first (the collection owns a page)", confirmShown, (t) => t.includes("G147 Tasks"));
    await cdp.eval(`document.querySelector('.modal-backdrop .modal-footer .btn.danger').click()`);
    await until("the collection leaves the row", () => nodeBody(page.id), (b) => b === `G147 intro\n\n:::trackr-embed ${overview}:::\n\n:::trackr-embed ${button}:::`);
    await until("its row goes to Trash", () => getNode(row.id), (n) => isTrashed(n));

    await pressUndo();
    const back = await until("undo puts the collection back in its place", () => nodeBody(page.id), (b) => b === body);
    assert(back === body, `page text: ${JSON.stringify(back)}`);
    const blocks = await blocksOf(page.id);
    assert(blocks.some((x) => x.id === col), "the collection comes back with its id");
    assert(parseFlatDcf(blocks.find((x) => x.id === overview)!.config_dcf).source_collections === String(col), "the overview still names it");
    await until("its row is back", () => getNode(row.id), (n) => !isTrashed(n));
    await until("the overview lists the row again", overviewText, (t) => t.includes("G147 Row"));
    // The button runs the automation, whose report reads the collection by its id.
    const before = (await runs()).length;
    await cdp.eval(`document.querySelector('.cm-embed-slot [data-block-id="${button}"] button')?.click()`);
    const after = await until("the button's run reads the collection", runs, (rs) => rs.length > before && JSON.stringify(rs[0]).includes("G147 Row"));
    assert(after[0].status === "ok", `the run is ok: ${JSON.stringify(after[0]).slice(0, 300)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("148. [Vim] u straight after a delete that put the cursor in the text is the app's undo, as Ctrl+Z is", async () => {
    const { id, ids: [a] } = await rowPage("G148", ([a]) => `G148 intro\n\n:::trackr-embed ${a}:::\n\nG148 tail`, 1);
    await selectInRow(a);
    await until("A is selected", rowSelected, (v) => v === `slot:${a}`, 5000);
    await pressDelete();
    await until("Delete takes A", () => nodeBody(id), (b) => b === "G148 intro\n\nG148 tail");
    await until("the cursor goes to the text", rowSelected, (v) => v === "none");
    const mode = await until("Vim is in Normal mode", () => safeEval(`document.querySelector('.node-page-shell .vim-bottom-bar')?.textContent ?? ''`, ""), (t) => t.includes("NORMAL"));
    assert(mode.includes("NORMAL"), `vim bar: ${mode}`);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "u", code: "KeyU", windowsVirtualKeyCode: 85, text: "u" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "u", code: "KeyU", windowsVirtualKeyCode: 85 });
    const back = await until("u brings A back in its place", () => nodeBody(id), (b) => b === `G148 intro\n\n:::trackr-embed ${a}:::\n\nG148 tail`);
    assert(back === `G148 intro\n\n:::trackr-embed ${a}:::\n\nG148 tail`, `page text: ${JSON.stringify(back)}`);
    assert((await blocksOf(id)).some((x) => x.id === a), "A comes back with its id");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("149. [Trash] Ctrl+Z pressed while a delete is still on its way to a slow server undoes that delete, not the one before it", async () => {
    const { id, ids: [a, b, c] } = await rowPage("G149", ([a, b, c]) => `G149 intro\n\n:::trackr-row 4:${a} 4:${b} 4:${c}:::\n\nG149 tail`, 3);
    await selectInRow(a);
    await until("A is selected", rowSelected, (v) => v === String(a), 5000);
    await pressDelete();
    await until("A goes", () => nodeBody(id), (body) => body === `G149 intro\n\n:::trackr-row 6:${b} 6:${c}:::\n\nG149 tail`);
    await until("B is selected", rowSelected, (v) => v === String(b), 5000);
    // The server now answers a delete only after 1.5 s.
    await cdp.eval(`(() => {
      window.__g149Fetch = window.fetch;
      window.fetch = (input, init) => {
        const url = String(input && input.url ? input.url : input);
        if (/\\/trash$/.test(url)) return new Promise((r) => setTimeout(r, 1500)).then(() => window.__g149Fetch(input, init));
        return window.__g149Fetch(input, init);
      };
    })()`);
    try {
      await pressDelete();
      const shown = await safeEval(`!!document.querySelector('.cm-embed-slot [data-block-id="${b}"]')`, true);
      assert(!shown, "B is gone from the page at once");
      assert((await nodeBody(id)).includes(`${b}`), "the server doesn't have the delete yet");
      await pressUndo();
      await Bun.sleep(2500);
      const body = await until("the undo waits for B's delete, then brings B back", () => nodeBody(id), (x) => x === `G149 intro\n\n:::trackr-row 6:${b} 6:${c}:::\n\nG149 tail`);
      assert(body === `G149 intro\n\n:::trackr-row 6:${b} 6:${c}:::\n\nG149 tail`, `page text: ${JSON.stringify(body)}`);
      const ids = (await blocksOf(id)).map((x) => x.id);
      assert(ids.includes(b) && !ids.includes(a), `B is back and A stays deleted: ${ids}`);
      await until("the page draws B again", () => safeEval(`!!document.querySelector('.cm-embed-slot [data-block-id="${b}"]')`, false), (v) => v);
    } finally {
      await cdp.eval(`(() => { if (window.__g149Fetch) window.fetch = window.__g149Fetch; })()`);
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("150. [MCP] trackr_delete_node moves a page, the page under it and the tile showing it to Trash as the app does; Trash brings them back whole", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "G150 Host", body_md: "" })) as { id: number };
    const shown = (await post(`${wsPath}/nodes`, { title: "G150 Shown" })) as { id: number };
    const child = (await post(`${wsPath}/nodes`, { title: "G150 Child", parent_id: shown.id })) as { id: number };
    const gone = (await post(`${wsPath}/nodes`, { title: "G150 Gone" })) as { id: number };
    const a = await collectionBlock(host.id, "G150 A");
    const tile = ((await post(`${wsPath}/containers/${host.id}/blocks`, { kind: "page", config_dcf: encodeFlatDcf({ title: "G150 Shown", node_id: String(shown.id) }) })) as { id: number }).id;
    const goneTile = ((await post(`${wsPath}/containers/${host.id}/blocks`, { kind: "page", config_dcf: encodeFlatDcf({ title: "G150 Gone", node_id: String(gone.id) }) })) as { id: number }).id;
    const body = `G150 intro\n\n:::trackr-row 6:${a} 6:${tile}:::\n\n:::trackr-embed ${goneTile}:::\n\nG150 tail`;
    await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: body });
    const mcp = async (calls: { name: string; arguments: Record<string, unknown> }[]) => {
      const proc = Bun.spawn([process.execPath, join(TRACKR_ROOT, "mcp", "trackr-mcp.ts")], {
        cwd: TRACKR_ROOT,
        env: { ...process.env, TRACKR_URL: baseUrl, TRACKR_WORKSPACE: String(fixture.wsId) },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
      });
      const lines = [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } },
        ...calls.map((c, i) => ({ jsonrpc: "2.0", id: i + 2, method: "tools/call", params: c })),
      ];
      proc.stdin.write(lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
      proc.stdin.end();
      const out = await new Response(proc.stdout).text();
      await proc.exited;
      return out.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)).filter((m) => m.id >= 2);
    };
    const [soft] = await mcp([{ name: "trackr_delete_node", arguments: { id: shown.id } }]);
    const softText = String(soft?.result?.content?.[0]?.text ?? JSON.stringify(soft));
    assert(!soft?.result?.isError && /"trashed":\s*true/.test(softText), `the MCP delete answers: ${softText}`);
    const [s1, s2] = await Promise.all([getNode(shown.id), getNode(child.id)]);
    assert(isTrashed(s1) && isTrashed(s2) && stampOf(s1) === stampOf(s2) && stampOf(s1) !== "", `the page and the page under it go as one step: ${stampOf(s1)} ${stampOf(s2)}`);
    const afterSoft = `G150 intro\n\n:::trackr-embed ${a}:::\n\n:::trackr-embed ${goneTile}:::\n\nG150 tail`;
    assert((await nodeBody(host.id)) === afterSoft, `the tile leaves its row: ${JSON.stringify(await nodeBody(host.id))}`);
    assert(!(await blocksOf(host.id)).some((x) => x.id === tile), "the tile is in Trash");
    // MCP has no delete for good: a second page goes to Trash too, its tile with it.
    await mcp([{ name: "trackr_delete_node", arguments: { id: gone.id } }]);
    assert((await nodeBody(host.id)) === `G150 intro\n\n:::trackr-embed ${a}:::\n\nG150 tail`, `the second tile leaves its place: ${JSON.stringify(await nodeBody(host.id))}`);
    assert(isTrashed(await getNode(gone.id)), "the page is in Trash, not gone for good");
    // For good only from Trash: Delete forever there takes it, its trashed tile and nothing else.
    await openPage(host.id);
    assert((await openTrash()) === "ok", "Trash opens");
    const purged = await cdp.eval(`(async () => {
      const row = Array.from(document.querySelectorAll('.trash-row')).find((r) => r.querySelector('.trash-row-title')?.textContent === 'G150 Gone');
      if (!row) return 'not in Trash';
      row.querySelector('button[title="Delete permanently"]').click();
      for (let i = 0; i < 15; i++) {
        await new Promise(r => setTimeout(r, 60));
        const ok = document.querySelector('[role="alertdialog"] .btn.danger');
        if (ok) { ok.click(); break; }
      }
      await new Promise(r => setTimeout(r, 400));
      return 'ok';
    })()`);
    assert(purged === "ok", `Delete forever: ${purged}`);
    const goneNow = await until("the page is gone for good", async () => (await fetch(`${baseUrl}${wsPath}/nodes/${gone.id}`)).status, (st) => st === 404);
    assert(goneNow === 404, `the page is deleted for good: ${goneNow}`);
    // The app's Trash brings the page MCP trashed first back whole.
    const restored = await cdp.eval(`(async () => {
      const row = Array.from(document.querySelectorAll('.trash-row')).find((r) => r.querySelector('.trash-row-title')?.textContent === 'G150 Shown');
      if (!row) return 'not in Trash';
      row.querySelector('button[title="Restore page"]').click();
      await new Promise(r => setTimeout(r, 300));
      return 'ok';
    })()`);
    assert(restored === "ok", `Restore: ${restored}`);
    await until("both pages are back", async () => Promise.all([shown.id, child.id].map(getNode)), (ns) => ns.every((n) => !isTrashed(n)));
    const want = `G150 intro\n\n:::trackr-row 6:${a} 6:${tile}:::\n\nG150 tail`;
    const back = await until("the tile is back in its row", () => nodeBody(host.id), (x) => x === want);
    assert(back === want, `host text: ${JSON.stringify(back)}`);
    await cdp.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  // ---- Undo puts every tile back as it was: same id, same place, same look ----

  // A page's blocks as rows (id, kind, config_dcf, x, y, w, h), by id.
  const tileRows = async (host: number) =>
    JSON.stringify((await blocksOf(host))
      .map((b) => ({ id: b.id, kind: b.kind, config_dcf: b.config_dcf }))
      .sort((a, b) => a.id - b.id));
  // The open page's rows as drawn: each column's width and its items (id, classes, size, text).
  const tileDomOf = (c: CdpClient) => c.eval(`(() => {
    const wrap = document.querySelector('.page-editor-wrap');
    if (!wrap) return 'no page';
    const rows = [...wrap.querySelectorAll('.cm-embed-slot .notion-row')].map((row) => [...row.querySelectorAll(':scope > .notion-col')].map((col) => ({
      flex: col.style.flex,
      w: Math.round(col.getBoundingClientRect().width),
      items: [...col.querySelectorAll(':scope > [data-block-id]')].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          id: el.getAttribute('data-block-id'),
          cls: [...el.classList].filter((c) => !/focus|select|hover|drag|active|editing/.test(c)).sort().join('.'),
          w: Math.round(r.width),
          h: Math.round(r.height),
          text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 160),
        };
      }),
    })));
    return JSON.stringify(rows);
  })()`).catch(() => "") as Promise<string>;
  const tileDom = () => tileDomOf(cdp);
  // Reads until ok (or the time is up) and answers the last read; never throws.
  const settle = async <T,>(read: () => Promise<T>, ok: (v: T) => boolean, ms = 8000): Promise<T> => {
    const end = Date.now() + ms;
    let last = await read();
    while (!ok(last) && Date.now() < end) {
      await Bun.sleep(200);
      last = await read();
    }
    return last;
  };
  // The DOM once two reads 400 ms apart agree (collections fill in their rows after drawing).
  const steadyDom = async (read = tileDom) => {
    let last = await read();
    for (let i = 0; i < 40; i++) {
      await Bun.sleep(250);
      const next = await read();
      if (next === last && next !== "" && next !== "no page") return next;
      last = next;
    }
    return last;
  };
  interface G8Snap { body: string; rows: string; dom: string }
  const g8Snap = async (host: number): Promise<G8Snap> => ({ body: await nodeBody(host), rows: await tileRows(host), dom: await steadyDom() });
  const g8Fails: string[] = [];
  const g8Log: string[] = [];
  // Waits for the page to be as it was in `want` and records what differs.
  const g8Check = async (what: string, host: number, want: G8Snap, dom = tileDom) => {
    const body = await settle(() => nodeBody(host), (b) => b === want.body);
    const rows = await settle(() => tileRows(host), (r) => r === want.rows, 3000);
    const shown = await settle(dom, (d) => d === want.dom, 6000);
    const bad: string[] = [];
    if (body !== want.body) bad.push(`body ${JSON.stringify(body)} (want ${JSON.stringify(want.body)})`);
    if (rows !== want.rows) bad.push(`rows ${rows} (want ${want.rows})`);
    if (shown !== want.dom) bad.push(`dom ${shown} (want ${want.dom})`);
    g8Log.push(`${bad.length ? "✗" : "✓"} ${what}`);
    if (bad.length) g8Fails.push(`${what}: ${bad.join(" | ")}`);
  };
  const tapU = async () => {
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "u", code: "KeyU", windowsVirtualKeyCode: 85, text: "u" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "u", code: "KeyU", windowsVirtualKeyCode: 85 });
    await Bun.sleep(150);
  };
  const tapCtrlZ = async () => {
    await pressUndo();
    await Bun.sleep(150);
  };
  // The cursor in the open page's text, in Vim's Normal mode.
  const cursorInText = async () => {
    await focusLine(1);
    await Bun.sleep(150);
  };
  const button = async (host: number, label: string) =>
    ((await post(`${wsPath}/containers/${host}/blocks`, { kind: "button", config_dcf: encodeFlatDcf({ label, action: "none" }) })) as { id: number }).id;
  const pageTile = async (host: number, shown: { id: number; title: string }, cfg: Record<string, string>) =>
    ((await post(`${wsPath}/containers/${host}/blocks`, { kind: "page", config_dcf: encodeFlatDcf({ title: shown.title, node_id: String(shown.id), ...cfg }) })) as { id: number }).id;
  // Opens `host` and waits until its blocks are drawn.
  // A fresh load straight onto `host` (as openPage, without its fixed waits), once its blocks are drawn.
  const openHost = async (host: number, count: number) => {
    const drawn = () => safeEval(`window.__g8Stale ? -1 : document.querySelectorAll('.page-editor-wrap .cm-embed-slot [data-block-id]').length`, -1);
    const ready = await cdp.eval(`(() => {
      if (location.origin !== ${JSON.stringify(baseUrl)}) return false;
      localStorage.clear();
      localStorage.setItem('trackr.vaults.v1', JSON.stringify([{ label: 'E2E', url: ${JSON.stringify(baseUrl)} }]));
      localStorage.setItem('trackr.lastSession.v1', JSON.stringify({ url: ${JSON.stringify(baseUrl)}, workspaceId: ${fixture.wsId}, containerId: ${fixture.spaceId} }));
      localStorage.setItem('trackr_vim_mode', '1');
      window.__g8Stale = true;
      history.replaceState(null, '', '/#node/${host}');
      return true;
    })()`).catch(() => false);
    if (!ready) {
      await openPage(host);
      await settle(drawn, (n) => n >= count, 8000);
      return;
    }
    await cdp.send("Page.reload", {});
    await settle(drawn, (n) => n >= count, 10000);
  };
  // Runs one removal twice, undone once with u and once with Ctrl+Z; each time
  // the page's text, its block rows and the drawn tiles must be as before. A
  // case whose first round failed is set up afresh for the second.
  interface G8Setup {
    host: number;
    remove: () => Promise<void>;
    gone: () => Promise<boolean>;
    beforeU?: () => Promise<void>;
    beforeZ?: () => Promise<void>;
    undos?: number;
    dom?: () => Promise<string>;
  }
  const g8Case = async (name: string, setup: () => Promise<G8Setup>) => {
    let s = await setup();
    let want = await g8Snap(s.host);
    for (const key of ["u", "Ctrl+Z"] as const) {
      const failsBefore = g8Fails.length;
      await s.remove();
      const went = await settle(s.gone, (v) => v, 8000);
      if (!went) {
        g8Log.push(`✗ ${name} (${key}): the removal didn't happen`);
        g8Fails.push(`${name} (${key}): the removal didn't happen`);
      } else {
        await Bun.sleep(150);
        if (key === "u") await s.beforeU?.();
        else await s.beforeZ?.();
        for (let i = 0; i < (s.undos ?? 1); i++) {
          if (key === "u") await tapU();
          else await tapCtrlZ();
          await Bun.sleep(250);
        }
        await g8Check(`${name}, undone with ${key}`, s.host, want, s.dom);
      }
      if (key === "u" && g8Fails.length > failsBefore) {
        s = await setup();
        want = await g8Snap(s.host);
      }
    }
  };
  const blockGone = (host: number, id: number) => async () => !(await blocksOf(host)).some((b) => b.id === id);

  const flushG8 = () => {
    for (const l of g8Log.splice(0)) console.log(`    ${l}`);
    assert(g8Fails.length === 0, g8Fails.splice(0).join("\n"));
  };
  // Confirms the open question (a delete that takes pages or blocks with it).
  const confirmDanger = async (title: string) => {
    await settle(confirmShown, (t) => t.includes(title), 4000);
    await cdp.eval(`document.querySelector('.modal-backdrop .modal-footer .btn.danger')?.click()`);
  };

  await test("151. [Undo] Delete key, Remove from page and deleting the page a tile shows: u and Ctrl+Z put each tile back with its id, its place in its row and its look", async () => {
    await g8Case("Delete key on the middle of a 3-column row (3/6/3)", async () => {
      const host = (await post(`${wsPath}/nodes`, { title: "U151 Three", body_md: "" })) as { id: number };
      const a = await button(host.id, "U151 A");
      const b = await collectionBlock(host.id, "U151 B");
      const c = await button(host.id, "U151 C");
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `U151 intro\n\n:::trackr-row 3:${a} 6:${b} 3:${c}:::\n\nU151 tail` });
      await openHost(host.id, 3);
      return { host: host.id, remove: async () => { await selectInRow(b); await pressDelete(); }, gone: blockGone(host.id, b) };
    });
    await g8Case("Remove from page on the middle of a stacked column", async () => {
      const host = (await post(`${wsPath}/nodes`, { title: "U151 Stack", body_md: "" })) as { id: number };
      const a = await collectionBlock(host.id, "U151 SA");
      const b = await button(host.id, "U151 SB");
      const c = await button(host.id, "U151 SC");
      const d = await button(host.id, "U151 SD");
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `U151 stack intro\n\n:::trackr-row 4:${a} 8:${b},${c},${d}:::\n\nU151 stack tail` });
      await openHost(host.id, 4);
      return { host: host.id, remove: async () => { await blockMenuPick(c, "Remove from page"); }, gone: blockGone(host.id, c), beforeU: cursorInText };
    });
    await g8Case("Delete key on a block alone in a row with a text cell", async () => {
      const host = (await post(`${wsPath}/nodes`, { title: "U151 Text", body_md: "" })) as { id: number };
      const a = await collectionBlock(host.id, "U151 TA");
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `U151 text intro\n\n:::trackr-row 8:${a} 4:text\n\nU151 notes beside\n\n:::\n\nU151 text tail` });
      await openHost(host.id, 2);
      return { host: host.id, remove: async () => { await selectInRow(a); await pressDelete(); }, gone: blockGone(host.id, a) };
    });
    // A page tile with its own display settings and grid box, beside a collection.
    const tilePage = async (title: string) => {
      const host = (await post(`${wsPath}/nodes`, { title, body_md: "" })) as { id: number };
      const shown = (await post(`${wsPath}/nodes`, { title: `${title} Shown`, body_md: `${title} shown text` })) as { id: number };
      const a = await collectionBlock(host.id, `${title} A`);
      const t = await pageTile(host.id, { id: shown.id, title: `${title} Shown` }, { display: "card", color: "blue", collapsed: "false" });
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `${title} intro\n\n:::trackr-row 5:${a} 7:${t}:::\n\n${title} tail` });
      await openHost(host.id, 2);
      return { host: host.id, shown: shown.id, t };
    };
    await g8Case("Delete key on a page tile shown inline", async () => {
      const { host, t } = await tilePage("U151 Tile");
      return { host, remove: async () => { await selectInRow(t); await pressDelete(); }, gone: blockGone(host, t) };
    });
    await g8Case("Sidebar Delete of the page a tile shows", async () => {
      const { host, shown, t } = await tilePage("U151 Side");
      return { host, remove: async () => { await sidebarDelete(shown); }, gone: blockGone(host, t), beforeU: cursorInText };
    });
    await g8Case("Page key Shift+Delete on the page a tile shows (from its tab, then back to the host)", async () => {
      const { host, shown, t } = await tilePage("U151 Key");
      const back = async () => {
        await cdp.eval(`location.hash = '#node/${host}'`);
        await settle(() => safeEval(`!!document.querySelector('.page-editor-wrap .cm-embed-slot')`, false), (v) => v, 5000);
        await Bun.sleep(300);
      };
      return {
        host,
        remove: async () => {
          await cdp.eval(`location.hash = '#node/${shown}'`);
          await settle(() => safeEval(`document.title`, ""), (v) => v.includes("U151 Key Shown"), 5000);
          await Bun.sleep(300);
          await cdp.eval(`document.activeElement?.blur?.()`);
          await pressKey({ key: "Delete", code: "Delete", shiftKey: true }, 300);
          const ok = await safeEval(`!!document.querySelector('.modal .btn.danger')`, false);
          if (ok) await cdp.eval(`document.querySelector('.modal .btn.danger').click()`);
        },
        gone: blockGone(host, t),
        beforeU: async () => { await back(); await cursorInText(); },
        beforeZ: back,
      };
    });
    flushG8();
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("152. [Undo] A collection that owns a page, a section with a block in it, selected rows' Delete, typing first, and a second tab: one undo puts every tile back as it was", async () => {
    await g8Case("Delete key on a collection that owns a page (confirmed)", async () => {
      const host = (await post(`${wsPath}/nodes`, { title: "U152 Owner", body_md: "" })) as { id: number };
      const a = await button(host.id, "U152 A");
      const l = await collectionBlock(host.id, "U152 L");
      await post(`${wsPath}/nodes`, { title: "U152 Row", parent_id: host.id, props: { _collection: "u152_l" } });
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `U152 intro\n\n:::trackr-row 7:${a} 5:${l}:::\n\nU152 tail` });
      await openHost(host.id, 2);
      return { host: host.id, remove: async () => { await selectInRow(l); await pressDelete(); await confirmDanger("U152 L"); }, gone: blockGone(host.id, l) };
    });
    await g8Case("Selected rows' Delete taking a page a tile shows", async () => {
      const host = (await post(`${wsPath}/nodes`, { title: "U152 Bulk", body_md: "" })) as { id: number };
      const list = await collectionBlock(host.id, "U152 List");
      await post(`${wsPath}/nodes`, { title: "U152 One", parent_id: host.id, props: { _collection: "u152_list" } });
      const two = (await post(`${wsPath}/nodes`, { title: "U152 Two", parent_id: host.id, props: { _collection: "u152_list" } })) as { id: number };
      const under = (await post(`${wsPath}/nodes`, { title: "U152 Under", parent_id: two.id, body_md: "U152 under text" })) as { id: number };
      const t = await pageTile(host.id, { id: under.id, title: "U152 Under" }, { display: "card" });
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `U152 bulk intro\n\n:::trackr-row 7:${list} 5:${t}:::\n\nU152 bulk tail` });
      await openHost(host.id, 2);
      await settle(() => safeEval(`document.querySelector('.cm-embed-slot [data-block-id="${list}"]')?.textContent ?? ''`, ""), (x) => x.includes("U152 One") && x.includes("U152 Two"), 6000);
      return {
        host: host.id,
        remove: async () => {
          await cdp.eval(`(async () => {
            const slot = document.querySelector('.cm-embed-slot [data-block-id="${list}"]');
            slot?.querySelector('.table-name-th .row-check-box')?.click();
            await new Promise(r => setTimeout(r, 250));
            Array.from(document.querySelectorAll('.bulk-action-bar button')).find((b) => (b.textContent || '').startsWith('Delete ('))?.click();
          })()`);
        },
        gone: blockGone(host.id, t),
        beforeU: cursorInText,
      };
    });
    await g8Case("Delete key, then typing elsewhere in the page", async () => {
      const host = (await post(`${wsPath}/nodes`, { title: "U152 Typed", body_md: "" })) as { id: number };
      const a = await button(host.id, "U152 TA");
      const b = await collectionBlock(host.id, "U152 TB");
      const c = await button(host.id, "U152 TC");
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `U152 typed intro\n\n:::trackr-row 2:${a} 7:${b} 3:${c}:::\n\nU152 typed tail` });
      await openHost(host.id, 3);
      const typeInTail = async () => {
        await focusLine(5);
        await tapKey("A", 150);
        await cdp.send("Input.insertText", { text: " typed" });
        await Bun.sleep(150);
        await tapKey("Escape", 700);
      };
      return { host: host.id, remove: async () => { await selectInRow(b); await pressDelete(); }, gone: blockGone(host.id, b), beforeU: typeInTail, beforeZ: typeInTail, undos: 2 };
    });
    // A second tab shows the host page while the first deletes a tile and undoes it.
    {
      const host = (await post(`${wsPath}/nodes`, { title: "U152 Tabs", body_md: "" })) as { id: number };
      const a = await collectionBlock(host.id, "U152 WA");
      const b = await button(host.id, "U152 WB");
      const c = await button(host.id, "U152 WC");
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `U152 tabs intro\n\n:::trackr-row 4:${a} 8:${b},${c}:::\n\nU152 tabs tail` });
      await openHost(host.id, 3);
      const made = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent("about:blank")}`, { method: "PUT" })).json()) as { id: string; webSocketDebuggerUrl: string };
      const tab2 = await CdpClient.connect(made.webSocketDebuggerUrl);
      try {
        await tab2.send("Network.enable");
        await tab2.send("Network.setBlockedURLs", { urls: ["*127.0.0.1:7331*", "*localhost:7331*"] });
        await tab2.navigate(`${baseUrl}/#node/${host.id}`);
        await settle(() => tab2.eval(`document.querySelectorAll('.page-editor-wrap .cm-embed-slot [data-block-id]').length`).catch(() => 0), (n) => n >= 3, 10000);
        await cdp.send("Page.bringToFront");
        const want = await g8Snap(host.id);
        const want2 = await steadyDom(() => tileDomOf(tab2));
        const poll2 = () => tab2.eval(`document.dispatchEvent(new Event('visibilitychange'))`).catch(() => null);
        for (const key of ["u", "Ctrl+Z"] as const) {
          await selectInRow(b);
          await pressDelete();
          await settle(blockGone(host.id, b), (v) => v);
          await Bun.sleep(500);
          await poll2();
          await settle(() => tileDomOf(tab2), (d) => !d.includes(`"id":"${b}"`), 6000);
          if (key === "u") await tapU();
          else await tapCtrlZ();
          await g8Check(`Second tab open on the host, undone with ${key} (first tab)`, host.id, want);
          await Bun.sleep(500);
          await poll2();
          const shown2 = await settle(() => tileDomOf(tab2), (d) => d === want2, 8000);
          g8Log.push(`${shown2 === want2 ? "✓" : "✗"} Second tab open on the host, undone with ${key} (second tab's page)`);
          if (shown2 !== want2) g8Fails.push(`second tab, ${key}: ${shown2} (want ${want2})`);
          await Bun.sleep(900);
          const kept = await nodeBody(host.id);
          if (kept !== want.body) g8Fails.push(`second tab wrote over the restore (${key}): ${JSON.stringify(kept)}`);
        }
      } finally {
        tab2.close();
        await fetch(`http://127.0.0.1:${cdpPort}/json/close/${made.id}`).catch(() => null);
        await cdp.send("Page.bringToFront");
      }
    }
    flushG8();
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("153. [Undo] Moving a page or a block away and text edits over a row: u and Ctrl+Z put each tile back as it was", async () => {
    // A page tile on its page's parent: moving the page elsewhere (Alt+M) takes the tile.
    const movePage = async (title: string) => {
      const host = (await post(`${wsPath}/nodes`, { title, body_md: "" })) as { id: number };
      const target = (await post(`${wsPath}/nodes`, { title: `${title} Target`, body_md: "" })) as { id: number };
      const shown = (await post(`${wsPath}/nodes`, { title: `${title} Shown`, parent_id: host.id, body_md: "" })) as { id: number };
      const a = await collectionBlock(host.id, `${title} A`);
      const t = await pageTile(host.id, { id: shown.id, title: `${title} Shown` }, { display: "card" });
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `${title} intro\n\n:::trackr-row 4:${a} 8:${t}:::\n\n${title} tail` });
      await openHost(host.id, 2);
      return { host: host.id, target: target.id, shown: shown.id, t };
    };
    await g8Case("Moving the page a tile shows under another page (Alt+M)", async () => {
      const { host, shown, t } = await movePage("U153 Move");
      const back = async () => {
        await cdp.eval(`location.hash = '#node/${host}'`);
        await settle(() => safeEval(`!!document.querySelector('.page-editor-wrap .cm-embed-slot')`, false), (v) => v, 5000);
        await Bun.sleep(300);
      };
      return {
        host,
        remove: async () => {
          await cdp.eval(`location.hash = '#node/${shown}'`);
          await settle(() => safeEval(`document.title`, ""), (v) => v.includes("U153 Move Shown"), 5000);
          await Bun.sleep(300);
          await cdp.eval(`(async () => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            document.activeElement?.blur?.();
            document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', altKey: true, bubbles: true, cancelable: true }));
            let input = null;
            for (let i = 0; i < 30 && !input; i++) { await sleep(100); input = document.querySelector('.cmd-input'); }
            if (!input) return;
            input.value = 'U153 Move Target';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            await sleep(200);
            Array.from(document.querySelectorAll('.cmd-item')).find((el) => el.querySelector('.cmd-item-label')?.textContent?.trim() === 'U153 Move Target')?.click();
            for (let i = 0; i < 40 && document.querySelector('.cmd-palette'); i++) await sleep(100);
          })()`);
        },
        gone: blockGone(host, t),
        beforeU: async () => { await back(); await cursorInText(); },
        beforeZ: back,
      };
    });
    await g8Case("Move to another parent… on a collection block", async () => {
      const host = (await post(`${wsPath}/nodes`, { title: "U153 Block", body_md: "" })) as { id: number };
      await post(`${wsPath}/nodes`, { title: "U153 Block Target", body_md: "" });
      const a = await button(host.id, "U153 BA");
      const l = await collectionBlock(host.id, "U153 BL");
      const c = await button(host.id, "U153 BC");
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `U153 block intro\n\n:::trackr-row 3:${a} 6:${l} 3:${c}:::\n\nU153 block tail` });
      await openHost(host.id, 3);
      return {
        host: host.id,
        remove: async () => {
          await blockMenuPick(l, "Move to another parent");
          await cdp.eval(`(async () => {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));
            let input = null;
            for (let i = 0; i < 30 && !input; i++) { await sleep(100); input = document.querySelector('.cmd-input'); }
            if (!input) return;
            const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            set.call(input, 'U153 Block Target');
            input.dispatchEvent(new Event('input', { bubbles: true }));
            await sleep(250);
            const hit = Array.from(document.querySelectorAll('.cmd-item')).find((el) => (el.querySelector('.cmd-item-title')?.textContent || '').trim() === 'U153 Block Target');
            hit?.click();
            await sleep(600);
          })()`);
        },
        gone: blockGone(host.id, l),
        beforeU: cursorInText,
      };
    });
    // Text edits over a row's line: the blocks stay; the editor's undo puts the line back.
    const textPage = async (title: string) => {
      const host = (await post(`${wsPath}/nodes`, { title, body_md: "" })) as { id: number };
      const a = await button(host.id, `${title} A`);
      const b = await collectionBlock(host.id, `${title} B`);
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `${title} intro\n\n:::trackr-row 5:${a} 7:${b}:::\n\n${title} tail` });
      await openHost(host.id, 2);
      const row = `5:${a} 7:${b}`;
      const rowGone = async () => !(await nodeBody(host.id)).includes(row);
      return { host: host.id, rowGone, row, original: await nodeBody(host.id) };
    };
    const cmRun = (code: string) => cdp.eval(`(() => {
      const c = document.querySelector('.page-editor-wrap .cm-content');
      const v = c?.cmView?.view ?? c?.cmTile?.view ?? c?.cmTile?.root?.view;
      if (!v) return 'no view';
      v.focus();
      ${code}
      return 'ok';
    })()`);
    await g8Case("Vim: V on the line above, j j d over the row", async () => {
      const { host, rowGone } = await textPage("U153 Vis");
      return {
        host,
        remove: async () => {
          await cmRun(`v.dispatch({ selection: { anchor: v.state.doc.line(1).from } });`);
          await Bun.sleep(100);
          for (const k of ["V", "j", "j", "d"]) await tapKey(k, 120);
        },
        gone: rowGone,
      };
    });
    // Backspace (or Delete) next to a row never takes it: the row is selected instead.
    await g8Case("Insert mode: Backspace from the line below stops at the row (selected, kept)", async () => {
      const { host, row, original } = await textPage("U153 Bs");
      const bs = async () => {
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
        await Bun.sleep(120);
      };
      return {
        host,
        remove: async () => {
          await cmRun(`v.dispatch({ selection: { anchor: v.state.doc.line(5).from } });`);
          await tapKey("i", 120);
          for (let i = 0; i < 3; i++) await bs();
          await tapKey("Escape", 300);
        },
        gone: async () => {
          const body = await nodeBody(host);
          return body !== original && body.includes(row);
        },
        // Back in the text, in Normal mode: selecting the row ended Insert mode.
        beforeU: async () => {
          await cursorInText();
          const mode = await safeEval(`document.querySelector('.vim-bottom-badge')?.textContent ?? ''`, "");
          if (!mode.includes("NORMAL")) g8Fails.push(`Backspace onto a row: back in the text Vim is in ${mode || "no mode"}, not Normal`);
        },
      };
    });
    await g8Case("Typing over a selection that spans the row", async () => {
      const { host, rowGone } = await textPage("U153 Over");
      return {
        host,
        remove: async () => {
          await tapKey("i", 120);
          await cmRun(`v.dispatch({ selection: { anchor: v.state.doc.line(1).to, head: v.state.doc.line(5).from } });`);
          await cdp.send("Input.insertText", { text: "X" });
          await Bun.sleep(100);
          await tapKey("Escape", 300);
        },
        gone: rowGone,
      };
    });
    await g8Case("Ctrl+X over a selection that spans the row", async () => {
      const { host, rowGone } = await textPage("U153 Cut");
      return {
        host,
        remove: async () => {
          await tapKey("i", 120);
          await cmRun(`v.dispatch({ selection: { anchor: v.state.doc.line(1).to, head: v.state.doc.line(5).from } });`);
          await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "x", code: "KeyX", windowsVirtualKeyCode: 88, modifiers: 2, commands: ["cut"] });
          await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "x", code: "KeyX", windowsVirtualKeyCode: 88, modifiers: 2 });
          await tapKey("Escape", 300);
        },
        gone: rowGone,
      };
    });
    flushG8();
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("154. [Undo] A canvas page's page card with its own box and color, and a tile whose page MCP deleted: u and Ctrl+Z (or Trash) put each back as it was", async () => {
    // A canvas page: its page card (custom x/y/width/height and color) goes with Delete; u and Ctrl+Z bring it back.
    await post(`${wsPath}/nodes`, { title: "U154 Shown", body_md: "U154 shown text" });
    const diagram = {
      nodes: [
        { id: "u154a", type: "text", text: "U154 note", x: 0, y: 0, width: 240, height: 120 },
        { id: "u154f", type: "file", file: "U154 Shown.md", x: 37, y: 211, width: 333, height: 177, color: "4" },
      ],
      edges: [],
    };
    const map = (await post(`${wsPath}/nodes`, { title: "U154 Map", view_mode: "canvas", body_md: JSON.stringify(diagram, null, "\t") })) as { id: number };
    await openPage(map.id);
    await settle(() => safeEval(`document.querySelectorAll('.cd-node').length`, 0), (n) => n === 2, 8000);
    const cards = () => safeEval(`JSON.stringify([...document.querySelectorAll('.cd-node')].map((el) => ({
      cls: [...el.classList].filter((c) => !/selected|editing|hover/.test(c)).sort().join('.'),
      box: [el.style.left, el.style.top, el.style.width, el.style.height].join(' '),
      style: el.getAttribute('style'),
      text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
    })))`, "");
    // The diagram's cards as stored (any key order, fenced or not).
    const storedCards = async () => {
      const body = await nodeBody(map.id);
      const json = body.includes("```trackr-canvas") ? body.slice(body.indexOf("```trackr-canvas") + 16, body.lastIndexOf("```")) : body;
      try {
        const doc = JSON.parse(json) as { nodes: Record<string, unknown>[] };
        return JSON.stringify(doc.nodes.map((n) => Object.fromEntries(Object.entries(n).sort(([x], [y]) => x.localeCompare(y)))));
      } catch {
        return `unreadable ${JSON.stringify(body)}`;
      }
    };
    const wantStored = await storedCards();
    const wantCards = await steadyDom(cards);
    for (const key of ["u", "Ctrl+Z"] as const) {
      const at = (await cdp.eval(`(() => { const r = document.querySelector('.cd-node-file').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`)) as { x: number; y: number };
      for (const type of ["mousePressed", "mouseReleased"]) {
        await cdp.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
      }
      await Bun.sleep(200);
      await tapKey("Delete", 300);
      const went = await settle(storedCards, (c) => !c.includes("u154f"), 6000);
      if (went.includes("u154f")) {
        g8Fails.push(`canvas page card (${key}): the Delete didn't take it: ${went}`);
        continue;
      }
      if (key === "u") await tapU();
      else await tapCtrlZ();
      const stored = await settle(storedCards, (c) => c === wantStored, 6000);
      const shownCards = await settle(cards, (c) => c === wantCards, 4000);
      const bad = [stored !== wantStored ? `stored ${stored} (want ${wantStored})` : "", shownCards !== wantCards ? `cards ${shownCards} (want ${wantCards})` : ""].filter(Boolean);
      g8Log.push(`${bad.length ? "✗" : "✓"} A canvas page's page card, Delete undone with ${key}`);
      if (bad.length) g8Fails.push(`canvas page card (${key}): ${bad.join(" | ")}`);
      await cdp.eval(`document.activeElement?.blur?.()`);
    }

    // A page deleted by the MCP server (the same Trash step as the app's): the tile leaves the open host; Trash brings it back as it was.
    const { host, shown: gone, t } = await (async () => {
      const h = (await post(`${wsPath}/nodes`, { title: "U154 Host", body_md: "" })) as { id: number };
      const g = (await post(`${wsPath}/nodes`, { title: "U154 Gone", body_md: "U154 gone text" })) as { id: number };
      const a = await collectionBlock(h.id, "U154 A");
      const b = await button(h.id, "U154 B");
      const tile = await pageTile(h.id, { id: g.id, title: "U154 Gone" }, { display: "card", color: "green" });
      await api("PATCH", `${wsPath}/nodes/${h.id}`, { body_md: `U154 intro\n\n:::trackr-row 3:${a} 4:${b},${tile} 5:text\n\nU154 beside\n\n:::\n\nU154 tail` });
      await openHost(h.id, 3);
      return { host: h, shown: g, t: tile };
    })();
    const want = await g8Snap(host.id);
    const mcpProc = Bun.spawn([process.execPath, join(TRACKR_ROOT, "mcp", "trackr-mcp.ts")], {
      cwd: TRACKR_ROOT,
      env: { ...process.env, TRACKR_URL: baseUrl, TRACKR_WORKSPACE: String(fixture.wsId) },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    });
    mcpProc.stdin.write([
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "trackr_delete_node", arguments: { id: gone.id } } },
    ].map((l) => JSON.stringify(l)).join("\n") + "\n");
    mcpProc.stdin.end();
    await new Response(mcpProc.stdout).text();
    await mcpProc.exited;
    const left = await settle(blockGone(host.id, t), (v) => v, 6000);
    await cdp.eval(`document.dispatchEvent(new Event('visibilitychange'))`);
    const hidden = await settle(tileDom, (d) => !d.includes(`"id":"${t}"`), 8000);
    if (!left || hidden.includes(`"id":"${t}"`)) g8Fails.push(`MCP delete: the tile didn't leave (${left}) ${hidden}`);
    assert((await openTrash()) === "ok", "Trash opens");
    const restored = await cdp.eval(`(async () => {
      const row = Array.from(document.querySelectorAll('.trash-row')).find((r) => r.querySelector('.trash-row-title')?.textContent === 'U154 Gone');
      if (!row) return 'not in Trash';
      row.querySelector('button[title="Restore page"]').click();
      await new Promise(r => setTimeout(r, 300));
      return 'ok';
    })()`);
    assert(restored === "ok", `Restore: ${restored}`);
    await cdp.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    await g8Check("A tile whose page MCP deleted, restored from Trash", host.id, want);
    flushG8();
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("155. [Copies] Pins and the sidebar order changed on home show on the copy without a reload; a pin made on the copy stays when home's next change arrives", async () => {
    const dirR = `/tmp/trackr-e2e-pins-remote-${process.pid}`;
    const dirL = `/tmp/trackr-e2e-pins-local-${process.pid}`;
    for (const d of [dirR, dirL]) rmSync(d, { recursive: true, force: true });
    const portR = extraPort(3);
    const portL = extraPort(4);
    const urlR = `http://localhost:${portR}`;
    const urlL = `http://127.0.0.1:${portL}`;
    addAccount(dirR, "ann", "ann-password", ["--admin"]);
    const remote = spawn(BINARY_PATH, ["serve", "--vaults", dirR, "--port", String(portR)], { cwd: TRACKR_ROOT, stdio: "ignore" });
    const local = spawn(BINARY_PATH, ["serve", "--vaults", dirL, "--port", String(portL)], { cwd: TRACKR_ROOT, stdio: "ignore" });
    try {
      await waitForHttp(`${urlR}/api/v1/meta`);
      await waitForHttp(`${urlL}/api/v1/meta`);
      const ann = ((await (await fetch(`${urlR}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "ann", password: "ann-password" }) })).json()) as { token: string }).token;
      const asAnn = { Authorization: `Bearer ${ann}`, "Content-Type": "application/json" };
      const home = `${urlR}/v/personal/api/v1`;
      const mk = async (title: string) => (await (await fetch(`${home}/workspaces/1/nodes`, { method: "POST", headers: asAnn, body: JSON.stringify({ title }) })).json()) as { id: number };
      const [one, two, three] = [await mk("S155 One"), await mk("S155 Two"), await mk("S155 Three")];
      const homeSettings = async () =>
        parseFlatDcf(((await (await fetch(`${home}/meta`, { headers: asAnn })).json()) as { workspaces: { id: number; settings_dcf: string }[] }).workspaces.find((w) => w.id === 1)?.settings_dcf ?? "");
      const setHome = async (patch: Record<string, string>) => {
        const cur = { ...(await homeSettings()), ...patch };
        assert((await fetch(`${home}/workspaces/1`, { method: "PATCH", headers: asAnn, body: JSON.stringify({ settings_dcf: encodeFlatDcf(cur) }) })).ok, "home takes the settings");
      };
      const made = await fetch(`${urlL}/api/v1/copies`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: `${urlR}/v/personal`, token: ann }) });
      assert(made.status === 201, `this computer keeps a copy: ${made.status}`);
      const copy = ((await made.json()) as { name: string }).name;
      await until("the copy has the pages", async () => (await fetch(`${urlL}/v/${copy}/api/v1/workspaces/1/nodes/${three.id}`)).status, (st) => st === 200, 20000);

      await cdp.navigate(`${urlL}/v/${copy}/#node/${one.id}`);
      const sidebar = () => safeEval(`(() => {
        const titles = (root) => root ? Array.from(root.querySelectorAll('[data-sidebar-node-id] .tree-label')).map((e) => e.textContent.trim()).filter((t) => t.startsWith('S155')) : [];
        const fav = Array.from(document.querySelectorAll('.sidebar-section')).find((s) => s.querySelector('.sidebar-heading')?.textContent?.includes('Bookmarks'));
        return JSON.stringify({ favorites: titles(fav), pages: titles(document.querySelector('.sidebar-tree')) });
      })()`, "{}");
      await until("the copy's sidebar shows the pages", sidebar, (v) => v.includes("S155 Three"), 15000);
      await cdp.eval(`window.__s155 = 'same page load'`);

      // Home pins Two and puts Three first: the copy shows both, with no reload.
      await setHome({ pinned: `${two.id}`, sidebar_order: `${three.id},${two.id},${one.id}` });
      const want1 = JSON.stringify({ favorites: ["S155 Two"], pages: ["S155 Three", "S155 Two", "S155 One"] });
      const got1 = await until("home's pins and order show on the copy", sidebar, (v) => v === want1, 30000);
      assert(got1 === want1, `the copy shows home's pins and order: ${got1}`);
      assert((await safeEval(`window.__s155 ?? ''`, "")) === "same page load", "the page was not reloaded");

      // A pin made here goes first; once home has it, home's next change (the
      // order) shows here and the pin made here stays.
      const pinned = await cdp.eval(`(() => {
        const pin = document.querySelector('.sidebar-tree [data-sidebar-node-id="${one.id}"] .tree-action[title="Pin to Favorites"]');
        if (!pin) return 'no pin button';
        pin.click();
        return 'ok';
      })()`);
      assert(pinned === "ok", `pin One on the copy: ${pinned}`);
      await until("the pin shows at once", sidebar, (v) => JSON.parse(v).favorites?.join("|") === "S155 One|S155 Two", 4000);
      const homePins = await until("home gets the pin", async () => (await homeSettings()).pinned ?? "", (p) => p === `${one.id},${two.id}`, 30000);
      assert(homePins === `${one.id},${two.id}`, `home has the copy's pin: ${homePins}`);
      await setHome({ sidebar_order: `${one.id},${three.id},${two.id}` });
      const want2 = JSON.stringify({ favorites: ["S155 One", "S155 Two"], pages: ["S155 One", "S155 Three", "S155 Two"] });
      const got2 = await until("home's new order shows with the pin kept", sidebar, (v) => v === want2, 30000);
      assert(got2 === want2, `the copy keeps its pin and shows home's order: ${got2}`);
      assert((await safeEval(`window.__s155 ?? ''`, "")) === "same page load", "still no reload");
    } finally {
      remote.kill("SIGKILL");
      local.kill("SIGKILL");
      for (const d of [dirR, dirL]) rmSync(d, { recursive: true, force: true });
    }
    assert(cdp.errors.filter((e) => !e.includes("401") && !e.includes("403")).length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("156. [Trash] A deleted automation goes to Trash as one undo step; Trash lists it by its page, brings it back with its id, and deletes it for good", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "T156 Host", view_mode: "text" })) as { id: number };
    const auto = (await post(
      `${wsPath}/containers/${hub.id}/blocks`,
      automationBlock({ name: "T156 Nightly", trigger: { kind: "form" }, steps: [{ kind: "create_item", title: "T156 made" }] }),
    )) as { id: number };
    const listed = async () => ((await api("GET", `${wsPath}/trash`)) as { blocks: { id: number; host_title: string }[] }).blocks.filter((b) => b.id === auto.id);
    const live = async () => (await blocksOf(hub.id)).some((b) => b.id === auto.id);
    await openPage(hub.id);
    // Deleted from the Automations page (Delete, then Confirm delete).
    const deleteInApp = () => cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const button = (root, text) => Array.from(root.querySelectorAll('button')).find(b => (b.textContent || '').trim() === text);
      if (!document.querySelector('.auto-page')) {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
        for (let i = 0; i < 30 && !document.querySelector('.cmd-input'); i++) await sleep(100);
        const cmdInput = document.querySelector('.cmd-input');
        cmdInput.value = 'Open Automations';
        cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(150);
        cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      }
      let row = null;
      for (let i = 0; i < 50 && !row; i++) {
        await sleep(100);
        row = Array.from(document.querySelectorAll('.auto-page .auto-row-actions')).map((a) => a.parentElement).find((r) => (r?.textContent || '').includes('T156 Nightly'));
      }
      if (!row) return 'no row';
      button(row, 'Delete').click();
      await sleep(100);
      const confirm = button(row, 'Confirm delete');
      if (!confirm) return 'no confirm';
      confirm.click();
      return 'ok';
    })()`);
    assert((await deleteInApp()) === "ok", "the automation's Delete");
    assert(await settle(async () => !(await live()), (v) => v, 6000), "the automation leaves its page");
    const inTrash = await settle(listed, (l) => l.length === 1, 4000);
    assert(inTrash.length === 1 && inTrash[0].host_title === "T156 Host", `it is in Trash, named by its page: ${JSON.stringify(inTrash)}`);

    // One undo brings it back with its id.
    await cdp.eval(`document.activeElement?.blur?.()`);
    await pressUndo();
    assert(await settle(live, (v) => v, 6000), "Ctrl+Z brings the automation back");
    assert((await listed()).length === 0, "and it is out of Trash");

    // Deleted again (the server's DELETE route moves it to Trash too), Trash lists it and brings it back.
    await api("DELETE", `${wsPath}/containers/${hub.id}/blocks/${auto.id}`);
    assert(!(await live()) && (await listed()).length === 1, "the DELETE route moved it to Trash");
    await openPage(hub.id);
    assert((await openTrash()) === "ok", "Trash opens");
    const rowText = await settle(
      () => safeEval(`document.querySelector('.trash-block-row[data-block-id="${auto.id}"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? ''`, ""),
      (t) => t.includes("T156 Nightly"),
      4000,
    );
    assert(rowText.includes('automation "T156 Nightly"') && rowText.includes("on T156 Host"), `Trash lists the automation by its page: ${rowText}`);
    await cdp.eval(`document.querySelector('.trash-block-row[data-block-id="${auto.id}"] button[title="Restore block"]')?.click()`);
    assert(await settle(live, (v) => v, 6000), "Restore brings it back");
    const back = (await blocksOf(hub.id)).find((b) => b.id === auto.id);
    assert(back && String(back.config_dcf).includes("T156 Nightly"), `with its id and its config: ${JSON.stringify(back)}`);

    // In Trash once more: Delete permanently takes it for good.
    await api("DELETE", `${wsPath}/containers/${hub.id}/blocks/${auto.id}`);
    await cdp.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    await Bun.sleep(150);
    assert((await openTrash()) === "ok", "Trash opens again");
    await settle(() => safeEval(`!!document.querySelector('.trash-block-row[data-block-id="${auto.id}"]')`, false), (v) => v, 4000);
    await cdp.eval(`(async () => {
      document.querySelector('.trash-block-row[data-block-id="${auto.id}"] button[title="Delete permanently"]')?.click();
      for (let i = 0; i < 15; i++) {
        await new Promise(r => setTimeout(r, 60));
        const ok = document.querySelector('[role="alertdialog"] .btn.danger');
        if (ok) { ok.click(); break; }
      }
    })()`);
    assert((await settle(listed, (l) => l.length === 0, 6000)).length === 0, "it leaves Trash");
    const restoreGone = await rawCall("POST", `${wsPath}/trash/restore`, { block_id: auto.id });
    const after = await restoreGone.json().catch(() => ({}));
    assert(!(await live()) && JSON.stringify(after).indexOf(String(auto.id)) < 0, `it is gone for good: ${JSON.stringify(after)}`);
    await cdp.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  // Drags a collection's row (page `nodeId`) onto `target`, a CSS selector, as the app's own drag does.
  const dragRowOnto = (fromBlock: number, nodeId: number, target: string) => cdp.eval(`(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    let row = null;
    for (let i = 0; i < 40 && !row; i++) {
      row = document.querySelector('.page-editor-wrap [data-block-id="${fromBlock}"] tr[data-item-id="${nodeId}"]');
      if (!row) await sleep(100);
    }
    const to = document.querySelector(${JSON.stringify(target)});
    if (!row || !to) return 'missing ' + (row ? 'target' : 'row');
    const dt = new DataTransfer();
    row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    await sleep(80);
    const r = to.getBoundingClientRect();
    const at = { clientX: r.left + r.width / 2, clientY: r.top + Math.min(20, r.height / 2) };
    to.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
    to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
    await sleep(80);
    to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
    row.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
    return 'ok';
  })()`);
  // A host: intro, a row of collection A (listing page P) and `other`, a row of a page tile with its own look and a button, tail.
  const dropPage = async (title: string, other: (host: number) => Promise<number>) => {
    const host = (await post(`${wsPath}/nodes`, { title, body_md: "" })) as { id: number };
    const a = await collectionBlock(host.id, `${title} A`);
    const tagA = `${title} A`.toLowerCase().replace(/\W+/g, "_");
    const shown = (await post(`${wsPath}/nodes`, { title: `${title} P`, parent_id: host.id, body_md: `${title} P text`, props: { _collection: tagA } })) as { id: number };
    const seen = (await post(`${wsPath}/nodes`, { title: `${title} Seen`, body_md: `${title} seen text` })) as { id: number };
    const tile = await pageTile(host.id, { id: seen.id, title: `${title} Seen` }, { display: "card", color: "blue" });
    const btn = await button(host.id, `${title} Go`);
    const b = await other(host.id);
    await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `${title} intro\n\n:::trackr-row 5:${a} 7:${b}:::\n\n:::trackr-row 7:${tile} 5:${btn}:::\n\n${title} tail` });
    await openHost(host.id, 4);
    return { host: host.id, a, b, shown: shown.id };
  };

  await test("157. [Undo] A page dropped on a collection or into the text: u and Ctrl+Z put the page, the text, the block rows and the tiles back as they were", async () => {
    await g8Case("A page dragged from one collection onto another", async () => {
      const t = await dropPage("U157 Col", (host) => collectionBlock(host, "U157 Col B"));
      return {
        host: t.host,
        remove: async () => {
          const r = await dragRowOnto(t.a, t.shown, `.page-editor-wrap .cm-embed-slot [data-block-id="${t.b}"]`);
          if (r !== "ok") g8Fails.push(`drop on a collection: ${r}`);
        },
        gone: async () => (await getNode(t.shown)).props?._collection === "u157_col_b",
        beforeU: cursorInText,
      };
    });
    await g8Case("A page dragged into the page's text (a tile for it made there)", async () => {
      const t = await dropPage("U157 Txt", (host) => button(host, "U157 Txt B"));
      return {
        host: t.host,
        remove: async () => {
          const r = await dragRowOnto(t.a, t.shown, `.page-editor-wrap .cm-content`);
          if (r !== "ok") g8Fails.push(`drop in the text: ${r}`);
        },
        // The page leaves collection A for a tile in the text.
        gone: async () => {
          const p = await getNode(t.shown);
          const tiles = (await blocksOf(t.host)).filter((x) => x.kind === "page" && parseFlatDcf(String(x.config_dcf)).node_id === String(t.shown));
          return !p.props?._collection && tiles.length === 1;
        },
        beforeU: cursorInText,
      };
    });
    flushG8();
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("158. [Undo] Cut then paste of a page a tile shows, Vim x on a row's line, and the Delete key next to a row: u and Ctrl+Z put the text, the block rows and the tiles back as they were", async () => {
    const cmRun = (code: string) => cdp.eval(`(() => {
      const c = document.querySelector('.page-editor-wrap .cm-content');
      const v = c?.cmView?.view ?? c?.cmTile?.view ?? c?.cmTile?.root?.view;
      if (!v) return 'no view';
      v.focus();
      ${code}
      return 'ok';
    })()`);
    // Opens the row menu of page `nodeId` in the rows under `root` (a CSS selector) and picks `label`.
    const rowMenuPick = (root: string, nodeId: number, label: string) => cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      let row = null;
      for (let i = 0; i < 50 && !row; i++) {
        row = document.querySelector(${JSON.stringify(root)} + ' tr[data-item-id="${nodeId}"]');
        if (!row) await sleep(100);
      }
      if (!row) return 'no row';
      const r = row.getBoundingClientRect();
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 5 }));
      await sleep(150);
      const item = Array.from(document.querySelectorAll('.popover-item')).find((b) => (b.textContent || '').includes(${JSON.stringify(label)}));
      if (!item) return 'no ' + ${JSON.stringify(label)};
      item.click();
      await sleep(150);
      return 'ok';
    })()`);
    const clickTab = (k: number) => cdp.eval(`(() => { const t = document.querySelectorAll('.ws-tab')[${k}]; if (!t) return 'no tab'; t.click(); return 'ok'; })()`);
    // A page's model's table (a global collection page in a second tab) lists it, and the other page's table (a third tab) takes the paste.
    await g8Case("Cut a page in its model's collection page, paste it under another page", async () => {
      await api("POST", `${wsPath}/models`, { name: "u158m", schema_dcf: "priority: low | high = low" }).catch(() => null);
      const host = (await post(`${wsPath}/nodes`, { title: "U158 Cut", body_md: "" })) as { id: number };
      const other = (await post(`${wsPath}/nodes`, { title: "U158 Cut Other", view_mode: "collection" })) as { id: number };
      // Every page with the model: a global collection page (the model's own table).
      const all = (await post(`${wsPath}/nodes`, { title: "U158 Cut All", view_mode: "collection", table: { model: "u158m", scope: "global" } })) as { id: number };
      const shown = (await post(`${wsPath}/nodes`, { title: "U158 Cut P", parent_id: host.id, models: ["u158m"], body_md: "U158 Cut P text" })) as { id: number };
      const q = (await post(`${wsPath}/nodes`, { title: "U158 Cut Q", parent_id: other.id, models: ["u158m"] })) as { id: number };
      const a = await collectionBlock(host.id, "U158 Cut A");
      // A tile shows another page (a page a tile shows is in no collection's rows).
      const seen = (await post(`${wsPath}/nodes`, { title: "U158 Cut Seen", body_md: "U158 seen text" })) as { id: number };
      const tile = await pageTile(host.id, { id: seen.id, title: "U158 Cut Seen" }, { display: "card", color: "blue" });
      const btn = await button(host.id, "U158 Cut Go");
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `U158 Cut intro\n\n:::trackr-embed ${a}:::\n\n:::trackr-row 7:${tile} 5:${btn}:::\n\nU158 Cut tail` });
      await resetBrowserState();
      await cdp.eval(`Object.keys(localStorage).filter((k) => k.startsWith('trackr.tabs.v1@')).forEach((k) => localStorage.removeItem(k)); localStorage.setItem('trackr.tabs.v1', JSON.stringify({
        url: ${JSON.stringify(baseUrl)},
        workspaceId: ${fixture.wsId},
        tabs: [
          { id: 'u158-host', containerId: ${host.id}, containerTab: 'layout', expandedBlockId: null, openNodeId: ${host.id}, graphFocusNodeId: null },
          { id: 'u158-all', containerId: ${all.id}, containerTab: 'page', expandedBlockId: null, openNodeId: ${all.id}, graphFocusNodeId: null },
          { id: 'u158-other', containerId: ${other.id}, containerTab: 'page', expandedBlockId: null, openNodeId: ${other.id}, graphFocusNodeId: null },
        ],
        activeTabId: 'u158-host',
        splitTabId: null,
        splitRatio: 50,
      }))`);
      await cdp.navigate(`${baseUrl}/`);
      const drawn = () => safeEval(`document.querySelectorAll('.page-editor-wrap .cm-embed-slot [data-block-id]').length`, 0);
      await settle(drawn, (n) => n >= 3, 10000);
      await Bun.sleep(300);
      return {
        host: host.id,
        remove: async () => {
          if ((await clickTab(1)) !== "ok") g8Fails.push("no second tab");
          const cut = await rowMenuPick(".notion-db-block.fullpage", shown.id, "Cut");
          if (cut !== "ok") g8Fails.push(`cut: ${cut}`);
          if ((await clickTab(2)) !== "ok") g8Fails.push("no third tab");
          const paste = await rowMenuPick(".notion-db-block.fullpage", q.id, "Paste");
          if (paste !== "ok") g8Fails.push(`paste: ${paste}`);
          await settle(async () => (await getNode(shown.id)).parent_id, (p) => p === other.id, 6000);
          await clickTab(0);
          await settle(drawn, (n) => n >= 2, 8000);
          await Bun.sleep(300);
        },
        gone: async () => (await getNode(shown.id)).parent_id === other.id && (await blocksOf(host.id)).some((x) => x.id === tile),
        beforeU: cursorInText,
      };
    });
    // The text page: intro, a row of a button and a collection, tail.
    const rowText = async (title: string) => {
      const host = (await post(`${wsPath}/nodes`, { title, body_md: "" })) as { id: number };
      const a = await button(host.id, `${title} A`);
      const b = await collectionBlock(host.id, `${title} B`);
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `${title} intro\n\n:::trackr-row 5:${a} 7:${b}:::\n\n${title} tail` });
      await openHost(host.id, 2);
      return { host: host.id, a, row: `5:${a} 7:${b}`, original: await nodeBody(host.id) };
    };
    // Vim x with the cursor on the row's own line: the row is kept or put back; either way undo gives back exactly what was there.
    await g8Case("Vim x on the line of a row, and on the line just above it", async () => {
      const { host, original } = await rowText("U158 X");
      return {
        host,
        remove: async () => {
          await cmRun(`v.dispatch({ selection: { anchor: v.state.doc.line(1).to - 1 } });`);
          await Bun.sleep(100);
          await tapKey("x", 150);
          await cmRun(`v.dispatch({ selection: { anchor: v.state.doc.line(3).from } });`);
          await Bun.sleep(100);
          await tapKey("x", 300);
        },
        gone: async () => (await nodeBody(host)) !== original,
        undos: 2,
      };
    });
    // Delete (Insert mode) at the end of the line above a row: the blank line
    // goes, then the row's first block is selected (never taken by the text);
    // Delete again on the selected block puts it in Trash. Two undos give it all back.
    await g8Case("Insert mode: Delete from the line above selects the row's block, and Delete again takes it", async () => {
      const { host, a, row, original } = await rowText("U158 Del");
      const del = async () => {
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
        await Bun.sleep(150);
      };
      return {
        host,
        remove: async () => {
          await cmRun(`v.dispatch({ selection: { anchor: v.state.doc.line(1).to } });`);
          await tapKey("a", 120);
          await del();
          await del();
          const body = await nodeBody(host);
          const selected = await safeEval(`document.activeElement?.classList?.contains('cm-embed-slot') ?? false`, false);
          if (body === original || !body.includes(row) || !selected) g8Fails.push(`Delete next to a row: the row should be kept and selected: ${JSON.stringify(body)} selected=${selected}`);
          await del();
        },
        gone: blockGone(host, a),
        undos: 2,
        beforeU: async () => {
          await cursorInText();
          const mode = await safeEval(`document.querySelector('.vim-bottom-badge')?.textContent ?? ''`, "");
          if (!mode.includes("NORMAL")) g8Fails.push(`Delete onto a row: back in the text Vim is in ${mode || "no mode"}, not Normal`);
        },
      };
    });
    flushG8();
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("159. [Undo] One order for the whole app: text typed, a block deleted, more text typed; Ctrl+Z outside the editor and u in it take them back newest first, and redo puts them back in order", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "U159", body_md: "" })) as { id: number };
    const a = await button(host.id, "U159 A");
    const b = await button(host.id, "U159 B");
    await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `U159 one\n\n:::trackr-row 6:${a} 6:${b}:::\n\nU159 two` });
    await openHost(host.id, 2);
    const cm = (code: string) => cdp.eval(`(() => {
      const c = document.querySelector('.page-editor-wrap .cm-content');
      const v = c?.cmView?.view ?? c?.cmTile?.view ?? c?.cmTile?.root?.view;
      if (!v) return 'no view';
      v.focus();
      ${code}
      return 'ok';
    })()`);
    const typeAt = async (where: string, text: string) => {
      await cm(`v.dispatch({ selection: { anchor: ${where} } });`);
      await Bun.sleep(100);
      await tapKey("a", 120);
      await cdp.send("Input.insertText", { text });
      await Bun.sleep(150);
      await tapKey("Escape", 200);
      await cdp.eval(`document.activeElement?.blur?.()`);
    };
    const snaps = [await nodeBody(host.id)];
    await typeAt("v.state.doc.line(1).to - 1", " first");
    snaps.push(await settle(() => nodeBody(host.id), (x) => x.includes("one first")));
    await selectInRow(a);
    await pressDelete();
    assert(await settle(blockGone(host.id, a), (v) => v, 6000), "the Delete takes block A");
    snaps.push(await settle(() => nodeBody(host.id), (x) => !x.includes(`6:${a}`)));
    await typeAt("v.state.doc.length - 1", " third");
    snaps.push(await settle(() => nodeBody(host.id), (x) => x.includes("two third")));
    const live = async () => (await blocksOf(host.id)).some((x) => x.id === a);
    const steps: string[] = [];
    const expectAt = async (what: string, k: number, aLive: boolean) => {
      const body = await settle(() => nodeBody(host.id), (x) => x === snaps[k], 6000);
      const blockLive = await settle(live, (v) => v === aLive, 4000);
      steps.push(`${body === snaps[k] && blockLive === aLive ? "✓" : "✗"} ${what}`);
      if (body !== snaps[k] || blockLive !== aLive) g8Fails.push(`${what}: ${JSON.stringify(body)} (want ${JSON.stringify(snaps[k])}), A live ${blockLive}`);
    };
    // Ctrl+Z with the focus outside the editor: newest first.
    await pressUndo();
    await expectAt("Ctrl+Z takes back the text typed last", 2, false);
    await pressUndo();
    await expectAt("Ctrl+Z then brings back the deleted block", 1, true);
    // u in the editor is the same order.
    await cursorInText();
    await tapKey("u", 200);
    await expectAt("u then takes back the text typed first", 0, true);
    // Redo mirrors it: Ctrl+R in the editor, then Ctrl+Shift+Z and Ctrl+Y outside it.
    await cursorInText();
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "r", code: "KeyR", windowsVirtualKeyCode: 82, modifiers: 2 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "r", code: "KeyR", windowsVirtualKeyCode: 82, modifiers: 2 });
    await expectAt("Ctrl+R redoes the text typed first", 1, true);
    await cdp.eval(`document.activeElement?.blur?.()`);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 10 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 10 });
    await expectAt("Ctrl+Shift+Z redoes the delete", 2, false);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "y", code: "KeyY", windowsVirtualKeyCode: 89, modifiers: 2 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "y", code: "KeyY", windowsVirtualKeyCode: 89, modifiers: 2 });
    await expectAt("Ctrl+Y redoes the text typed last", 3, false);
    for (const l of steps) console.log(`    ${l}`);
    flushG8();
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });


}
