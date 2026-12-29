import type { ChildProcess } from "node:child_process";
import { encodeFlatDcf, parseFlatDcf } from "../../src/api";
import { encodeReportConfig } from "../../src/reports";
import { waitForHttp } from "../cdp";
import { assert } from "../e2eHarness";
import { FOCUS_DESC, r71Spec, type E2eFullCtx } from "./helpers";

export async function runPagesBlocksTemplatesSuite(ctx: E2eFullCtx) {
  const {
    cdp,
    baseUrl,
    extraPort,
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
    getNode,
    isTrashed,
    blocksOf,
    blockMenuPick,
    automationBlock,
    pressLevels,
    tableBlock,
    extraServer,
    runCli,
    until,
    removeVault,
    nodeBody,
    pageBlockIds,
    collectionBlock,
    pressShift,
    submitAddBlock,
    waitForEditor,
    tapKey,
    canvasJson,
    where,
    rowPage,
    rowState,
    focusLine,
    runPaletteCommand,
    templatesTitled,
  } = ctx;

  await test("90. [Sync] A joined device merges edits with home both ways, shows its state and catches up after home was offline", async () => {
    const homeDb = `/tmp/trackr-e2e-home-${process.pid}.trackr`;
    const devDb = `/tmp/trackr-e2e-device-${process.pid}.trackr`;
    removeVault(homeDb);
    removeVault(devDb);
    const homePort = extraPort(0);
    const devPort = extraPort(1);
    const homeUrl = `http://127.0.0.1:${homePort}`;
    const devUrl = `http://127.0.0.1:${devPort}`;
    let home = extraServer(homeDb, homePort);
    let device: ChildProcess | null = null;
    try {
      await waitForHttp(`${homeUrl}/api/v1/meta`);
      const token = runCli(["token", "new", homeDb, "--name", "e2e"]);
      const ws = ((await (await fetch(`${homeUrl}/api/v1/meta`)).json()) as { workspaces: { id: number }[] }).workspaces[0].id;
      const call = async (base: string, method: string, path: string, body?: unknown) => {
        const r = await fetch(`${base}/api/v1/workspaces/${ws}${path}`, {
          method,
          headers: { "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return r.ok ? r.json() : null;
      };
      const doc = (await call(homeUrl, "POST", "/nodes", { title: "S90 Plan", body_md: "one\ntwo\nthree\n" })) as { id: number };
      runCli(["sync", "join", homeUrl, devDb, "--token", token, "--name", "e2e-laptop"]);
      device = extraServer(devDb, devPort);
      await waitForHttp(`${devUrl}/api/v1/meta`);

      const bodyOf = async (base: string, id: number) => {
        const n = (await call(base, "GET", `/nodes/${id}`)) as { node?: { body_md: string }; body_md?: string } | null;
        return n ? (n.node ?? n).body_md ?? "" : "<missing>";
      };
      // Different lines changed on each side merge; a page made on the device reaches home.
      await call(homeUrl, "PATCH", `/nodes/${doc.id}`, { body_md: "one\ntwo\nTHREE home\n" });
      await call(devUrl, "PATCH", `/nodes/${doc.id}`, { body_md: "ONE laptop\ntwo\nthree\n" });
      const made = (await call(devUrl, "POST", "/nodes", { title: "S90 From laptop", body_md: "hi" })) as { id: number };
      assert(made.id > 2 ** 40, `device pages get ids in its own range: ${made.id}`);
      const merged = "ONE laptop\ntwo\nTHREE home\n";
      await until("home merges both edits", () => bodyOf(homeUrl, doc.id), (b) => b === merged);
      await until("the device gets the merge", () => bodyOf(devUrl, doc.id), (b) => b === merged);
      await until("home gets the device's page", () => bodyOf(homeUrl, made.id), (b) => b === "hi");

      // The device's sidebar footer shows its sync state after the server.
      await cdp.navigate(`${devUrl}/`);
      const pill = () => cdp.eval(`document.querySelector('.vault-sync-state')?.textContent?.trim() ?? ''`) as Promise<string>;
      await until("the device shows it is synced", pill, (t) => t === "⇅ Synced");

      // Home goes away: edits wait on the device, then go through when it is back.
      home.kill("SIGKILL");
      await call(devUrl, "PATCH", `/nodes/${made.id}`, { body_md: "written offline" });
      await until("the device says home is offline", pill, (t) => t === "⇅ Home offline · 1", 20000);
      home = extraServer(homeDb, homePort);
      await waitForHttp(`${homeUrl}/api/v1/meta`);
      await until("home gets the offline edit", () => bodyOf(homeUrl, made.id), (b) => b === "written offline", 30000);
      await until("the device is synced again", pill, (t) => t === "⇅ Synced", 20000);

      // Secrets stay on home; the device asks home for them.
      await call(devUrl, "PUT", "/secrets/S90_KEY", { value: "v" });
      const names = (await call(homeUrl, "GET", "/secrets")) as { secrets: { name: string }[] };
      assert(names.secrets.some((x) => x.name === "S90_KEY"), "a secret set on the device is saved on home");
    } finally {
      home.kill("SIGKILL");
      device?.kill("SIGKILL");
      removeVault(homeDb);
      removeVault(devDb);
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("94. [Pages] New ▾ adds a row as any kind of page, and each row shows its view glyph without a redundant view column", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "P94 Hub" })) as { id: number };
    await tableBlock(hub.id, "P94 Lists", hub.id, 1);
    await openPage(hub.id);
    const addAs = async (view: string, title: string) => {
      await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        for (let i = 0; i < 40 && !document.querySelector('.tpl-menu-trigger'); i++) await sleep(100);
        document.querySelector('.tpl-menu-trigger').click();
        await sleep(200);
        document.querySelector('.new-view-item[data-view="${view}"]').click();
        for (let i = 0; i < 40 && !document.querySelector('.modal .field input.input'); i++) await sleep(100);
        await sleep(150);
      })()`);
      const picked = await cdp.eval(`document.querySelector('.create-modal-view .active')?.dataset.view ?? ''`);
      assert(picked === view, `New ▾ ${view} preselects that view in the form, got ${picked}`);
      await cdp.eval(`(() => {
        const input = document.querySelector('.modal .field input.input');
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        set.call(input, ${JSON.stringify(title)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await Bun.sleep(150);
      await cdp.eval(`document.querySelector('.modal button[type=submit]').click()`);
      await cdp.eval(`(async () => { for (let i = 0; i < 40 && document.querySelector('.modal'); i++) await new Promise(r => setTimeout(r, 100)); })()`);
      const left = await cdp.eval(`document.querySelector('.modal') ? (document.querySelector('.modal .error-banner')?.textContent ?? 'modal still open: ' + document.querySelector('.modal .field input.input')?.value) : ''`);
      assert(!left, `creating ${title} closes the form: ${left}`);
    };
    await addAs("collection", "P94 Wishlist");
    await addAs("canvas", "P94 Board");
    const nodes = ((await api("GET", `${wsPath}/nodes`)) as { nodes: any[] }).nodes;
    const wish = nodes.find((n) => n.title === "P94 Wishlist");
    const board = nodes.find((n) => n.title === "P94 Board");
    assert(wish?.view_mode === "collection" && wish.props._collection === "p94_lists", `the collection row: ${JSON.stringify(wish)}`);
    assert(board?.view_mode === "canvas" && board.props._collection === "p94_lists", `the canvas row: ${JSON.stringify(board)}`);
    const blocks = (await api("GET", `${wsPath}/containers/${wish.id}/blocks`)) as { blocks: any[] };
    assert(blocks.blocks.some((b) => b.kind === "collection"), "a collection row holds its own table");
    await post(`${wsPath}/nodes`, { title: "P94 Socks", parent_id: wish.id });

    await openPage(hub.id);
    const rowInfo = await cdp.eval(`(async () => {
      for (let i = 0; i < 40 && document.querySelectorAll('.editable-title-wrap').length < 3; i++) await new Promise(r => setTimeout(r, 100));
      return {
        rows: Array.from(document.querySelectorAll('.editable-title-wrap')).map((el) => ({
          title: el.querySelector('.editable-title-text')?.textContent?.trim() ?? '',
          glyph: el.querySelector('.container-glyph')?.textContent?.trim() ?? '',
        })),
        viewCells: document.querySelectorAll('.view-cell').length,
      };
    })()`) as { rows: { title: string; glyph: string }[]; viewCells: number };
    const wishRow = rowInfo.rows.find((r) => r.title === "P94 Wishlist");
    const boardRow = rowInfo.rows.find((r) => r.title === "P94 Board");
    const plainRow = rowInfo.rows.find((r) => r.title !== "P94 Wishlist" && r.title !== "P94 Board");
    assert(Boolean(wishRow?.glyph) && Boolean(boardRow?.glyph) && wishRow!.glyph !== boardRow!.glyph, `collection and canvas rows show distinct view glyphs: ${JSON.stringify(rowInfo.rows)}`);
    assert(Boolean(plainRow) && plainRow!.glyph === "", `plain text row has no extra view glyph: ${JSON.stringify(rowInfo.rows)}`);
    assert(rowInfo.viewCells === 0, `no redundant auto-injected view column should render: ${JSON.stringify(rowInfo)}`);
    const rows = rowInfo.rows.map((r) => r.title);
    assert(!rows.includes("P94 Socks"), `a collection row's own pages stay out of the parent table: ${JSON.stringify(rows)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("95. [Pages] Turn into full page makes the collection a real page and keeps a link in its spot", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "P95 Hub" })) as { id: number };
    const blockId = await tableBlock(hub.id, "P95 Days", hub.id, 2);
    await post(`${wsPath}/nodes`, { title: "P95 Loose", parent_id: hub.id });
    await openPage(hub.id);
    const clicked = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('.collection-block'); i++) await sleep(100);
      const block = document.querySelector('.collection-block');
      const r = block.getBoundingClientRect();
      block.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 10 }));
      await sleep(200);
      const item = Array.from(document.querySelectorAll('.popover-item')).find((b) => b.textContent.includes('Turn into full page'));
      item?.click();
      for (let i = 0; i < 40 && !document.querySelector('.subpage-row'); i++) await sleep(100);
      return Boolean(item);
    })()`);
    assert(clicked, "the block menu offers Turn into full page");
    const nodes = ((await api("GET", `${wsPath}/nodes`)) as { nodes: any[] }).nodes;
    const page = nodes.find((n) => n.title === "P95 Days");
    assert(page?.view_mode === "collection" && page.parent_id === hub.id && page.kind === "page", `a collection page under the hub: ${JSON.stringify(page)}`);
    const rows = nodes.filter((n) => n.props?._collection === "p95_days");
    assert(rows.length === 2 && rows.every((n) => n.parent_id === page.id), `the rows move under the page: ${JSON.stringify(rows.map((n) => n.parent_id))}`);
    assert(nodes.find((n) => n.title === "P95 Loose")?.parent_id === hub.id, "other pages stay on the hub");
    const moved = (await api("GET", `${wsPath}/containers/${page.id}/blocks`)) as { blocks: any[] };
    assert(moved.blocks.some((b) => b.id === blockId), "the block keeps its id on the new page");
    const link = await cdp.eval(`document.querySelector('.subpage-row .subpage-title')?.textContent ?? ''`);
    assert(link === "P95 Days", `the hub shows a link where the block was: ${link}`);
    const opened = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      document.querySelector('.subpage-link').click();
      for (let i = 0; i < 40 && location.hash !== '#node/${page.id}'; i++) await sleep(100);
      for (let i = 0; i < 40 && !document.querySelector('.base-wrap tbody tr'); i++) await sleep(100);
      return { hash: location.hash, rows: Array.from(document.querySelectorAll('.editable-title-text')).map((el) => el.textContent.trim()) };
    })()`) as { hash: string; rows: string[] };
    assert(opened.hash === `#node/${page.id}` && opened.rows.includes("P95 Days 1"), `the link opens the page with its rows: ${JSON.stringify(opened)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("96. [Export] A page's Export… menu writes the page, its rows and runs the reports kept on it", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "X96 Hub" })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "X96 First", parent_id: hub.id, props: { status: "Done" } });
    await post(`${wsPath}/nodes`, { title: "X96 Second", parent_id: hub.id, props: { status: "Todo" } });
    await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "report",
      config_dcf: encodeReportConfig({ name: "X96 Digest", kind: "markdown", docSpec: r71Spec as any }),
    });
    await openPage(hub.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const files = [];
      const realCreate = URL.createObjectURL;
      URL.createObjectURL = (blob) => { files.push(blob); return realCreate.call(URL, blob); };
      const realClick = HTMLAnchorElement.prototype.click;
      const names = [];
      HTMLAnchorElement.prototype.click = function () { if (this.download) { names.push(this.download); return; } return realClick.call(this); };
      const openExport = async () => {
        for (let i = 0; i < 40 && !document.querySelector('.page-menu-anchor button'); i++) await sleep(100);
        document.querySelector('.page-menu-anchor button').click();
        await sleep(150);
        document.querySelector('.page-export-open').click();
        await sleep(150);
        return Array.from(document.querySelectorAll('.page-export-menu .popover-item-label')).map((el) => el.textContent.trim());
      };
      try {
        const items = await openExport();
        document.querySelector('.page-export-menu .export-csv').click();
        await sleep(200);
        const csv = files.length ? await files[0].text() : '';
        await openExport();
        document.querySelector('.page-export-menu .export-report').click();
        for (let i = 0; i < 40 && !document.querySelector('.modal h3'); i++) await sleep(100);
        return { items, names, csv, modal: document.querySelector('.modal h3')?.textContent ?? '' };
      } finally {
        URL.createObjectURL = realCreate;
        HTMLAnchorElement.prototype.click = realClick;
      }
    })()`) as { items: string[]; names: string[]; csv: string; modal: string };
    for (const label of ["Markdown (.md)", "HTML (.html)", "Print / Save as PDF", "CSV (.csv)", "JSON (.json)", "X96 Digest"]) {
      assert(res.items.includes(label), `the Export menu offers ${label}: ${JSON.stringify(res.items)}`);
    }
    assert(res.names[0]?.endsWith(".csv") && res.csv.includes("X96 First") && res.csv.includes("status"), `CSV holds the page's rows: ${JSON.stringify(res)}`);
    assert(res.modal === "X96 Digest", `a report in the menu opens its run dialog: ${res.modal}`);
    await cdp.eval(`document.querySelector('.modal-backdrop')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("97. [Pages] A hub and a note share one header and one ⋯ menu, and the view picker switches view", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "U97 Hub" })) as { id: number };
    const note = (await post(`${wsPath}/nodes`, { title: "U97 Note", parent_id: hub.id, body_md: "Hello" })) as { id: number };
    // Every part of the header, and the ⋯ items in the order they appear.
    const readPage = async (view: string) => cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('.page-header[data-view="${view}"] .page-menu-anchor button'); i++) await sleep(100);
      const header = document.querySelector('.page-header[data-view="${view}"]');
      if (!header) return null;
      const parts = ['.page-header-bar-left', '.page-header-bar-right', '.page-view-btn', '.page-pin-btn', '.page-menu-anchor', '.page-icon-btn', '.page-title-input', '.page-desc-input']
        .filter((sel) => header.querySelector(sel));
      header.querySelector('.page-menu-anchor button').click();
      await sleep(150);
      const items = Array.from(document.querySelectorAll('.page-menu-popover .popover-item')).map((b) =>
        Array.from(b.classList).find((c) => c.startsWith('page-')) + (b.dataset.view ? ':' + b.dataset.view : ''));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await sleep(100);
      return {
        parts,
        items,
        title: header.querySelector('.page-title-input').value,
        back: header.querySelector('.page-back-btn')?.textContent?.trim() ?? '',
        menuClosed: !document.querySelector('.page-menu-popover'),
      };
    })()`) as Promise<{ parts: string[]; items: string[]; title: string; back: string; menuClosed: boolean } | null>;

    await openPage(hub.id);
    const hubPage = await readPage("text");
    await openPage(note.id);
    const text = await readPage("text");
    assert(hubPage && text, `both pages render the page header: ${JSON.stringify({ hubPage, text })}`);
    assert(hubPage!.title === "U97 Hub" && text!.title === "U97 Note", `each header shows its title: ${JSON.stringify({ hubPage, text })}`);
    assert(JSON.stringify(hubPage!.parts) === JSON.stringify(text!.parts) && hubPage!.parts.length === 8, `the same header parts: ${JSON.stringify({ hubPage: hubPage!.parts, text: text!.parts })}`);
    assert(hubPage!.back === "" && text!.back.includes("U97 Hub"), `back to the parent only when there is one: ${JSON.stringify({ hubPage: hubPage!.back, text: text!.back })}`);
    assert(hubPage!.menuClosed && text!.menuClosed, "Escape closes the ⋯ menu");
    const order = [
      "page-view-option:text", "page-view-option:canvas", "page-view-option:collection",
      "page-menu-new-tab", "page-menu-reveal", "page-menu-settings", "page-menu-graph", "page-menu-history", "page-menu-attach",
      "page-menu-model", "page-menu-move", "page-menu-timer", "page-menu-icon", "page-menu-cover", "page-menu-desc",
      "page-menu-outline", "page-menu-pin", "page-menu-lock",
      "page-share-open", "page-export-open", "page-menu-template", "page-menu-delete",
    ];
    const shared = order.filter((c) => !["page-menu-history", "page-menu-attach", "page-menu-move", "page-menu-desc"].includes(c));
    for (const [name, got] of [["hub", hubPage!.items], ["text", text!.items]] as const) {
      assert(got.every((c) => order.includes(c)), `${name} ⋯ menu has only known items: ${JSON.stringify(got)}`);
      assert(JSON.stringify(got) === JSON.stringify(order.filter((c) => got.includes(c))), `${name} ⋯ menu keeps the one order: ${JSON.stringify(got)}`);
      assert(shared.every((c) => got.includes(c)), `${name} ⋯ menu has every shared item: ${JSON.stringify(got)}`);
    }

    // The header's view picker turns the text page into a collection page, and the ⋯ menu turns it back.
    const switched = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      document.querySelector('.page-header .page-view-btn').click();
      await sleep(150);
      document.querySelector('.page-view-popover .page-view-option[data-view="collection"]').click();
      for (let i = 0; i < 40 && !document.querySelector('.page-header[data-view="collection"]'); i++) await sleep(100);
      const toCollection = document.querySelector('.page-header[data-view="collection"] .page-title-input')?.value ?? '';
      const onCollection = Boolean(document.querySelector('.fullpage-db'));
      await sleep(200);
      document.querySelector('.page-header .page-menu-anchor button').click();
      await sleep(150);
      document.querySelector('.page-menu-popover .page-view-option[data-view="text"]').click();
      for (let i = 0; i < 40 && !document.querySelector('.page-header[data-view="text"]'); i++) await sleep(100);
      const toText = document.querySelector('.page-header[data-view="text"] .page-title-input')?.value ?? '';
      return { toCollection, onCollection, toText, hash: location.hash };
    })()`) as { toCollection: string; onCollection: boolean; toText: string; hash: string };
    assert(switched.toCollection === "U97 Note" && switched.onCollection, `the view picker shows the page as a collection: ${JSON.stringify(switched)}`);
    assert(switched.toText === "U97 Note", `the ⋯ menu's view picker brings the text view back: ${JSON.stringify(switched)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("98. [Pages] A tab shows one page: Back and Backspace walk up parent by parent, Escape stays, and an old saved tab opens its page", async () => {
    const root = (await post(`${wsPath}/nodes`, { title: "U98 Root", body_md: "Root text" })) as { id: number };
    const board = (await post(`${wsPath}/nodes`, { title: "U98 Board", parent_id: root.id })) as { id: number };
    const note = (await post(`${wsPath}/nodes`, { title: "U98 Note", parent_id: board.id, body_md: "Note text" })) as { id: number };
    // What the primary pane and the tab bar show, and the tab as saved.
    const SHOWN = `(() => {
      const pane = document.querySelector('.canvas-primary-pane');
      const headers = pane ? [...pane.querySelectorAll('.page-header')] : [];
      const saved = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('trackr.tabs.v1@')) || '') || 'null');
      return {
        titles: headers.map((h) => h.dataset.view + ':' + (h.querySelector('.page-title-input')?.value ?? '')),
        tabs: [...document.querySelectorAll('.ws-tab-title')].map((t) => t.textContent),
        saved: saved ? saved.tabs.map((t) => [t.containerId, t.openNodeId]) : null,
      };
    })()`;
    type Shown = { titles: string[]; tabs: string[]; saved: [number, number | null][] | null };
    const shown = () => cdp.eval(SHOWN) as Promise<Shown>;
    const waitTitle = (title: string) => cdp.eval(`(async () => {
      for (let i = 0; i < 40; i++) {
        const t = document.querySelector('.canvas-primary-pane .page-header .page-title-input')?.value;
        if (t === ${JSON.stringify(title)}) break;
        await new Promise(r => setTimeout(r, 100));
      }
      await new Promise(r => setTimeout(r, 250));
    })()`);
    const press = async (key: string) => {
      await cdp.eval(`(async () => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }));
        await new Promise(r => setTimeout(r, 300));
      })()`);
    };

    await openPage(note.id);
    await waitTitle("U98 Note");
    const onNote = await shown();
    assert(
      JSON.stringify(onNote.titles) === JSON.stringify(["text:U98 Note"]),
      `the tab shows only the page, not its parent: ${JSON.stringify(onNote)}`,
    );
    assert(JSON.stringify(onNote.tabs) === JSON.stringify(["U98 Note"]), `one tab named after the page: ${JSON.stringify(onNote)}`);
    assert(JSON.stringify(onNote.saved) === JSON.stringify([[note.id, null]]), `the saved tab holds just the page: ${JSON.stringify(onNote)}`);

    await press("Escape");
    const afterEscape = await shown();
    assert(JSON.stringify(afterEscape.titles) === JSON.stringify(["text:U98 Note"]), `Escape at rest stays on the page: ${JSON.stringify(afterEscape)}`);

    // The header's back link goes to the parent.
    await cdp.eval(`document.querySelector('.canvas-primary-pane .page-back-btn')?.click()`);
    await waitTitle("U98 Board");
    const onBoard = await shown();
    assert(
      JSON.stringify(onBoard.titles) === JSON.stringify(["text:U98 Board"]),
      `Back shows the parent: ${JSON.stringify(onBoard)}`,
    );
    assert(JSON.stringify(onBoard.saved) === JSON.stringify([[board.id, null]]), `the tab now holds the parent: ${JSON.stringify(onBoard)}`);
    await press("Escape");
    assert(JSON.stringify((await shown()).titles) === JSON.stringify(["text:U98 Board"]), "Escape at rest stays on the parent");

    // Backspace goes up again, to the page at the top, and stops there.
    await press("Backspace");
    await waitTitle("U98 Root");
    const onRoot = await shown();
    assert(JSON.stringify(onRoot.titles) === JSON.stringify(["text:U98 Root"]), `Backspace shows the next parent: ${JSON.stringify(onRoot)}`);
    await press("Backspace");
    assert(JSON.stringify((await shown()).titles) === JSON.stringify(["text:U98 Root"]), "Backspace at the top stays");

    // Backspace from the text page itself walks up too.
    await openPage(note.id);
    await waitTitle("U98 Note");
    await press("Backspace");
    await waitTitle("U98 Board");
    assert(JSON.stringify((await shown()).titles) === JSON.stringify(["text:U98 Board"]), "Backspace on a page shows its parent");

    // A tab saved before one-page tabs kept the page over its hub; it reopens on the page.
    await resetBrowserState();
    const oldTab = { id: "t_u98_old", containerId: board.id, containerTab: "layout", expandedBlockId: null, openNodeId: note.id };
    const oldState = { url: baseUrl, workspaceId: fixture.wsId, tabs: [oldTab], activeTabId: "t_u98_old", splitTabId: null, splitRatio: 50 };
    await cdp.eval(`Object.keys(localStorage).filter((k) => k.startsWith('trackr.tabs.v1@')).forEach((k) => localStorage.removeItem(k)); localStorage.setItem('trackr.tabs.v1', ${JSON.stringify(JSON.stringify(oldState))})`);
    await cdp.navigate(baseUrl);
    await waitTitle("U98 Note");
    await Bun.sleep(300);
    const reloaded = await shown();
    assert(
      JSON.stringify(reloaded.titles) === JSON.stringify(["text:U98 Note"]) && JSON.stringify(reloaded.tabs) === JSON.stringify(["U98 Note"]),
      `the old two-level tab reopens on its page: ${JSON.stringify(reloaded)}`,
    );
    assert(JSON.stringify(reloaded.saved) === JSON.stringify([[note.id, null]]), `the old tab is saved back as one page: ${JSON.stringify(reloaded)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("99. [Keys] The same key does the same thing on a hub and a note: N, [ ], m, s, Shift+R", async () => {
    const parent = (await post(`${wsPath}/nodes`, { title: "K99 Parent", body_md: "" })) as { id: number };
    const hub = (await post(`${wsPath}/nodes`, { title: "K99 Hub", parent_id: parent.id })) as { id: number };
    const text = (await post(`${wsPath}/nodes`, { title: "K99 Text", parent_id: parent.id, body_md: "Some text" })) as { id: number };
    const press = async (k: string, shift = false) => {
      const code = /^[a-z]$/i.test(k) ? "Key" + k.toUpperCase() : k === "[" ? "BracketLeft" : k === "]" ? "BracketRight" : k;
      const vk = /^[a-z]$/i.test(k) ? k.toUpperCase().charCodeAt(0) : k === "[" ? 219 : k === "]" ? 221 : 27;
      const chars = k.length === 1 ? k : "";
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text: chars, ...(shift ? { modifiers: 8 } : {}) });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, ...(shift ? { modifiers: 8 } : {}) });
      await Bun.sleep(300);
    };
    const openAt = async (id: number, view: string) => {
      await openPage(id);
      await cdp.eval(`(async () => {
        for (let i = 0; i < 40 && !document.querySelector('.canvas-primary-pane .page-header[data-view="${view}"] .page-title-input'); i++) await new Promise(r => setTimeout(r, 100));
        await new Promise(r => setTimeout(r, 200));
        document.activeElement?.blur?.();
      })()`);
    };
    const READ = `(() => {
      const header = document.querySelector('.canvas-primary-pane .page-header');
      return {
        title: document.title.split(' —')[0],
        pinned: Boolean(header?.querySelector('.page-pin-btn.active')),
        models: Boolean(document.querySelector('.model-picker-anchor .base-popover')),
        renaming: Boolean(document.activeElement?.classList?.contains('page-title-input')),
      };
    })()`;
    type Read = { title: string; pinned: boolean; models: boolean; renaming: boolean };
    const read = () => cdp.eval(READ) as Promise<Read>;

    const results: Record<string, unknown> = {};
    for (const [page, name, title, other] of [[hub, "hub", "K99 Hub", "K99 Text"], [text, "text", "K99 Text", "K99 Hub"]] as const) {
      const view = "text";
      await openAt(page.id, view);
      // s pins and unpins.
      await press("s");
      const pinned = (await read()).pinned;
      await press("s");
      const unpinned = !(await read()).pinned;
      // m opens the model picker.
      await press("m");
      const models = (await read()).models;
      await cdp.eval(`document.body.click()`);
      await openAt(page.id, view);
      // Shift+R renames: the title takes focus; Escape cancels.
      await press("R", true);
      const renaming = (await read()).renaming;
      await press("Escape");
      await openAt(page.id, view);
      // ] and [ step through the sibling pages.
      await press("]");
      const next = (await read()).title;
      await press("[");
      const back = (await read()).title;
      // N makes a child page and opens it.
      await openAt(page.id, view);
      await press("n");
      await Bun.sleep(400);
      const kids = ((await api("GET", `${wsPath}/nodes`)) as { nodes?: unknown[] } | unknown[]);
      const list = (Array.isArray(kids) ? kids : (kids as { nodes: unknown[] }).nodes) as { id: number; parent_id: number | null; title: string }[];
      const child = list.find((n) => n.parent_id === page.id);
      const opened = (await read()).title;
      const host = await getNode(page.id);
      const tiles = await blocksOf(page.id);
      const tiled = Boolean(child && tiles.some((b: any) => Number(parseFlatDcf(b.config_dcf).node_id || 0) === child.id));
      const linked = Boolean(child && String(host.body_md ?? "").includes(`[[${child.title}]]`));
      results[name] = { pinned, unpinned, models, renaming, next, back, child: child?.title ?? null, opened, tiled, linked };
      assert(pinned && unpinned, `s pins and unpins the ${name} page: ${JSON.stringify(results[name])}`);
      assert(models, `m opens the model picker on the ${name} page: ${JSON.stringify(results[name])}`);
      assert(renaming, `Shift+R renames the ${name} page: ${JSON.stringify(results[name])}`);
      assert(next === other && back === title, `] and [ step between siblings from the ${name} page: ${JSON.stringify(results[name])}`);
      assert(child && opened === child.title, `N opens a new child of the ${name} page: ${JSON.stringify(results[name])}`);
    }
    const r = results as Record<string, { tiled: boolean; linked: boolean }>;
    for (const name of ["hub", "text"]) assert(r[name].linked && !r[name].tiled, `on the ${name} page N adds a [[link]]: ${JSON.stringify(r[name])}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("100. [Sidebar] The sidebar is one tree of pages: a note under a hub under another page, no collection rows, one context menu", async () => {
    const top = (await post(`${wsPath}/nodes`, { title: "S100 Top", body_md: "" })) as { id: number };
    const board = (await post(`${wsPath}/nodes`, { title: "S100 Board", parent_id: top.id })) as { id: number };
    const note = (await post(`${wsPath}/nodes`, { title: "S100 Note", parent_id: board.id, body_md: "Hi" })) as { id: number };
    await tableBlock(board.id, "S100 Rows", board.id, 2);
    await openPage(top.id);
    const tree = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const row = (id) => document.querySelector('.sidebar-tree .tree-item[data-sidebar-node-id="' + id + '"]');
      const expand = async (id) => {
        for (let i = 0; i < 40 && !row(id); i++) await sleep(100);
        if (!row(id)) return false;
        if (!row(id).nextElementSibling?.classList.contains('tree-children')) row(id).querySelector('.tree-chevron').click();
        await sleep(150);
        return true;
      };
      if (!(await expand(${top.id}))) return { step: 'top' };
      if (!(await expand(${board.id}))) return { step: 'board' };
      const n = row(${note.id});
      const labels = Array.from(document.querySelectorAll('.sidebar-tree .tree-label')).map((l) => l.textContent);
      return {
        step: 'done',
        notePad: n ? n.style.paddingLeft : null,
        boardPad: row(${board.id})?.style.paddingLeft ?? null,
        rows: labels.filter((l) => l.startsWith('S100 Rows')).length,
      };
    })()`) as { step: string; notePad: string | null; boardPad: string | null; rows: number };
    assert(tree.step === "done" && tree.boardPad === "24px" && tree.notePad === "41px", `the text page sits two levels down: ${JSON.stringify(tree)}`);
    assert(tree.rows === 0, `collection rows stay out of the tree: ${JSON.stringify(tree)}`);

    // The text page has the same context menu; Rename renames it in place.
    const menu = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const n = document.querySelector('.sidebar-tree .tree-item[data-sidebar-node-id="${note.id}"]');
      n.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }));
      await sleep(150);
      const items = Array.from(document.querySelectorAll('.page-context-menu .popover-item')).map((b) => Array.from(b.classList).find((c) => c.startsWith('page-ctx-')));
      document.querySelector('.page-context-menu .page-ctx-rename')?.click();
      await sleep(150);
      const input = document.querySelector('.sidebar .tree-rename-input');
      if (!input) return { items, step: 'rename' };
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      desc.set.call(input, 'S100 Renamed');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await sleep(500);
      return { items, step: 'done' };
    })()`) as { items: string[]; step: string };
    const want = ["page-ctx-new-tab", "page-ctx-split", "page-ctx-pin", "page-ctx-hide", "page-ctx-new-child", "page-ctx-rename", "page-ctx-settings", "page-ctx-move", "page-ctx-delete"];
    assert(JSON.stringify(menu.items) === JSON.stringify(want), `every page has the one context menu: ${JSON.stringify(menu)}`);
    assert(menu.step === "done" && (await getNode(note.id)).title === "S100 Renamed", `Rename from the menu renames the text page: ${JSON.stringify(menu)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("101. [Create] New page with the Canvas view makes a canvas page under the current page", async () => {
    const parent = (await post(`${wsPath}/nodes`, { title: "C101 Parent", body_md: "Text" })) as { id: number };
    await openPage(parent.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('.page-header[data-view="text"] .page-title-input'); i++) await sleep(100);
      document.activeElement?.blur?.();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      let input = null;
      for (let i = 0; i < 30 && !input; i++) { await sleep(100); input = document.querySelector('.cmd-input'); }
      if (!input) return { step: 'palette' };
      input.value = 'New page';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      const item = Array.from(document.querySelectorAll('.cmd-item')).find((b) => b.querySelector('.cmd-item-label')?.textContent?.trim() === 'New page…');
      if (!item) return { step: 'command' };
      item.click();
      let modal = null;
      for (let i = 0; i < 30 && !modal; i++) { await sleep(100); modal = document.querySelector('.new-page-modal'); }
      if (!modal) return { step: 'modal' };
      const heading = modal.querySelector('h3')?.textContent ?? '';
      const views = Array.from(modal.querySelectorAll('.new-page-view')).map((b) => b.dataset.view);
      modal.querySelector('.new-page-view[data-view="canvas"]').click();
      const name = modal.querySelector('input.input');
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      desc.set.call(name, 'C101 Board');
      name.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      Array.from(modal.querySelectorAll('button')).find((b) => b.textContent.includes('Create page')).click();
      for (let i = 0; i < 40 && document.querySelector('.new-page-modal'); i++) await sleep(100);
      await sleep(400);
      return { step: 'done', heading, views, shown: document.title.split(' —')[0] };
    })()`) as { step: string; heading: string; views: string[]; shown: string };
    assert(res.step === "done", `the palette's New page… opens the dialog: ${JSON.stringify(res)}`);
    assert(res.heading === "New page in C101 Parent", `it makes the page under the current page: ${JSON.stringify(res)}`);
    assert(JSON.stringify(res.views) === JSON.stringify(["text", "canvas", "collection"]), `it offers the three views: ${JSON.stringify(res)}`);
    const r = (await api("GET", `${wsPath}/nodes`)) as { nodes?: unknown[] } | unknown[];
    const all = (Array.isArray(r) ? r : (r as { nodes: unknown[] }).nodes) as { id: number; parent_id: number | null; title: string; view_mode?: string }[];
    const made = all.find((n) => n.title === "C101 Board");
    assert(made && made.parent_id === parent.id && made.view_mode === "canvas", `a canvas page under the parent: ${JSON.stringify(made)}`);
    assert(res.shown === "C101 Board", `the new page opens: ${JSON.stringify(res)}`);
    assert((await blocksOf(parent.id)).length === 0, "a text parent gets no tile");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("102. [Delete] Deleting a page with child pages asks first and moves its tab to the parent; a leaf page goes with no question", async () => {
    const grand = (await post(`${wsPath}/nodes`, { title: "D102 Grand", body_md: "" })) as { id: number };
    const page = (await post(`${wsPath}/nodes`, { title: "D102 Page", parent_id: grand.id })) as { id: number };
    const child = (await post(`${wsPath}/nodes`, { title: "D102 Child", parent_id: page.id, body_md: "" })) as { id: number };
    const leaf = (await post(`${wsPath}/nodes`, { title: "D102 Leaf", parent_id: grand.id, body_md: "x" })) as { id: number };
    const deleteShown = async (view: string, confirm: "cancel" | "ok" | "none") => cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('.canvas-primary-pane .page-header[data-view="${view}"] .page-title-input'); i++) await sleep(100);
      await sleep(200);
      document.activeElement?.blur?.();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', shiftKey: true, bubbles: true, cancelable: true }));
      let modal = null;
      for (let i = 0; i < 10 && !modal; i++) { await sleep(80); modal = document.querySelector('.modal'); }
      const asked = modal ? modal.textContent : null;
      if (modal && ${JSON.stringify(confirm)} === 'ok') modal.querySelector('.btn.danger').click();
      if (modal && ${JSON.stringify(confirm)} === 'cancel') Array.from(modal.querySelectorAll('button')).find((b) => !b.classList.contains('danger') && b.textContent.trim() === 'Cancel')?.click();
      await sleep(800);
      const saved = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('trackr.tabs.v1@')) || '') || 'null');
      return { asked, shown: document.title.split(' —')[0], saved: saved ? saved.tabs.map((t) => t.containerId) : null };
    })()`) as Promise<{ asked: string | null; shown: string; saved: number[] | null }>;

    await openPage(page.id);
    const cancelled = await deleteShown("text", "cancel");
    assert(cancelled.asked?.includes("1 child page"), `a page with a child page asks first, with the count: ${JSON.stringify(cancelled)}`);
    assert(!isTrashed(await getNode(page.id)) && cancelled.shown === "D102 Page", `Cancel keeps the page: ${JSON.stringify(cancelled)}`);
    const deleted = await deleteShown("text", "ok");
    assert(isTrashed(await getNode(page.id)) && isTrashed(await getNode(child.id)), "the page and its child go to Trash");
    assert(deleted.shown === "D102 Grand" && JSON.stringify(deleted.saved) === JSON.stringify([grand.id]), `the tab moves to the parent: ${JSON.stringify(deleted)}`);

    await openPage(leaf.id);
    const leafGone = await deleteShown("text", "none");
    assert(leafGone.asked === null && isTrashed(await getNode(leaf.id)), `a leaf page goes to Trash with no question: ${JSON.stringify(leafGone)}`);
    assert(leafGone.shown === "D102 Grand", `its tab moves to the parent too: ${JSON.stringify(leafGone)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("103. [Peek] Peeking a text row edits its properties and shows the text read-only; Enter opens the full page", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "K103 Hub", view_mode: "text" })) as { id: number };
    await tableBlock(hub.id, "K103 Rows", hub.id, 2);
    const row = (await listNodes()).find((n) => n.title === "K103 Rows 1");
    await api("PATCH", `${wsPath}/nodes/${row.id}`, { body_md: "Intro line with **bold** words\n\n- [ ] a task", props: { note: "first note" } });
    await openPage(hub.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.base-wrap tbody tr'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    const opened = await pressLevels(["j", "j", "j", "Enter", "C-Enter"]);
    assert(opened[4].startsWith("peek "), `C-Enter on the row opens a peek: ${JSON.stringify(opened)}`);
    const peek = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('.peek-panel .page-peek-preview .md-preview'); i++) await sleep(100);
      const preview = document.querySelector('.peek-panel .page-peek-preview .md-preview');
      const box = document.querySelector('.peek-panel .page-peek-preview-box');
      const panel = document.querySelector('.peek-panel');
      return {
        view: document.querySelector('.peek-panel .page-peek')?.dataset.view ?? '',
        text: preview?.textContent ?? '',
        bold: Boolean(preview?.querySelector('strong')),
        editor: Boolean(document.querySelector('.peek-panel .cm-editor')),
        taskLocked: Boolean(preview?.querySelector('input[type=checkbox]')?.disabled),
        boxCapped: Boolean(box && panel && box.getBoundingClientRect().height <= panel.getBoundingClientRect().height * 0.5),
      };
    })()`) as { view: string; text: string; bold: boolean; editor: boolean; taskLocked: boolean; boxCapped: boolean };
    assert(peek.view === "text" && peek.text.includes("Intro line with bold words") && peek.bold, `the peek shows the text as reading-mode markdown: ${JSON.stringify(peek)}`);
    assert(!peek.editor && peek.taskLocked, `the peek's text is read-only: ${JSON.stringify(peek)}`);
    assert(peek.boxCapped, `the preview takes at most part of the peek: ${JSON.stringify(peek)}`);

    const edited = await cdp.eval(`(async () => {
      const input = [...document.querySelectorAll('.peek-panel .page-prop-input')].find((el) => el.value === 'first note');
      if (!input) return false;
      input.focus();
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(input, 'second note');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 150));
      input.blur();
      return true;
    })()`);
    assert(edited === true, "the peek lists the row's note property as an input");
    let saved = "";
    for (let i = 0; i < 30 && saved !== "second note"; i++) {
      await Bun.sleep(100);
      saved = String((await listNodes()).find((n) => n.id === row.id)?.props.note ?? "");
    }
    assert(saved === "second note", `editing a property in the peek saves it: ${saved}`);

    await cdp.eval(`document.activeElement?.blur?.()`);
    if (await cdp.eval(`Boolean(document.querySelector('.peek-panel .item-row-focused[data-item-slot]'))`)) await pressLevels(["Escape"]);
    const full = await pressLevels(["Enter"]);
    const shown = await cdp.eval(`(async () => {
      for (let i = 0; i < 40 && !document.querySelector('.node-page-shell .cm-editor'); i++) await new Promise(r => setTimeout(r, 100));
      return { peek: Boolean(document.querySelector('.peek-panel')), editor: Boolean(document.querySelector('.node-page-shell .cm-editor')), hash: location.hash };
    })()`) as { peek: boolean; editor: boolean; hash: string };
    assert(!shown.peek && shown.editor && shown.hash === `#node/${row.id}`, `Enter opens the full page with its editor: ${JSON.stringify({ full, shown })}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("104. [Peek] A collection row peeks with its first rows", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "K104 Hub", view_mode: "text" })) as { id: number };
    await tableBlock(hub.id, "K104 Lists", hub.id, 0);
    const wish = (await post(`${wsPath}/nodes`, { title: "K104 Lists 2", parent_id: hub.id, view_mode: "collection", own_blocks: true, props: { _collection: "k104_lists" } })) as { id: number };
    await tableBlock(wish.id, "K104 Wishes", wish.id, 3);
    const peekOf = async (keys: string[]) => {
      const trail = await pressLevels(keys);
      const got = await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        for (let i = 0; i < 40 && !document.querySelector('.peek-panel .page-peek-item, .peek-panel .page-peek-rows'); i++) await sleep(100);
        await sleep(150);
        const p = document.querySelector('.peek-panel .page-peek');
        return {
          title: p?.querySelector('.page-title-input')?.value ?? '',
          view: p?.dataset.view ?? '',
          items: [...document.querySelectorAll('.peek-panel .page-peek-item')].map((el) => el.textContent.trim()),
          rows: [...document.querySelectorAll('.peek-panel .page-peek-rows .page-peek-row-title')].map((el) => el.textContent.trim()),
          editor: Boolean(document.querySelector('.peek-panel .cm-editor, .peek-panel .grid-stack, .peek-panel .base-wrap')),
        };
      })()`) as { title: string; view: string; items: string[]; rows: string[]; editor: boolean };
      return { trail, ...got };
    };
    await openPage(hub.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.base-wrap tbody tr'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    const coll = await peekOf(["j", "j", "j", "Enter", "C-Enter"]);
    assert(coll.title === "K104 Lists 2" && coll.view === "collection", `a collection row peeks as a collection page: ${JSON.stringify(coll)}`);
    assert(JSON.stringify(coll.rows) === JSON.stringify(["K104 Wishes 1", "K104 Wishes 2", "K104 Wishes 3"]), `the collection preview shows its first rows: ${JSON.stringify(coll)}`);
    assert(!coll.editor, `the collection preview is not the live table: ${JSON.stringify(coll)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("105. [Peek] Escape closes a peek and gives focus back to the row it came from, in center and side modes", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "K105 Hub", view_mode: "text" })) as { id: number };
    await tableBlock(hub.id, "K105 Rows", hub.id, 3);
    await openPage(hub.id);
    await cdp.eval(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.base-wrap tbody tr'); i++) await new Promise(r => setTimeout(r, 100)); document.activeElement?.blur?.(); })()`);
    const center = await pressLevels(["j", "j", "j", "Enter", "j", "C-Enter", "Escape"]);
    assert(
      center[5].startsWith("peek ") && center[6] === "K105 Hub row:K105 Rows 2",
      `Escape closes the center peek and lands on the row: ${JSON.stringify(center)}`,
    );
    await pressLevels(["C-Enter"]);
    const toggled = await cdp.eval(`(async () => {
      document.querySelector('.peek-panel .peek-mode-btn')?.click();
      for (let i = 0; i < 20 && !document.querySelector('.peek-panel.side'); i++) await new Promise(r => setTimeout(r, 100));
      document.activeElement?.blur?.();
      return Boolean(document.querySelector('.peek-panel.side'));
    })()`);
    assert(toggled === true, "the peek's mode button switches it to the side");
    const side = await pressLevels(["Escape", "j"]);
    assert(
      side[0] === "K105 Hub row:K105 Rows 2" && side[1] === "K105 Hub row:K105 Rows 3",
      `Escape closes the side peek and j moves on from the row: ${JSON.stringify(side)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  // The page tiles a page draws, read from the page on screen.
  const readTiles = () =>
    cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('.canvas-primary-pane .page-tile'); i++) await sleep(100);
      await sleep(150);
      return [...document.querySelectorAll('.canvas-primary-pane [data-block-id]')]
        .filter((el) => el.querySelector('.page-tile'))
        .map((el) => ({
          id: Number(el.dataset.blockId),
          title: el.querySelector('.page-tile .subpage-title')?.textContent.trim() ?? '',
          meta: el.querySelector('.page-tile .subpage-meta')?.textContent.trim() ?? '',
          inline: Boolean(el.querySelector('.inline-doc-card')),
        }));
    })()`) as Promise<{ id: number; title: string; meta: string; inline: boolean }[]>;
  // The labels of a block's context menu, closed again after reading.
  const blockMenuLabels = (blockId: number) =>
    cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const el = document.querySelector('[data-block-id="${blockId}"] .page-tile');
      if (!el) return [];
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 4, clientY: r.top + 4 }));
      await sleep(200);
      const labels = [...document.querySelectorAll('.block-context-menu .popover-item')].map((b) => b.textContent.trim());
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      document.body.click();
      await sleep(150);
      return labels;
    })()`) as Promise<string[]>;

  await test("107. [Tiles] Every page tile has the same menu: show inline, open, move, settings and remove", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "T107 Host" })) as { id: number };
    const note = (await post(`${wsPath}/nodes`, { title: "T107 Note", parent_id: host.id, body_md: "one two three" })) as { id: number };
    const board = (await post(`${wsPath}/nodes`, { title: "T107 Board", parent_id: host.id })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "T107 Inside", parent_id: board.id });
    const noteTile = (await post(`${wsPath}/containers/${host.id}/blocks`, {
      kind: "page", config_dcf: encodeFlatDcf({ title: "T107 Note", node_id: String(note.id) }),
    })) as { id: number };
    const boardTile = (await post(`${wsPath}/containers/${host.id}/blocks`, {
      kind: "page", config_dcf: encodeFlatDcf({ title: "T107 Board", node_id: String(board.id) }),
    })) as { id: number };
    await openPage(host.id);
    const tiles = await readTiles();
    assert(
      JSON.stringify(tiles.map((t) => [t.title, t.meta])) === JSON.stringify([["T107 Note", "3 words"], ["T107 Board", "1 page"]]),
      `a text page shows its words and a page with children its count: ${JSON.stringify(tiles)}`,
    );
    const noteMenu = await blockMenuLabels(noteTile.id);
    const boardMenu = await blockMenuLabels(boardTile.id);
    const shared = ["Open in new tab", "Move to another parent", "Settings", "Remove from page"];
    for (const label of shared) {
      assert(noteMenu.some((l) => l.includes(label)) && boardMenu.some((l) => l.includes(label)), `both tiles offer "${label}": ${JSON.stringify({ noteMenu, boardMenu })}`);
    }
    assert(noteMenu.some((l) => l.includes("Show page text inline")) && boardMenu.some((l) => l.includes("Show page text inline")), `both tiles can show their text inline: ${JSON.stringify({ noteMenu, boardMenu })}`);

    assert((await blockMenuPick(noteTile.id, "Show page text inline")) === "ok", "Show page text inline");
    const inlineCfg = parseFlatDcf((await blocksOf(host.id)).find((b) => b.id === noteTile.id).config_dcf);
    const inlineTiles = await readTiles();
    assert(inlineCfg.display === "card" && inlineTiles.find((t) => t.id === noteTile.id)?.inline, `the note's text shows inline: ${JSON.stringify({ inlineCfg, inlineTiles })}`);
    assert((await blockMenuPick(noteTile.id, "Show as a link")) === "ok", "Show as a link");
    const linkCfg = parseFlatDcf((await blocksOf(host.id)).find((b) => b.id === noteTile.id).config_dcf);
    assert(!linkCfg.display, `the tile is a link row again: ${JSON.stringify(linkCfg)}`);

    assert((await blockMenuPick(boardTile.id, "Remove from page")) === "ok", "Remove from page");
    assert(!(await blocksOf(host.id)).some((b) => b.id === boardTile.id), "the tile is removed");
    assert(!isTrashed(await getNode(board.id)), "removing a tile keeps its page");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("109. [Keys] A collection page answers the page keys until a row is focused; j steps into the rows, N adds a row, Escape stays", async () => {
    const parent = (await post(`${wsPath}/nodes`, { title: "K109 Parent", body_md: "" })) as { id: number };
    const list = (await post(`${wsPath}/nodes`, { title: "K109 List", parent_id: parent.id, view_mode: "collection", own_blocks: true })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "K109 Next", parent_id: parent.id, body_md: "Next" });
    await tableBlock(list.id, "K109 Rows", list.id, 2);
    const press = async (k: string) => {
      const named: Record<string, [string, number]> = { "[": ["BracketLeft", 219], "]": ["BracketRight", 221], Escape: ["Escape", 27], Enter: ["Enter", 13] };
      const [code, vk] = named[k] ?? ["Key" + k.toUpperCase(), k.toUpperCase().charCodeAt(0)];
      const text = k === "Enter" ? "\r" : k.length === 1 ? k : "";
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
      await Bun.sleep(300);
    };
    const openList = async () => {
      await openPage(list.id);
      await cdp.eval(`(async () => {
        for (let i = 0; i < 40 && !(document.querySelector('.canvas-primary-pane .page-header[data-view="collection"] .page-title-input') && document.querySelector('.base-wrap tbody tr')); i++) await new Promise(r => setTimeout(r, 100));
        await new Promise(r => setTimeout(r, 200));
        document.activeElement?.blur?.();
      })()`);
    };
    const read = () => cdp.eval(`(() => ({
      title: document.title.split(' —')[0],
      hash: location.hash,
      pinned: Boolean(document.querySelector('.canvas-primary-pane .page-header .page-pin-btn.active')),
      sortOpen: Boolean(document.querySelector('.base-wrap .base-popover')),
      row: document.querySelector('.base-wrap tr.row-focused .editable-title-text')?.textContent.trim() ?? '',
      quickAdd: Boolean(document.activeElement?.closest?.('.base-wrap .inline-quick-add')),
    }))()`) as Promise<{ title: string; hash: string; pinned: boolean; sortOpen: boolean; row: string; quickAdd: boolean }>;

    // With no row focused, Escape stays put and s pins the page instead of sorting.
    await openList();
    await press("Escape");
    const stayed = await read();
    assert(stayed.hash === `#node/${list.id}` && stayed.title === "K109 List" && !stayed.row, `Escape with nothing focused stays on the page: ${JSON.stringify(stayed)}`);
    await press("s");
    const pinned = await read();
    await press("s");
    const unpinned = await read();
    assert(pinned.pinned && !pinned.sortOpen && !unpinned.pinned, `s pins the collection page: ${JSON.stringify({ pinned, unpinned })}`);

    // ] and [ step through the sibling pages; u goes up to the parent.
    await press("]");
    const next = (await read()).title;
    await press("[");
    const back = (await read()).title;
    assert(next === "K109 Next" && back === "K109 List", `] and [ step between siblings: ${JSON.stringify({ next, back })}`);
    await openList();
    await press("u");
    const up = await read();
    assert(up.title === "K109 Parent" && up.hash === `#node/${parent.id}`, `u opens the parent page: ${JSON.stringify(up)}`);

    // N adds a row: its New line takes the title.
    await openList();
    await press("n");
    const adding = await read();
    assert(adding.quickAdd, `N opens the collection's New line: ${JSON.stringify(adding)}`);
    await cdp.eval(`(() => {
      const input = document.activeElement;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(input, 'K109 Fresh');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await Bun.sleep(150);
    await press("Enter");
    await Bun.sleep(400);
    const fresh = (await listNodes()).find((n: any) => n.title === "K109 Fresh");
    assert(fresh && fresh.parent_id === list.id && fresh.props?._collection === "k109_rows", `N made a row of the collection: ${JSON.stringify(fresh)}`);

    // j steps into the rows, and then the row keys apply: j moves on, s sorts.
    await openList();
    await press("j");
    const first = await read();
    await press("j");
    const second = await read();
    await press("s");
    const sorting = await read();
    assert(first.row && second.row && first.row !== second.row, `j focuses the first row, then the next: ${JSON.stringify({ first, second })}`);
    assert(sorting.sortOpen && !sorting.pinned, `with a row focused, s sorts: ${JSON.stringify(sorting)}`);
    // Escape closes the sort, then lets go of the row, then stays on the page; u is the page's again.
    await press("Escape");
    await press("Escape");
    const released = await read();
    await press("Escape");
    const still = await read();
    assert(!released.sortOpen && !released.row && still.hash === `#node/${list.id}`, `Escape backs out of the rows and stays on the page: ${JSON.stringify({ released, still })}`);
    await press("u");
    assert((await read()).title === "K109 Parent", "u goes to the parent again once no row is focused");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  // A collection on a page sorted by title descending that hides closed rows:
  // rows 1-4 with row 2 closed show as 4, 3, 1.
  const sortedRowsHub = async (tag: string) => {
    const hub = (await post(`${wsPath}/nodes`, { title: `${tag} Hub`, view_mode: "text" })) as { id: number };
    const blk = await tableBlock(hub.id, `${tag} Rows`, hub.id, 4);
    const view = {
      id: `${tag}_v`,
      name: "Sorted",
      type: "table",
      filters: [{ id: "f1", field: "status", op: "is_not", value: "closed" }],
      sortField: "title",
      sortDir: "desc",
    };
    await patchBlockConfig(hub.id, blk, { views_json: JSON.stringify([view]), active_view: view.id });
    const closed = (await listNodes()).find((n) => n.title === `${tag} Rows 2`);
    await api("PATCH", `${wsPath}/nodes/${closed.id}`, { props: { status: "closed" } });
    await openPage(hub.id);
    await cdp.eval(`(async () => {
      for (let i = 0; i < 40 && document.querySelectorAll('.base-wrap tbody tr .editable-title-text').length < 3; i++) await new Promise(r => setTimeout(r, 100));
      document.activeElement?.blur?.();
    })()`);
    return hub;
  };
  // The peeked page's title and its sibling counter, once the peek shows.
  const readPeek = () =>
    cdp.eval(`(async () => {
      for (let i = 0; i < 40 && !document.querySelector('.peek-panel .page-title-input'); i++) await new Promise(r => setTimeout(r, 100));
      await new Promise(r => setTimeout(r, 150));
      return {
        title: document.querySelector('.peek-panel .page-title-input')?.value ?? '',
        counter: (document.querySelector('.peek-panel .item-sibling-nav .muted')?.textContent ?? '').replace(/\\s+/g, ''),
      };
    })()`) as Promise<{ title: string; counter: string }>;
  const pressPeekKey = async (k: "[" | "]") => {
    const [code, vk] = k === "[" ? ["BracketLeft", 219] : ["BracketRight", 221];
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text: k });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
    await Bun.sleep(250);
  };

  await test("110. [Peek] The peek's counter follows the collection's sort and filter, not the stored row order", async () => {
    await sortedRowsHub("K110");
    const shown = (await cdp.eval(`[...document.querySelectorAll('.base-wrap tbody tr .editable-title-text')].map((el) => el.textContent.trim())`)) as string[];
    assert(JSON.stringify(shown) === JSON.stringify(["K110 Rows 4", "K110 Rows 3", "K110 Rows 1"]), `the view sorts and filters its rows: ${JSON.stringify(shown)}`);
    await pressLevels(["j", "j", "j", "Enter", "C-Enter"]);
    const first = await readPeek();
    assert(first.title === "K110 Rows 4" && first.counter === "1/3", `the top row of the sorted view peeks as 1 of the 3 shown: ${JSON.stringify(first)}`);
    await pressLevels(["Escape"]);
    await pressLevels(["j", "j", "C-Enter"]);
    const last = await readPeek();
    assert(last.title === "K110 Rows 1" && last.counter === "3/3", `the bottom row peeks as 3 of 3: ${JSON.stringify(last)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("111. [Peek] [ and ] in a peek step in the order the collection showed; a peek of a plain page steps through its siblings", async () => {
    await sortedRowsHub("K111");
    await pressLevels(["j", "j", "j", "Enter", "C-Enter"]);
    const trail = [await readPeek()];
    for (const k of ["]", "]", "]", "["] as const) {
      await pressPeekKey(k);
      trail.push(await readPeek());
    }
    assert(
      JSON.stringify(trail.map((p) => `${p.title} ${p.counter}`)) ===
        JSON.stringify(["K111 Rows 4 1/3", "K111 Rows 3 2/3", "K111 Rows 1 3/3", "K111 Rows 4 1/3", "K111 Rows 1 3/3"]),
      `] and [ follow the view's order, skip the hidden row and wrap: ${JSON.stringify(trail)}`,
    );

    // A page that is not a collection row peeks over its parent and steps through its sibling pages.
    const parent = (await post(`${wsPath}/nodes`, { title: "K111 Parent", body_md: "" })) as { id: number };
    const a = (await post(`${wsPath}/nodes`, { title: "K111 A", parent_id: parent.id, body_md: "A" })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "K111 B", parent_id: parent.id, body_md: "B" });
    await openPage(a.id);
    await cdp.eval(`(async () => {
      for (let i = 0; i < 40 && !document.querySelector('.node-page-shell .cm-editor'); i++) await new Promise(r => setTimeout(r, 100));
      await new Promise(r => setTimeout(r, 200));
      document.activeElement?.blur?.();
    })()`);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "1", code: "Digit1", windowsVirtualKeyCode: 49, text: "1" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "1", code: "Digit1", windowsVirtualKeyCode: 49 });
    const plain = await readPeek();
    await pressPeekKey("]");
    const stepped = await readPeek();
    assert(plain.title === "K111 A" && plain.counter === "1/2", `a plain page's peek counts its sibling pages: ${JSON.stringify(plain)}`);
    assert(stepped.title === "K111 B" && stepped.counter === "2/2", `] steps to the next sibling page: ${JSON.stringify(stepped)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });


  await test("113. [Body] Shift+C on a text page puts a collection in the text at the cursor", async () => {
    const doc = (await post(`${wsPath}/nodes`, { title: "B113 Doc", body_md: "B113 one\nB113 two", view_mode: "text" })) as { id: number };
    // Focus events fire as in a focused window, so the page knows where the cursor was.
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await openPage(doc.id);
    assert((await waitForEditor(".node-page-shell .page-editor-wrap .cm-content")) === true, "the text page editor should mount");
    // The cursor at the end of the first line; the editor then loses focus as a modal would take it.
    await cdp.eval(`(() => {
      const c = document.querySelector('.page-editor-wrap .cm-content');
      const v = c?.cmView?.view ?? c?.cmTile?.view ?? c?.cmTile?.root?.view;
      v.focus();
      v.dispatch({ selection: { anchor: v.state.doc.line(1).to } });
      document.activeElement?.blur?.();
    })()`);
    await pressShift("C");
    assert((await submitAddBlock("B113 Inline")) === "ok", "Shift+C on a text page should open Add block");
    await Bun.sleep(900);
    const [inline] = await pageBlockIds(doc.id);
    const docBody = await nodeBody(doc.id);
    const marker = `:::trackr-embed ${inline}:::`;
    assert(
      inline > 0 && docBody.indexOf("B113 one") < docBody.indexOf(marker) && docBody.indexOf(marker) < docBody.indexOf("B113 two"),
      `the collection goes in the text at the cursor: ${JSON.stringify(docBody)}`,
    );
    const drawn = await cdp.eval(`(async () => {
      for (let i = 0; i < 30 && !document.querySelector('.page-editor-wrap .cm-embed-slot .base-wrap'); i++) await new Promise(r => setTimeout(r, 100));
      return document.querySelectorAll('.page-editor-wrap .cm-embed-slot .base-wrap').length;
    })()`);
    assert(drawn === 1, `the text page draws the collection inline: ${drawn}`);

    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("114. [Body] A block added with no place goes after the text (core add_block); a placed one stays where the text names it", async () => {
    const page = (await post(`${wsPath}/nodes`, { title: "B114 Page", body_md: "", view_mode: "text" })) as { id: number };
    const marked = await collectionBlock(page.id, "B114 Marked");
    await api("PATCH", `${wsPath}/nodes/${page.id}`, { body_md: `B114 top\n\n:::trackr-embed ${marked}:::\n\nB114 bottom` });
    const loose = await collectionBlock(page.id, "B114 Loose");
    const stored = await nodeBody(page.id);
    assert(stored.trimEnd().endsWith(`B114 bottom\n\n:::trackr-embed ${loose}:::`), `the new block's row is stored after the text: ${stored}`);
    const textState = `(async () => {
      for (let i = 0; i < 40 && document.querySelectorAll('.page-editor-wrap .cm-embed-slot .base-wrap').length < 2; i++) await new Promise(r => setTimeout(r, 100));
      const content = document.querySelector('.page-editor-wrap .cm-content');
      const slots = [...document.querySelectorAll('.page-editor-wrap .cm-embed-slot')];
      const lines = [...(content?.children ?? [])].map((el) => el.classList.contains('cm-embed-slot') || el.querySelector('.cm-embed-slot') ? 'block' : (el.textContent || '').trim()).filter(Boolean);
      return { text: !!document.querySelector('.node-page-inner'), blocks: slots.length, lines };
    })()`;
    await openPage(page.id);
    const first = (await cdp.eval(textState)) as { text: boolean; blocks: number; lines: string[] };
    assert(
      first.text && first.blocks === 2 && JSON.stringify(first.lines) === JSON.stringify(["B114 top", "block", "B114 bottom", "block"]),
      `the text page draws the placed block where it is and the new one after the text: ${JSON.stringify(first)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("115. [Automations] The Create a page step picks a view; an unset view reads as Text and saves as view", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "A115 Host" })) as { id: number };
    const auto = (await post(`${wsPath}/containers/${host.id}/blocks`, automationBlock({
      name: "A115 Make",
      trigger: { kind: "manual" },
      steps: [{ kind: "create_item", containerId: host.id, title: "A115 Made" }],
    }))) as { id: number };
    await openPage(host.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const waitFor = async (sel) => { for (let i = 0; i < 50 && !document.querySelector(sel); i++) await sleep(100); return document.querySelector(sel); };
      const button = (root, text) => Array.from(root.querySelectorAll('button')).find(b => (b.textContent || '').trim() === text);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      const cmdInput = await waitFor('.cmd-input');
      cmdInput.value = 'Open Automations';
      cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const page = await waitFor('.auto-page');
      if (!page) return { step: 'page' };
      for (let i = 0; i < 50 && !Array.from(page.querySelectorAll('.auto-row')).some(r => r.textContent.includes('A115 Make')); i++) await sleep(100);
      const row = Array.from(page.querySelectorAll('.auto-row')).find(r => r.textContent.includes('A115 Make'));
      if (!row) return { step: 'row' };
      button(row, 'Edit').click();
      const ed = await waitFor('.auto-editor');
      if (!ed) return { step: 'editor' };
      const field = Array.from(ed.querySelectorAll('.auto-step .field')).find(f => f.querySelector('label span')?.textContent === 'View');
      const kindField = Array.from(ed.querySelectorAll('.auto-step .field')).some(f => f.querySelector('label span')?.textContent === 'Kind');
      const select = field?.querySelector('select');
      if (!select) return { step: 'select', kindField };
      const before = select.value;
      const options = Array.from(select.options).map(o => o.textContent);
      select.value = 'canvas';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(150);
      ed.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      for (let i = 0; i < 30 && document.querySelector('.auto-editor'); i++) await sleep(100);
      return { step: 'done', before, options, kindField };
    })()`);
    assert(res.step === "done" && !res.kindField, `the step should show a View picker and no Kind picker: ${JSON.stringify(res)}`);
    assert(res.before === "text", `an unset view reads as the text view: ${JSON.stringify(res)}`);
    assert(JSON.stringify(res.options) === JSON.stringify(["Text", "Canvas", "Collection"]), `the picker lists the three views: ${JSON.stringify(res)}`);
    await until("the step saves its view", async () => {
      const blocks = (await api("GET", `${wsPath}/containers/${host.id}/blocks`)) as any;
      const blk = ((Array.isArray(blocks) ? blocks : blocks.blocks) as any[]).find((b) => b.id === auto.id);
      return JSON.parse(parseFlatDcf(String(blk?.config_dcf ?? "")).automation_json ?? "{}").steps?.[0] ?? {};
    }, (st) => st.view === "canvas");
    await post(`${wsPath}/automations/${auto.id}/run`, {});
    const made = await until("the run makes a canvas page", async () => (await listNodes()).find((n) => n.title === "A115 Made"), (n) => Boolean(n));
    assert(made.view_mode === "canvas" && made.parent_id === host.id, `the new page takes the step's view: ${JSON.stringify(made)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("116. [Collections] A collection's default row view is a view: Text reads as Text and Collection saves as collection", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "C116 Host" })) as { id: number };
    const blk = await collectionBlock(host.id, "C116 Rows");
    await patchBlockConfig(host.id, blk, { item_surface: "text" });
    await openPage(host.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 50 && !document.querySelector('[data-block-id="${blk}"] .block-dots-btn'); i++) await sleep(100);
      document.querySelector('[data-block-id="${blk}"] .block-dots-btn')?.click();
      await sleep(200);
      const group = Array.from(document.querySelectorAll('.block-context-menu .doc-mode-pills'))[2];
      if (!group) return { step: 'menu' };
      const labels = Array.from(group.querySelectorAll('button')).map(b => b.textContent.trim());
      const active = group.querySelector('button.active')?.textContent.trim();
      Array.from(group.querySelectorAll('button')).find(b => b.textContent.includes('Collection'))?.click();
      await sleep(300);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return { step: 'done', labels, active };
    })()`);
    assert(
      res.step === "done" && JSON.stringify(res.labels) === JSON.stringify(["¶ Text", "❖ Canvas", "⊞ Collection"]),
      `the default view offers every view: ${JSON.stringify(res)}`,
    );
    assert(res.active === "¶ Text", `a text value reads as Text: ${JSON.stringify(res)}`);
    await until("the block saves the view name", async () => {
      const blocks = (await api("GET", `${wsPath}/containers/${host.id}/blocks`)) as any;
      const b = ((Array.isArray(blocks) ? blocks : blocks.blocks) as any[]).find((x) => x.id === blk);
      return parseFlatDcf(String(b?.config_dcf ?? "")).item_surface;
    }, (v) => v === "collection");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });


  await test("117. [Canvas] A canvas page has its text above the diagram; i types, ↓ and Escape move between text and diagram, a click gives the diagram its keys", async () => {
    const page = (await post(`${wsPath}/nodes`, { title: "C117 Map", view_mode: "canvas", body_md: canvasJson(1) })) as { id: number };
    await openPage(page.id);
    await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('button[title="Toggle Markdown notes above canvas"]'); i++) await sleep(100);
      document.querySelector('button[title="Toggle Markdown notes above canvas"]')?.click();
    })()`);
    assert((await waitForEditor(".cd-page-notes-drawer .page-body-prose .cm-editor")) === true, "the canvas page should show its text editor");
    const shown = (await cdp.eval(`(async () => {
      for (let i = 0; i < 40 && !document.querySelector('.cd-viewport'); i++) await new Promise(r => setTimeout(r, 100));
      const body = document.querySelector('.cd-page-notes-drawer .page-body-prose');
      const diagram = document.querySelector('.cd-viewport');
      return {
        placeholder: body?.querySelector('.cm-placeholder')?.textContent || '',
        text: body?.querySelector('.cm-content')?.textContent || '',
        hasDrawerAndDiagram: Boolean(diagram && body),
        stats: document.querySelector('.cd-page-stats')?.textContent?.trim() || '',
      };
    })()`)) as { placeholder: string; text: string; hasDrawerAndDiagram: boolean; stats: string };
    assert(shown.placeholder.startsWith("Start writing") && !shown.text.includes("nodes"), `the text shows its placeholder, not the diagram's data: ${JSON.stringify(shown)}`);
    assert(shown.hasDrawerAndDiagram && shown.stats.startsWith("1 card"), `the notes drawer opens beside the diagram: ${JSON.stringify(shown)}`);
    await cdp.eval(`document.activeElement?.blur?.()`);
    await Bun.sleep(100);

    // i types into the text; the stored body keeps the diagram after it.
    await tapKey("i");
    assert((await where()) === "text", "i puts the cursor in the canvas page's text");
    await cdp.send("Input.insertText", { text: "C117 notes" });
    await Bun.sleep(900);
    // ↓ on the last line leaves the text for the diagram, which then has the keys.
    await tapKey("Escape");
    await tapKey("ArrowDown");
    assert((await where()) === "diagram", `↓ at the end of the text moves into the diagram, got ${await where()}`);
    const saved = await until("the text saves with the diagram", () => nodeBody(page.id), (b) => b.includes("C117 notes") && b.includes("```trackr-canvas"));
    assert(saved.indexOf("C117 notes") < saved.indexOf('"c0"'), `the text comes first and the card stays: ${JSON.stringify(saved)}`);
    // Escape with nothing selected hands the keys back to the page; k reaches the text again.
    await tapKey("Escape");
    const out = await cdp.eval(`({ at: document.activeElement?.closest?.('.cd-viewport') ? 'diagram' : 'page', lit: Boolean(document.querySelector('.cd-page-body.slot-focused')) })`) as { at: string; lit: boolean };
    assert(out.at === "page" && out.lit, `Escape leaves the diagram highlighted: ${JSON.stringify(out)}`);
    await tapKey("k");
    assert((await where()) === "text", "k from the diagram goes back to the text");
    await cdp.eval(`document.activeElement?.blur?.()`);
    await Bun.sleep(300);

    // A click on the diagram gives it the keys: n adds a card, and the text is kept.
    const box = (await cdp.eval(`(() => { const r = document.querySelector('.cd-viewport').getBoundingClientRect(); return { x: r.left + 20, y: r.bottom - 20 }; })()`)) as { x: number; y: number };
    for (const type of ["mousePressed", "mouseReleased"]) {
      await cdp.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
    }
    await Bun.sleep(300);
    assert((await where()) === "diagram", "a click on the diagram focuses it");
    await tapKey("n");
    await cdp.eval(`(async () => {
      for (let i = 0; i < 30 && !document.querySelector('.cd-page-stats')?.textContent?.startsWith('2 cards'); i++) await new Promise(r => setTimeout(r, 100));
    })()`);
    await tapKey("Escape");
    const both = await until("the new card saves next to the text", () => nodeBody(page.id), (b) => b.includes("C117 notes") && (b.match(/"type": "text"/g) ?? []).length === 2);
    assert(both.trimEnd().endsWith("```"), `the diagram stays fenced after the text: ${JSON.stringify(both.slice(-40))}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("118. [Body] A collection page toggles its text as one light placeholder line; j still enters the rows and i types the text", async () => {
    const parent = (await post(`${wsPath}/nodes`, { title: "L118 Parent", body_md: "" })) as { id: number };
    const list = (await post(`${wsPath}/nodes`, { title: "L118 List", parent_id: parent.id, view_mode: "collection", own_blocks: true })) as { id: number };
    await tableBlock(list.id, "L118 Rows", list.id, 2);
    await openPage(list.id);
    await cdp.eval(`(async () => {
      for (let i = 0; i < 40 && !document.querySelector('.base-wrap tbody tr'); i++) await new Promise(r => setTimeout(r, 100));
    })()`);

    // j with nothing focused steps straight into the rows; Escape lets go again.
    await tapKey("j");
    const row = await cdp.eval(`document.querySelector('.base-wrap tr.row-focused .editable-title-text')?.textContent.trim() ?? ''`);
    assert(row === "L118 Rows 1", `j focuses the first row: ${row}`);
    await tapKey("Escape");
    await tapKey("Escape");

    // Opening Notes reveals the light placeholder line above the rows.
    await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('button[title="Toggle description notes above this collection"]'); i++) await sleep(100);
      document.querySelector('button[title="Toggle description notes above this collection"]')?.click();
    })()`);
    assert((await waitForEditor(".fullpage-db .page-body-prose .cm-editor")) === true, "the collection page should show its text editor once Notes is opened");
    const shown = (await cdp.eval(`(async () => {
      const body = document.querySelector('.fullpage-db .page-body-prose');
      const rows = document.querySelector('.fullpage-db .base-wrap');
      return {
        placeholder: body?.querySelector('.cm-placeholder')?.textContent || '',
        height: Math.round(body?.getBoundingClientRect().height ?? 0),
        lines: body?.querySelectorAll('.cm-line').length ?? 0,
        aboveRows: Boolean(rows && body && (body.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING)),
      };
    })()`)) as { placeholder: string; height: number; lines: number; aboveRows: boolean };
    assert(shown.placeholder.startsWith("Start writing") && shown.lines === 1 && shown.aboveRows, `the text is there with its placeholder above the rows: ${JSON.stringify(shown)}`);
    assert(shown.height > 0 && shown.height < 64, `an empty text is one light line, not a tall box: ${JSON.stringify(shown)}`);

    // i types into the text, and it saves.
    await tapKey("i");
    assert((await where()) === "text", "i puts the cursor in the collection page's text");
    await cdp.send("Input.insertText", { text: "L118 intro" });
    await Bun.sleep(900);
    await cdp.eval(`document.activeElement?.blur?.()`);
    await until("the collection page's text saves", () => nodeBody(list.id), (b) => b.includes("L118 intro"));
    // ↓ from the end of the text goes into the rows.
    await tapKey("a");
    await tapKey("Escape");
    await tapKey("ArrowDown");
    const into = await cdp.eval(`document.querySelector('.base-wrap tr.row-focused .editable-title-text')?.textContent.trim() ?? ''`);
    assert(into === "L118 Rows 1", `↓ at the end of the text steps into the first row: ${into}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("119. [Collections] The default row view offers all three views, and a new row opens in a canvas or collection default", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "C119 Host" })) as { id: number };
    const blk = await collectionBlock(host.id, "C119 Rows");
    await openPage(host.id);
    const res = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 50 && !document.querySelector('[data-block-id="${blk}"] .block-dots-btn'); i++) await sleep(100);
      document.querySelector('[data-block-id="${blk}"] .block-dots-btn')?.click();
      await sleep(200);
      const group = Array.from(document.querySelectorAll('.block-context-menu .doc-mode-pills'))[2];
      if (!group) return { step: 'menu' };
      const labels = Array.from(group.querySelectorAll('button')).map(b => b.textContent.trim());
      Array.from(group.querySelectorAll('button')).find(b => b.textContent.includes('Canvas'))?.click();
      await sleep(300);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return { step: 'done', labels };
    })()`);
    assert(
      res.step === "done" && JSON.stringify(res.labels) === JSON.stringify(["¶ Text", "❖ Canvas", "⊞ Collection"]),
      `the default view offers the three views: ${JSON.stringify(res)}`,
    );
    await until("the block saves the canvas view", async () => {
      const blocks = (await api("GET", `${wsPath}/containers/${host.id}/blocks`)) as any;
      const b = ((Array.isArray(blocks) ? blocks : blocks.blocks) as any[]).find((x) => x.id === blk);
      return parseFlatDcf(String(b?.config_dcf ?? "")).item_surface;
    }, (v) => v === "canvas");

    // Adds a row through the collection's New line.
    const addRow = async (title: string) => {
      await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        for (let i = 0; i < 40 && !document.querySelector('.base-wrap'); i++) await sleep(100);
        document.querySelector('.base-wrap').dispatchEvent(new CustomEvent('trackr:collection-add', { detail: { mode: 'quick' } }));
        for (let i = 0; i < 30 && !document.activeElement?.closest?.('.inline-quick-add'); i++) await sleep(100);
        const input = document.activeElement;
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        set.call(input, ${JSON.stringify(title)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await Bun.sleep(150);
      await tapKey("Enter", 400);
      return until(`${title} is made`, async () => (await listNodes()).find((n: any) => n.title === title), (n) => Boolean(n));
    };
    const drawn = await addRow("C119 Sketch");
    assert(drawn.view_mode === "canvas" && drawn.body_md.includes('"nodes"'), `a canvas default makes a canvas row with an empty diagram: ${JSON.stringify(drawn)}`);
    await patchBlockConfig(host.id, blk, { item_surface: "collection" });
    await openPage(host.id);
    const nested = await addRow("C119 Shelf");
    const own = await pageBlockIds(nested.id);
    assert(nested.view_mode === "collection" && own.length === 1, `a collection default makes a collection row with its own table: ${JSON.stringify({ nested, own })}`);

    // A collection page's own table without a tag lists the collection rows it makes.
    const page = (await post(`${wsPath}/nodes`, { title: "C119 Page", view_mode: "collection", own_blocks: true })) as { id: number };
    await post(`${wsPath}/containers/${page.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({ title: "C119 Page", scope: "local", view: "table", item_surface: "collection" }),
    });
    await openPage(page.id);
    const inner = await addRow("C119 Inner");
    const listed = await cdp.eval(`(async () => {
      for (let i = 0; i < 30 && !Array.from(document.querySelectorAll('.editable-title-text')).some(e => e.textContent.includes('C119 Inner')); i++) await new Promise(r => setTimeout(r, 100));
      return Array.from(document.querySelectorAll('.editable-title-text')).map(e => e.textContent.trim());
    })()`) as string[];
    assert(inner.view_mode === "collection" && listed.includes("C119 Inner"), `the new collection row stays in its table: ${JSON.stringify({ inner, listed })}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("120. [Links] Backlinks and unlinked mentions show after a canvas or collection; a text page keeps them under its text", async () => {
    const chart = (await post(`${wsPath}/nodes`, { title: "L120 Chart", view_mode: "canvas", body_md: canvasJson(1) })) as { id: number };
    const shelf = (await post(`${wsPath}/nodes`, { title: "L120 Shelf", view_mode: "collection", own_blocks: true })) as { id: number };
    await tableBlock(shelf.id, "L120 Books", shelf.id, 1);
    const note = (await post(`${wsPath}/nodes`, { title: "L120 Note", body_md: "Note text" })) as { id: number };
    await post(`${wsPath}/nodes`, {
      title: "L120 Source",
      body_md: "See [[L120 Chart]], [[L120 Shelf]] and [[L120 Note]].\n\nL120 Chart, L120 Shelf and L120 Note again.",
    });
    const read = (main: string) => cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 50 && !document.querySelector('.backlinks-panel'); i++) await sleep(100);
      await sleep(300);
      const back = document.querySelector('.backlinks-panel:not(.unlinked-panel)');
      const unlinked = document.querySelector('.unlinked-panel');
      unlinked?.querySelector('.backlinks-toggle')?.click();
      await sleep(300);
      const main = document.querySelector(${JSON.stringify(main)});
      return {
        backlinks: back?.querySelector('.backlinks-toggle')?.textContent?.trim() ?? '',
        mentions: Array.from(document.querySelectorAll('.unlinked-panel .unlinked-title-btn')).map(b => b.textContent.trim()),
        footer: Boolean(back?.closest('.page-links-footer')),
        afterMain: Boolean(main && back && (main.compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING)),
        inText: Boolean(back?.closest('.page-body')),
        visible: (() => { const r = back?.getBoundingClientRect(); return Boolean(r && r.height > 0 && r.top < window.innerHeight + 2000); })(),
      };
    })()`) as Promise<{ backlinks: string; mentions: string[]; footer: boolean; afterMain: boolean; inText: boolean; visible: boolean }>;

    const enableFooterLinks = async () => {
      await cdp.eval(`(() => {
        localStorage.setItem('trackr.showPageFooterLinks.v1', '1');
        window.dispatchEvent(new CustomEvent('trackr:page-footer-links-change', { detail: true }));
      })()`);
    };
    for (const [id, main, label] of [
      [chart.id, ".cd-viewport", "canvas"],
      [shelf.id, ".fullpage-db .base-wrap", "collection"],
    ] as const) {
      await openPage(id);
      await enableFooterLinks();
      if (label === "canvas") {
        await cdp.eval(`(async () => {
          const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          for (let i = 0; i < 40 && !document.querySelector('button[title="Toggle backlinks & mentions"]'); i++) await sleep(100);
          document.querySelector('button[title="Toggle backlinks & mentions"]')?.click();
        })()`);
      }
      const got = await read(main);
      assert(
        got.backlinks.includes("Backlinks (1)") && got.mentions.includes("L120 Source") && got.footer && got.afterMain && !got.inText && got.visible,
        `the ${label} page shows its links after its main content: ${JSON.stringify(got)}`,
      );
    }
    await openPage(note.id);
    await enableFooterLinks();
    const text = await read(".page-editor-wrap .cm-content");
    assert(
      text.backlinks.includes("Backlinks (1)") && text.mentions.includes("L120 Source") && !text.footer && text.inText,
      `a text page keeps its links under its text: ${JSON.stringify(text)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });


  await test("121. [Rows] Dragging a block beside another on a text page makes a two-column row that stays after a reload", async () => {
    const { id, ids: [a, b] } = await rowPage("R121", ([a, b]) => `R121 intro\n\n:::trackr-embed ${a}:::\n\n:::trackr-embed ${b}:::\n\nR121 outro`);
    const dropped = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const grip = document.querySelector('.cm-embed-slot [data-block-id="${b}"] > .doc-gutter-grip');
      const target = document.querySelector('.cm-embed-slot [data-block-id="${a}"]');
      if (!grip || !target) return 'missing';
      const dt = new DataTransfer();
      grip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await sleep(50);
      const r = target.getBoundingClientRect();
      const at = { clientX: r.left + r.width * 0.95, clientY: r.top + r.height / 2 };
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
      await sleep(50);
      const hint = target.className;
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
      grip.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
      return hint;
    })()`);
    assert(String(dropped).includes("drop-right"), `the right edge of a block is a drop zone: ${dropped}`);
    const row = `:::trackr-row 6:${a} 6:${b}:::`;
    const body = await until("the body has the row", () => nodeBody(id), (x) => x.includes(row));
    assert(body.indexOf("R121 intro") < body.indexOf(row) && body.indexOf(row) < body.indexOf("R121 outro"), `the row stays between the paragraphs: ${JSON.stringify(body)}`);
    await openPage(id);
    const drawn = await until("the row draws after a reload", rowState, (rows) => rows.length === 1);
    assert(
      JSON.stringify(drawn) === JSON.stringify([[{ flex: "6", ids: [a] }, { flex: "6", ids: [b] }]]),
      `after a reload the two blocks sit side by side: ${JSON.stringify(drawn)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("122. [Rows] Text typed between two rows saves between their markers", async () => {
    const { id, ids: [a, b] } = await rowPage("R122", ([a, b]) => `:::trackr-embed ${a}:::\n\n\n\n:::trackr-embed ${b}:::\n`);
    await until("both rows draw", rowState, (rows) => rows.length === 2);
    assert((await focusLine(3)) === true, "the editor mounts");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "i", code: "KeyI", windowsVirtualKeyCode: 73, text: "i" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "i", code: "KeyI", windowsVirtualKeyCode: 73 });
    await Bun.sleep(150);
    await cdp.send("Input.insertText", { text: "R122 between the rows" });
    await Bun.sleep(150);
    await cdp.eval(`document.activeElement?.blur?.()`);
    const body = await until("the text saves", () => nodeBody(id), (x) => x.includes("R122 between the rows"));
    const first = body.indexOf(`:::trackr-embed ${a}:::`);
    const typed = body.indexOf("R122 between the rows");
    const second = body.indexOf(`:::trackr-embed ${b}:::`);
    assert(first >= 0 && first < typed && typed < second, `the text sits between the rows: ${JSON.stringify(body)}`);
    assert(!/^R122 between the rows:::/m.test(body) && !body.includes(":::R122"), `the markers stay whole: ${JSON.stringify(body)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("123. [Rows] Dragging the gutter between two columns resizes them and saves the widths", async () => {
    const { id, ids: [a, b] } = await rowPage("R123", ([a, b]) => `R123 intro\n\n:::trackr-row 6:${a} 6:${b}:::\n\nR123 outro`);
    const moved = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const divider = document.querySelector('.cm-embed-slot .doc-col-divider');
      const row = divider?.closest('.doc-row');
      if (!divider || !row) return 'missing';
      const d = divider.getBoundingClientRect();
      const unit = row.getBoundingClientRect().width / 12;
      const x = d.left + d.width / 2;
      const y = d.top + d.height / 2;
      divider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
      await sleep(30);
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x + unit * 2, clientY: y }));
      await sleep(60);
      const live = [...row.querySelectorAll(':scope > .doc-col')].map((c) => c.style.flex.split(' ')[0]).join('/');
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: x + unit * 2, clientY: y }));
      return live;
    })()`);
    assert(moved === "8/4", `the columns follow the drag: ${moved}`);
    const body = await until("the widths save", () => nodeBody(id), (x) => x.includes(`:::trackr-row 8:${a} 4:${b}:::`));
    assert(body.includes("R123 intro") && body.includes("R123 outro"), `the text around the row stays: ${JSON.stringify(body)}`);
    const drawn = await until("the row redraws", rowState, (rows) => rows[0]?.[0]?.flex === "8");
    assert(drawn[0][1].flex === "4", `the row draws the new widths: ${JSON.stringify(drawn)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("124. [Rows] j and k walk the text and down a column's stack; h and l move between a row's columns", async () => {
    const { ids: [a, b, c] } = await rowPage(
      "R124",
      ([a, b, c]) => `R124 top\n\n:::trackr-row 6:${a},${c} 6:${b}:::\n\nR124 bottom`,
      3,
    );
    assert((await focusLine(1)) === true, "the editor mounts");
    const key = async (k: string) => {
      const code = "Key" + k.toUpperCase();
      const vk = k.toUpperCase().charCodeAt(0);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text: k });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
      await Bun.sleep(160);
      const where = String(await cdp.eval(FOCUS_DESC));
      const cell = await cdp.eval(`document.querySelector('.cm-embed-slot [data-block-id].kbd-focused')?.getAttribute('data-block-id') ?? ''`);
      return where === "card" ? `card:${cell}` : where;
    };
    const trail: string[] = [];
    for (const k of ["j", "j", "j", "j", "k", "k", "l", "h", "l", "j"]) trail.push(await key(k));
    // Down through the blank line into the row and its first column's stack, out below
    // it; k from below comes back to the end of the first column; h and l cross columns.
    const want = [
      "page:2",
      `card:${a}`,
      `card:${c}`,
      "page:4",
      `card:${c}`,
      `card:${a}`,
      `card:${b}`,
      `card:${a}`,
      `card:${b}`,
      "page:4",
    ];
    assert(JSON.stringify(trail) === JSON.stringify(want), `j/k/h/l through the row: ${JSON.stringify(trail)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("125. [Rows] Shift+C adds a block at the text cursor, or on its own row under the selected row", async () => {
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    const { id, ids: [a, b] } = await rowPage("R125", ([a, b]) => `R125 one\nR125 two\n\n:::trackr-row 6:${a} 6:${b}:::\n\nR125 last`);
    assert((await focusLine(1)) === true, "the editor mounts");
    await cdp.eval(`document.activeElement?.blur?.()`);
    await pressShift("C");
    assert((await submitAddBlock("R125 At cursor")) === "ok", "Shift+C opens Add block");
    const atCursor = await until("the block lands at the cursor", () => pageBlockIds(id), (list) => list.length === 3);
    const made = atCursor.find((x) => x !== a && x !== b)!;
    const body = await until("the marker saves", () => nodeBody(id), (x) => x.includes(`:::trackr-embed ${made}:::`));
    const marker = `:::trackr-embed ${made}:::`;
    assert(
      body.indexOf("R125 one") < body.indexOf(marker) && body.indexOf(marker) < body.indexOf("R125 two"),
      `the block goes in the text at the cursor: ${JSON.stringify(body)}`,
    );

    // With the row selected, the new block goes on its own row just below it.
    const rowLine = (await nodeBody(id)).split("\n").findIndex((l) => l.startsWith(":::trackr-row")) + 1;
    await focusLine(rowLine - 2);
    let sel = false;
    for (let i = 0; i < 3 && !sel; i++) {
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "j", code: "KeyJ", windowsVirtualKeyCode: 74, text: "j" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "j", code: "KeyJ", windowsVirtualKeyCode: 74 });
      await Bun.sleep(160);
      sel = (await cdp.eval(FOCUS_DESC)) === "card";
    }
    assert(sel === true, "j selects the row");
    await pressShift("C");
    assert((await submitAddBlock("R125 Under row")) === "ok", "Shift+C on a selected row opens Add block");
    const all = await until("the second block is made", () => pageBlockIds(id), (list) => list.length === 4);
    const under = all.find((x) => ![a, b, made].includes(x))!;
    const after = await until("its marker saves", () => nodeBody(id), (x) => x.includes(`:::trackr-embed ${under}:::`));
    const row = `:::trackr-row 6:${a} 6:${b}:::`;
    assert(
      after.indexOf(row) < after.indexOf(`:::trackr-embed ${under}:::`) && after.indexOf(`:::trackr-embed ${under}:::`) < after.indexOf("R125 last"),
      `the block goes on its own row under the selected row: ${JSON.stringify(after)}`,
    );
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("126. [Body] After a canvas page and a text page, an empty collection page shows no stale text", async () => {
    const chart = (await post(`${wsPath}/nodes`, { title: "S126 Chart", view_mode: "canvas", body_md: canvasJson(1) })) as { id: number };
    const note = (await post(`${wsPath}/nodes`, { title: "S126 Note", body_md: "S126 note text" })) as { id: number };
    const shelf = (await post(`${wsPath}/nodes`, { title: "S126 Shelf", view_mode: "collection", own_blocks: true })) as { id: number };
    await tableBlock(shelf.id, "S126 Books", shelf.id, 1);
    // Moves within the open app, so the page's editor is reused as it is for a user.
    const shown = async (id: number, text: string) =>
      cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        location.hash = '#node/${id}';
        await sleep(600);
        const docOf = () => {
          const c = document.querySelector('.node-page-shell .cm-content');
          const v = c?.cmView?.view ?? c?.cmTile?.view ?? c?.cmTile?.root?.view;
          return v ? v.state.doc.toString() : null;
        };
        for (let i = 0; i < 40 && docOf() !== ${JSON.stringify(text)}; i++) await sleep(100);
        return docOf();
      })()`);
    await openPage(chart.id);
    await shown(chart.id, "");
    assert((await shown(note.id, "S126 note text")) === "S126 note text", "the text page shows its text");
    await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      location.hash = '#node/${shelf.id}';
      for (let i = 0; i < 40 && !document.querySelector('button[title="Toggle description notes above this collection"]'); i++) await sleep(100);
      document.querySelector('button[title="Toggle description notes above this collection"]')?.click();
    })()`);
    const after = await shown(shelf.id, "");
    assert(after === "", `the collection page's empty text replaces the last page's: ${JSON.stringify(after)}`);
    assert((await getNode(shelf.id)).body_md === "", "nothing stale is saved to the collection page");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("127. [Canvas] With text and backlinks open, the diagram keeps most of the pane; the page scrolls and the wheel stays in the diagram", async () => {
    const prose = Array.from({ length: 14 }, (_, i) => `H127 paragraph ${i + 1} about the chart.`).join("\n\n");
    const chart = (await post(`${wsPath}/nodes`, {
      title: "H127 Chart",
      view_mode: "canvas",
      body_md: `${prose}\n\n\`\`\`trackr-canvas\n${canvasJson(2)}\n\`\`\`\n`,
    })) as { id: number };
    await post(`${wsPath}/nodes`, { title: "H127 Source", body_md: "See [[H127 Chart]].\n\nH127 Chart again." });
    await openPage(chart.id);
    await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('button[title="Toggle Markdown notes above canvas"]'); i++) await sleep(100);
      document.querySelector('button[title="Toggle Markdown notes above canvas"]')?.click();
      document.querySelector('button[title="Toggle backlinks & mentions"]')?.click();
    })()`);
    assert((await waitForEditor(".cd-page-notes-drawer .page-body-prose .cm-editor")) === true, "the canvas page should show its text editor");
    const measure = () => cdp.eval(`(() => {
      const shell = document.querySelector('.cd-page-shell');
      const board = document.querySelector('.cd-page-body');
      const s = shell.getBoundingClientRect();
      const b = board.getBoundingClientRect();
      return {
        pane: Math.round(shell.clientHeight),
        board: Math.round(b.height),
        scrollTop: Math.round(shell.scrollTop),
        scrolls: shell.scrollHeight > shell.clientHeight + 4,
        boardInView: b.top >= s.top - 1 && b.bottom <= s.bottom + 1,
      };
    })()`) as Promise<{ pane: number; board: number; scrollTop: number; scrolls: boolean; boardInView: boolean }>;
    await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 50 && !(document.querySelector('.cd-viewport') && document.querySelector('.cd-page-foot .backlinks-panel')); i++) await sleep(100);
      document.querySelector('.cd-page-foot .unlinked-panel .backlinks-toggle')?.click();
      await sleep(400);
    })()`);
    const open = (await cdp.eval(`({
      backlinks: document.querySelector('.cd-page-foot .backlinks-panel:not(.unlinked-panel) .backlinks-toggle')?.textContent?.trim() ?? '',
      mentions: Array.from(document.querySelectorAll('.cd-page-foot .unlinked-panel .unlinked-title-btn')).map(b => b.textContent.trim()),
    })`)) as { backlinks: string; mentions: string[] };
    assert(open.backlinks.includes("Backlinks (1)") && open.mentions.includes("H127 Source"), `backlinks and mentions are open: ${JSON.stringify(open)}`);
    const first = await measure();
    assert(first.board >= first.pane * 0.55, `the diagram keeps most of the pane: ${JSON.stringify(first)}`);

    // j from the end of the text goes into the diagram and brings all of it into view.
    await tapKey("i");
    assert((await where()) === "text", "i puts the cursor in the canvas page's text");
    await cdp.eval(`(() => {
      const c = document.querySelector('.cd-page-notes-drawer .cm-content');
      const v = c?.cmView?.view ?? c?.cmTile?.view ?? c?.cmTile?.root?.view;
      if (v) v.dispatch({ selection: { anchor: v.state.doc.length } });
    })()`);
    await tapKey("Escape");
    await tapKey("j");
    assert((await where()) === "diagram", `j at the end of the text moves into the diagram, got ${await where()}`);
    const entered = await measure();
    assert(entered.boardInView, `the whole diagram scrolls into view: ${JSON.stringify(entered)}`);

    // The wheel over the diagram pans it and leaves the page where it is.
    const box = (await cdp.eval(`(() => { const r = document.querySelector('.cd-viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`)) as { x: number; y: number };
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: box.x, y: box.y, deltaX: 0, deltaY: 240 });
    await Bun.sleep(300);
    const wheeled = await measure();
    assert(wheeled.scrollTop === entered.scrollTop, `the wheel stays in the diagram: ${JSON.stringify({ entered, wheeled })}`);

    // Escape hands the keys back, and k returns to the text.
    await tapKey("Escape");
    await tapKey("k");
    assert((await where()) === "text", "k from the diagram goes back to the text");
    await cdp.eval(`document.activeElement?.blur?.()`);
    await Bun.sleep(300);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });


  await test("128. [Templates] A collection page saved as a template makes new collection pages with their own table", async () => {
    const shelf = (await post(`${wsPath}/nodes`, { title: "T128 Shelf", view_mode: "collection", own_blocks: true, body_md: "T128 intro" })) as { id: number };
    await tableBlock(shelf.id, "T128 Books", shelf.id, 2);
    await openPage(shelf.id);
    for (let i = 0; i < 40 && !(await cdp.eval(`Boolean(document.querySelector('.page-header[data-view="collection"]'))`)); i++) await Bun.sleep(100);
    assert((await runPaletteCommand("Page settings")) === "ran", "the palette opens the page's settings");
    const saved = (await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      let btn = null;
      for (let i = 0; i < 50 && !btn; i++) { await sleep(100); btn = document.querySelector('.page-settings-save-template'); }
      if (!btn) return { step: 'button' };
      btn.click();
      let row = null;
      for (let i = 0; i < 50 && !row; i++) {
        await sleep(100);
        row = Array.from(document.querySelectorAll('.page-settings-templates [data-template-id]')).find((r) => r.textContent.includes('T128 Shelf'));
      }
      return { step: row ? 'listed' : 'list', blockTemplates: document.body.textContent.includes('Block templates') };
    })()`)) as { step: string; blockTemplates: boolean };
    assert(saved.step === "listed" && !saved.blockTemplates, `settings saves the page and lists it under one Templates list: ${JSON.stringify(saved)}`);
    const tpls = await templatesTitled("T128 Shelf");
    assert(tpls.length === 1 && tpls[0].view_mode === "collection", `the template is a collection page: ${JSON.stringify(tpls)}`);
    const tplBlocks = await blocksOf(tpls[0].id);
    assert(tplBlocks.some((b) => b.kind === "collection"), `the template keeps the page's table: ${JSON.stringify(tplBlocks)}`);
    assert(!(await api("GET", `${wsPath}/blocks`) as any).blocks.some((b: any) => b.kind === "template"), "no block template is made");

    // The one New page form lists it with the other templates, and the new page is a collection page.
    assert((await runPaletteCommand("New page…")) === "ran", "the palette opens New page");
    const made = (await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      let modal = null;
      for (let i = 0; i < 30 && !modal; i++) { await sleep(100); modal = document.querySelector('.new-page-modal'); }
      if (!modal) return { step: 'modal' };
      const select = modal.querySelector('select.template-picker');
      if (!select) return { step: 'select' };
      const options = Array.from(select.options).map((o) => o.textContent.trim());
      select.value = 'node_${tpls[0].id}';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(150);
      const name = modal.querySelector('input.input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(name, 'T128 Copy');
      name.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      Array.from(modal.querySelectorAll('button')).find((b) => b.textContent.includes('Create page')).click();
      for (let i = 0; i < 40 && document.querySelector('.new-page-modal'); i++) await sleep(100);
      for (let i = 0; i < 40 && !document.querySelector('.page-header[data-view="collection"] .fullpage-db, .fullpage-db'); i++) await sleep(100);
      return {
        step: 'done',
        options,
        title: document.title.split(' —')[0],
        table: Boolean(document.querySelector('.fullpage-db')),
      };
    })()`)) as { step: string; options: string[]; title: string; table: boolean };
    assert(made.step === "done", `New page makes a page from the template: ${JSON.stringify(made)}`);
    assert(made.options.filter((o) => o.includes("T128 Shelf")).length === 1, `the template is listed once: ${JSON.stringify(made.options)}`);
    const copy = (await listNodes()).find((n) => n.title === "T128 Copy");
    assert(copy && copy.view_mode === "collection" && copy.body_md.includes("T128 intro"), `the new page is a collection page with the template's text: ${JSON.stringify(copy)}`);
    const copyBlocks = await blocksOf(copy.id);
    const table = copyBlocks.find((b) => b.kind === "collection");
    assert(table && !tplBlocks.some((b) => b.id === table.id), `it gets its own table: ${JSON.stringify(copyBlocks)}`);
    assert(made.title === "T128 Copy" && made.table, `the new collection page opens on its table: ${JSON.stringify(made)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("129. [Templates] The palette and the ⋯ menu save a page as the same kind of template", async () => {
    const plan = (await post(`${wsPath}/nodes`, { title: "T129 Plan", body_md: "T129 text" })) as { id: number };
    const go = (await post(`${wsPath}/containers/${plan.id}/blocks`, {
      kind: "button",
      config_dcf: encodeFlatDcf({ label: "T129 Go", action: "none" }),
    })) as { id: number };
    await api("PATCH", `${wsPath}/nodes/${plan.id}`, { body_md: `T129 text\n\n:::trackr-embed ${go.id}:::\n` });
    await openPage(plan.id);
    const menu = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('.page-header[data-view="text"] .page-menu-anchor button'); i++) await sleep(100);
      document.querySelector('.page-header .page-menu-anchor button').click();
      await sleep(150);
      const item = document.querySelector('.page-menu-popover .page-menu-template');
      if (!item) return 'no item';
      item.click();
      await sleep(300);
      return 'ran';
    })()`);
    assert(menu === "ran", `the ⋯ menu saves the page as a template: ${menu}`);
    for (let i = 0; i < 40 && (await templatesTitled("T129 Plan")).length < 1; i++) await Bun.sleep(100);
    assert((await runPaletteCommand("Save page as template")) === "ran", "the palette saves the page as a template");
    for (let i = 0; i < 40 && (await templatesTitled("T129 Plan")).length < 2; i++) await Bun.sleep(100);
    const tpls = await templatesTitled("T129 Plan");
    assert(tpls.length === 2, `both save a template page: ${JSON.stringify(tpls)}`);
    const shapes = await Promise.all(tpls.map(async (t) => {
      const blocks = await blocksOf(t.id);
      return { view: t.view_mode, text: t.body_md.includes("T129 text"), blocks: blocks.map((b) => b.kind), marked: blocks.every((b) => t.body_md.includes(`${b.id}`)) };
    }));
    assert(JSON.stringify(shapes[0]) === JSON.stringify(shapes[1]), `the two templates are the same kind: ${JSON.stringify(shapes)}`);
    assert(shapes[0].text && JSON.stringify(shapes[0].blocks) === JSON.stringify(["button"]), `each keeps the text and the block: ${JSON.stringify(shapes)}`);
    assert(!(await api("GET", `${wsPath}/blocks`) as any).blocks.some((b: any) => b.kind === "template"), "no block template is made");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  // Picks a template in the New page form opened by the palette's one template command.
  const newPageFromTemplate = (templateId: string, title: string) => cdp.eval(`(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    let modal = null;
    for (let i = 0; i < 30 && !modal; i++) { await sleep(100); modal = document.querySelector('.new-page-modal'); }
    if (!modal) return { step: 'modal' };
    const select = modal.querySelector('select.template-picker');
    if (!select) return { step: 'select' };
    const options = Array.from(select.options).map((o) => o.textContent.trim());
    select.value = ${JSON.stringify(templateId)};
    if (select.value !== ${JSON.stringify(templateId)}) return { step: 'option', options };
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(150);
    const name = modal.querySelector('input.input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(name, ${JSON.stringify(title)});
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(150);
    Array.from(modal.querySelectorAll('button')).find((b) => b.textContent.includes('Create page')).click();
    for (let i = 0; i < 40 && document.querySelector('.new-page-modal'); i++) await sleep(100);
    const peekTitle = () => document.querySelector('.peek-panel .page-title-input')?.value ?? '';
    for (let i = 0; i < 40 && document.title.split(' —')[0] !== ${JSON.stringify(title)} && peekTitle() !== ${JSON.stringify(title)}; i++) await sleep(100);
    return { step: 'done', options, title: document.title.split(' —')[0], peek: peekTitle() };
  })()`) as Promise<{ step: string; options?: string[]; title?: string; peek?: string }>;

  await test("130. [Templates] A template is picked from the unified template list and creates a page where invoked", async () => {
    const { characterSheetId } = await ensureWorldTemplates();
    await openPage(fixture.pageId);
    assert((await runPaletteCommand("New page from template…")) === "ran", "the palette opens the template picker");
    const made = await newPageFromTemplate(`node_${characterSheetId}`, "T130 Hero");
    assert(made.step === "done", `the template list offers the workspace template: ${JSON.stringify(made)}`);
    const listed = (made.options ?? []).filter((o) => o.includes("Character Sheet"));
    assert(listed.length === 1, `the template is listed once: ${JSON.stringify(made.options)}`);
    assert(!(made.options ?? []).some((o) => o.includes("Preset") || o.includes("Blueprint")), `one list of templates: ${JSON.stringify(made.options)}`);
    const page = (await listNodes()).find((n) => n.title === "T130 Hero");
    assert(page, "the page is made");
    assert(!page.props?._collection && page.parent_id === fixture.pageId, `it is created under the current page without silent collection redirection: ${JSON.stringify(page)}`);
    assert(page.props?.role === "Hero" && page.body_md.includes("Character bio"), `it takes the template's fields and text: ${JSON.stringify(page)}`);
    assert(!page.props?._page_template && !page.props?._template_collection, `the page is not a template: ${JSON.stringify(page.props)}`);
    assert(made.title === "T130 Hero" || made.peek === "T130 Hero", `the new page opens: ${JSON.stringify(made)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("131. [Sidebar] Pinned pages and the sidebar order are the vault's; old browser values move in once and the order survives reload", async () => {
    const [a, b, c] = await Promise.all(["T131 A", "T131 B", "T131 C"].map(async (title) => (await post(`${wsPath}/nodes`, { title, body_md: title })) as { id: number }));
    const settingsDcf = async () => {
      const meta = (await (await fetch(`${baseUrl}/api/v1/meta`)).json()) as { workspaces: { id: number; settings_dcf?: string }[] };
      return meta.workspaces.find((w) => w.id === fixture.wsId)?.settings_dcf ?? "";
    };
    const kept = (await settingsDcf()).split("\n").filter((l) => !/^\s*(pinned|sidebar_order)\b/.test(l)).join("\n");
    await api("PATCH", wsPath, { settings_dcf: kept });

    // A browser that kept pins and order for every vault: the vault without them takes them once.
    await resetBrowserState();
    await cdp.eval(`(() => {
      localStorage.setItem('trackr.pinned.v1', JSON.stringify([${c.id}, ${a.id}, 99999999]));
      localStorage.setItem('trackr.sidebarOrder.v1', JSON.stringify([${c.id}, ${b.id}, ${a.id}]));
    })()`);
    await cdp.navigate(`${baseUrl}/#node/${a.id}`);
    const read = () => cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 60 && !document.querySelector('.ws-tab'); i++) await sleep(100);
      await sleep(400);
      const sections = Array.from(document.querySelectorAll('.sidebar-section'));
      const fav = sections.find((s) => s.querySelector('.sidebar-heading')?.textContent?.includes('Bookmarks'));
      const favorites = fav ? Array.from(fav.querySelectorAll('.tree-label')).map((e) => e.textContent.trim()) : [];
      const tree = document.querySelector('.sidebar-tree');
      const pages = tree ? Array.from(tree.querySelectorAll('[data-sidebar-node-id]')).map((e) => e.textContent.trim()).filter((t) => t.includes('T131')) : [];
      return {
        favorites, pages,
        legacy: [localStorage.getItem('trackr.pinned.v1'), localStorage.getItem('trackr.sidebarOrder.v1')],
      };
    })()`) as Promise<{ favorites: string[]; pages: string[]; legacy: (string | null)[] }>;
    const moved = await read();
    assert(JSON.stringify(moved.favorites) === JSON.stringify(["T131 C", "T131 A"]), `the old pins move into the vault: ${JSON.stringify(moved)}`);
    assert(moved.pages.map((t) => t.replace(/[^A-Z0-9 ]/gi, "").trim()).join("|").startsWith("T131 C|T131 B|T131 A"), `the old order moves into the vault: ${JSON.stringify(moved)}`);
    assert(moved.legacy.every((v) => v === null), `the browser keys are read once and removed: ${JSON.stringify(moved.legacy)}`);
    let dcf = "";
    for (let i = 0; i < 30 && !(dcf = await settingsDcf()).includes(`${c.id},${a.id}`); i++) await Bun.sleep(100);
    assert(dcf.includes(`${c.id},${a.id}`) && !dcf.includes("99999999") && dcf.includes(`${c.id},${b.id},${a.id}`), `the vault's settings hold the pins and the order: ${JSON.stringify(dcf)}`);

    // Pin one more (a new pin goes first); a reload with a clean browser shows the vault's order.
    await openPage(b.id);
    await cdp.eval(`(async () => {
      for (let i = 0; i < 40 && !document.querySelector('.page-header .page-pin-btn'); i++) await new Promise(r => setTimeout(r, 100));
      document.querySelector('.page-header .page-pin-btn').click();
    })()`);
    for (let i = 0; i < 30 && !(await settingsDcf()).includes(`${b.id},${c.id},${a.id}`); i++) await Bun.sleep(100);
    await openPage(a.id);
    const reloaded = await read();
    assert(JSON.stringify(reloaded.favorites) === JSON.stringify(["T131 B", "T131 C", "T131 A"]), `the pinned order survives reload: ${JSON.stringify(reloaded)}`);
    assert(reloaded.pages.map((t) => t.replace(/[^A-Z0-9 ]/gi, "").trim()).join("|").startsWith("T131 C|T131 B|T131 A"), `the sidebar order survives reload: ${JSON.stringify(reloaded)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("132. [Templates] A page made from a template gets its own copies of the template's child pages and their tables", async () => {
    const kit = (await post(`${wsPath}/nodes`, { title: "T132 Kit", body_md: "T132 kit text", props: { _page_template: "true" } })) as { id: number };
    const region = (await post(`${wsPath}/nodes`, { title: "T132 Region", parent_id: kit.id, body_md: "T132 region text" })) as { id: number };
    const towns = await tableBlock(region.id, "T132 Towns", region.id, 1);
    await api("PATCH", `${wsPath}/nodes/${region.id}`, { body_md: `T132 region text\n\n:::trackr-embed ${towns}:::\n` });
    const tile = (await post(`${wsPath}/containers/${kit.id}/blocks`, {
      kind: "page", config_dcf: encodeFlatDcf({ title: "T132 Region", node_id: String(region.id) }),
    })) as { id: number };
    await api("PATCH", `${wsPath}/nodes/${kit.id}`, { body_md: `T132 kit text\n\n:::trackr-embed ${tile.id}:::\n` });

    await openPage(fixture.pageId);
    assert((await runPaletteCommand("New page from template…")) === "ran", "the palette opens the template picker");
    const made = await newPageFromTemplate(`node_${kit.id}`, "T132 World");
    assert(made.step === "done" && made.title === "T132 World", `a page is made from the template: ${JSON.stringify(made)}`);
    const nodes = await listNodes();
    const world = nodes.find((n) => n.title === "T132 World");
    assert(world && !world.props?._page_template, `the page is not a template: ${JSON.stringify(world)}`);
    const worldBlocks = await blocksOf(world.id);
    const worldTile = worldBlocks.find((b) => b.kind === "page");
    assert(worldTile && worldTile.id !== tile.id && world.body_md.includes(`:::trackr-embed ${worldTile.id}:::`), `the page's text places its own tile: ${JSON.stringify({ body: world.body_md, worldBlocks })}`);
    const child = nodes.find((n) => n.title === "T132 Region" && n.parent_id === world.id);
    assert(child && worldTile.config_dcf.includes(String(child.id)), `the tile opens a copy of the child page: ${JSON.stringify({ child, cfg: worldTile.config_dcf })}`);
    const childBlocks = await blocksOf(child.id);
    const table = childBlocks.find((b) => b.kind === "collection");
    assert(table && table.id !== towns, `the child copy has its own table: ${JSON.stringify(childBlocks)}`);
    assert(child.body_md.includes(`:::trackr-embed ${table.id}:::`) && !child.body_md.includes(`:::trackr-embed ${towns}:::`), `the child's text places its own table: ${JSON.stringify(child.body_md)}`);
    assert((await blocksOf(region.id)).some((b) => b.id === towns), "the template's child keeps its table");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("133. [Templates] Typing / and a template's name puts the template's text and its own copies of its blocks at the cursor", async () => {
    const kit = (await post(`${wsPath}/nodes`, { title: "T133 Kit", body_md: "", props: { _page_template: "true" } })) as { id: number };
    const tasks = await collectionBlock(kit.id, "T133 Tasks");
    await api("PATCH", `${wsPath}/nodes/${kit.id}`, { body_md: `T133 kit text\n\n:::trackr-embed ${tasks}:::\n` });
    const doc = (await post(`${wsPath}/nodes`, { title: "T133 Doc", body_md: "T133 first\n\nT133 last", view_mode: "text" })) as { id: number };
    await openPage(doc.id);
    assert((await waitForEditor(".node-page-shell .page-editor-wrap .cm-content")) === true, "the text page editor mounts");
    assert((await focusLine(2)) === true, "the editor takes the cursor");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "i", code: "KeyI", windowsVirtualKeyCode: 73, text: "i" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "i", code: "KeyI", windowsVirtualKeyCode: 73 });
    await Bun.sleep(150);
    await cdp.send("Input.insertText", { text: "/" });
    await Bun.sleep(150);
    await cdp.send("Input.insertText", { text: "t133" });
    await Bun.sleep(150);
    const picked = await cdp.eval(`(async () => {
      for (let i = 0; i < 30 && !document.querySelector('.slash-menu .slash-item'); i++) await new Promise(r => setTimeout(r, 100));
      const items = [...document.querySelectorAll('.slash-menu .slash-item')];
      const item = items.find((b) => b.querySelector('.slash-item-label')?.textContent === 'T133 Kit');
      if (!item) return items.map((b) => b.textContent);
      item.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      return 'ok';
    })()`);
    assert(picked === "ok", `the slash menu lists the template: ${JSON.stringify(picked)}`);
    const [copy] = await until("the template's block is copied onto the page", () => pageBlockIds(doc.id), (ids) => ids.length === 1);
    assert(copy !== tasks, "the page gets its own copy of the block");
    const body = await until("the text and its marker save", () => nodeBody(doc.id), (b) => b.includes(`:::trackr-embed ${copy}:::`));
    const first = body.indexOf("T133 first");
    const text = body.indexOf("T133 kit text");
    const marker = body.indexOf(`:::trackr-embed ${copy}:::`);
    assert(first < text && text < marker && marker < body.indexOf("T133 last"), `the template goes in at the cursor: ${JSON.stringify(body)}`);
    assert(!body.includes(`:::trackr-embed ${tasks}:::`) && !body.includes("/t133"), `the text names the copy, not the template's block: ${JSON.stringify(body)}`);
    assert((await pageBlockIds(kit.id)).includes(tasks), "the template keeps its block");
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("134. [Blocks] Add block starts a collection from a built-in: its properties, views and row templates", async () => {
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    const doc = (await post(`${wsPath}/nodes`, { title: "B134 Doc", body_md: "B134 text", view_mode: "text" })) as { id: number };
    await openPage(doc.id);
    assert((await waitForEditor(".node-page-shell .page-editor-wrap .cm-content")) === true, "the text page editor mounts");
    assert((await focusLine(1)) === true, "the editor takes the cursor");
    await cdp.eval(`document.activeElement?.blur?.()`);
    await pressShift("C");
    const chosen = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 30 && !document.querySelector('.modal-backdrop form.modal select.add-block-starter'); i++) await sleep(100);
      const select = document.querySelector('.modal-backdrop form.modal select.add-block-starter');
      if (!select) return { options: [] };
      const options = [...select.options].map((o) => o.textContent.trim());
      select.value = 'builtin_tasks';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(150);
      const title = document.querySelector('.modal-backdrop form.modal input:not([type]), .modal-backdrop form.modal input[type="text"]')?.value ?? '';
      return { options, title };
    })()`) as { options: string[]; title?: string };
    assert(chosen.options[0] === "Blank" && chosen.options.some((o) => o.includes("Tasks")) && chosen.options.some((o) => o.includes("Characters")), `Add block lists the built-in collections: ${JSON.stringify(chosen)}`);
    assert(chosen.title === "Tasks", `a starter names the block: ${JSON.stringify(chosen)}`);
    assert((await submitAddBlock("B134 Tasks")) === "ok", "the block is added");
    const [made] = await until("the collection is made", () => pageBlockIds(doc.id), (ids) => ids.length === 1);
    const block = (await blocksOf(doc.id)).find((b) => b.id === made)!;
    const cfg = parseFlatDcf(block.config_dcf);
    const fields = JSON.parse(cfg.fields_json || "[]") as { name: string }[];
    const views = JSON.parse(cfg.views_json || "[]") as { type: string }[];
    assert(cfg.title === "B134 Tasks" && ["Status", "Priority"].every((f) => fields.some((x) => x.name === f)), `the built-in's properties come with it: ${JSON.stringify(cfg)}`);
    assert(views.some((v) => v.type === "table") && views.some((v) => v.type === "board"), `and its views: ${JSON.stringify(views)}`);
    const rowTemplates = await until("its row templates are made", async () => (await listNodes()).filter((n) => n.props?._template_collection === String(made)), (l) => l.length >= 2);
    assert(rowTemplates.some((n) => n.title === "Bug Report") && rowTemplates.every((n) => n.props?._page_template === "true" && n.parent_id === doc.id), `the row templates belong to the new collection: ${JSON.stringify(rowTemplates)}`);
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("135. [Recent] Recent pages are the vault's; the list every vault once shared moves into the first vault to open", async () => {
    const [a, b] = await Promise.all(["T135 A", "T135 B"].map(async (title) => (await post(`${wsPath}/nodes`, { title, body_md: title })) as { id: number }));
    await resetBrowserState();
    await cdp.eval(`(() => {
      localStorage.setItem('trackr.recent.v1', JSON.stringify([${b.id}]));
      localStorage.setItem('trackr.recent.v1@http://elsewhere:1#1', JSON.stringify([424242]));
    })()`);
    await cdp.navigate(`${baseUrl}/#node/${a.id}`);
    const state = await until("the vault's recent list is kept", () => cdp.eval(`(() => {
      const keys = Object.keys(localStorage).filter((k) => k.startsWith('trackr.recent.v1'));
      return { keys, values: Object.fromEntries(keys.map((k) => [k, JSON.parse(localStorage.getItem(k))])) };
    })()`) as Promise<{ keys: string[]; values: Record<string, number[]> }>, (s) => s.keys.length === 2 && !s.keys.includes("trackr.recent.v1"));
    const own = state.keys.find((k) => k !== "trackr.recent.v1@http://elsewhere:1#1")!;
    assert(own.startsWith("trackr.recent.v1@") && own.includes(String(fixture.wsId)), `the list is kept under this vault: ${JSON.stringify(state)}`);
    assert(state.values[own].includes(b.id) && state.values[own].includes(a.id), `it holds the old list and the page just opened: ${JSON.stringify(state)}`);
    assert(JSON.stringify(state.values["trackr.recent.v1@http://elsewhere:1#1"]) === "[424242]", `another vault's list is left alone: ${JSON.stringify(state)}`);
    await cdp.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', altKey: true, bubbles: true, cancelable: true }))`);
    const listed = await until("the blank tab lists recent pages", () => cdp.eval(`[...document.querySelectorAll('.empty-tab-link')].map((e) => e.textContent.trim())`) as Promise<string[]>, (l) => l.some((t) => t.includes("T135 B")));
    assert(!listed.some((t) => t.includes("424242")), `only this vault's pages are listed: ${JSON.stringify(listed)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("180. [Templates] A template inside Templates supports all page views, full ⋯ menu, sample collection rows, and Move out… without flickering", async () => {
    const wsMeta = (await api("GET", "/api/v1/meta")) as { workspaces: { id: number; settings_dcf: string }[] };
    const wsCur = wsMeta.workspaces.find((w) => w.id === fixture.wsId);
    const curSettings = parseFlatDcf(wsCur?.settings_dcf || "");
    const existingTplId = Number((curSettings.templates_node_id || "").trim());
    let tplFolderId = Number.isFinite(existingTplId) && existingTplId > 0 ? existingTplId : 0;
    if (!tplFolderId) {
      const created = (await post(`${wsPath}/nodes`, { title: "Templates", body_md: "", view_mode: "text" })) as { id: number };
      tplFolderId = created.id;
      curSettings.templates_node_id = String(tplFolderId);
      await api("PATCH", wsPath, { settings_dcf: encodeFlatDcf(curSettings) });
    }
    const otherPage = (await post(`${wsPath}/nodes`, { title: "T180 Normal", body_md: "hello" })) as { id: number };
    const tpl = (await post(`${wsPath}/nodes`, { title: "T180 Custom Template", parent_id: tplFolderId, body_md: "" })) as { id: number };

    // Reload so the client has the workspace templates_node_id and open the template.
    await openPage(tpl.id);
    const banner = await until(
      "template banner appears without Done button",
      () =>
        cdp.eval(`(() => {
          const b = document.querySelector('.template-edit-banner');
          if (!b) return null;
          const buttons = [...b.querySelectorAll('button')].map((el) => el.textContent.trim());
          return { text: b.textContent.trim(), buttons };
        })()`) as Promise<{ text: string; buttons: string[] } | null>,
      (s) => Boolean(s && s.text.includes("Lives in Templates")),
    );
    assert(banner && !banner.buttons.some((t) => t === "Done"), `banner replaces Done with Move out…: ${JSON.stringify(banner)}`);
    assert(banner.buttons.some((t) => t.includes("Move out")) && banner.buttons.some((t) => t.includes("Use template")), `banner has Move out & Use template: ${JSON.stringify(banner)}`);

    // Open ⋯ menu on the template and verify View picker + full Page menu are present, Save as template is omitted.
    const menuCheck = (await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const btn = document.querySelector('.page-header .page-menu-anchor button');
      if (!btn) return { ok: false, step: 'no-btn' };
      btn.click();
      await sleep(150);
      const pop = document.querySelector('.page-menu-popover');
      if (!pop) return { ok: false, step: 'no-pop' };
      const views = [...pop.querySelectorAll('.page-view-option')].map((el) => el.getAttribute('data-view'));
      const moveLabel = pop.querySelector('.page-menu-move')?.textContent?.trim() ?? '';
      const hasSettings = Boolean(pop.querySelector('.page-menu-settings'));
      const hasSaveAsTpl = Boolean(pop.querySelector('.page-menu-template'));
      const colOpt = pop.querySelector('.page-view-option[data-view="collection"]');
      colOpt?.click();
      await sleep(250);
      return { ok: true, views, moveLabel, hasSettings, hasSaveAsTpl };
    })()`)) as { ok: boolean; views?: string[]; moveLabel?: string; hasSettings?: boolean; hasSaveAsTpl?: boolean };
    assert(
      menuCheck.ok &&
        JSON.stringify(menuCheck.views) === JSON.stringify(["text", "canvas", "collection"]) &&
        menuCheck.moveLabel?.includes("Move out of Templates") &&
        menuCheck.hasSettings &&
        !menuCheck.hasSaveAsTpl,
      `template ⋯ menu exposes all page views & actions: ${JSON.stringify(menuCheck)}`,
    );

    // Verify ONLY the template switched to collection — Templates folder itself stays text!
    await until(
      "template switches to collection view",
      async () => (await listNodes()).find((n) => n.id === tpl.id)?.view_mode,
      (v) => v === "collection",
    );
    const tplFolderNow = (await listNodes()).find((n) => n.id === tplFolderId);
    assert(tplFolderNow && tplFolderNow.view_mode !== "collection", `Templates folder was NOT mutated: ${JSON.stringify(tplFolderNow)}`);

    // Add a sample row under the Collection template and confirm it renders inside the template's table.
    await post(`${wsPath}/nodes`, { title: "T180 Sample Row", parent_id: tpl.id, body_md: "" });
    await openPage(otherPage.id);
    await openPage(tpl.id);
    const rowVisible = await until(
      "sample row renders inside Collection template",
      () => cdp.eval(`Boolean(document.body.textContent.includes('T180 Sample Row'))`) as Promise<boolean>,
      (ok) => ok === true,
    );
    assert(rowVisible, "Collection template renders its own sample rows");

    // Verify the template banner does NOT flicker (0 mount/unmount mutations over 400ms).
    const flips = (await cdp.eval(`(async () => {
      let changes = 0;
      const shell = document.querySelector('.node-page-shell');
      if (!shell) return -1;
      const obs = new MutationObserver((muts) => {
        for (const m of muts) {
          for (const n of [...m.addedNodes, ...m.removedNodes]) {
            if (n instanceof HTMLElement && n.classList.contains('template-edit-banner')) changes++;
          }
        }
      });
      obs.observe(shell, { childList: true });
      await new Promise((r) => setTimeout(r, 400));
      obs.disconnect();
      return changes;
    })()`)) as number;
    assert(flips === 0, `template banner must not flicker (mutations=${flips})`);

    // Move out of Templates via the banner button and verify it turns into a normal page.
    await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const moveBtn = [...document.querySelectorAll('.template-edit-banner button')].find((b) => b.textContent.includes('Move out'));
      moveBtn?.click();
      await sleep(200);
      const topOpt = [...document.querySelectorAll('.modal-backdrop button')].find((b) => b.textContent.includes('Top level'));
      topOpt?.click();
    })()`);
    await until(
      "template moved out becomes a normal page and hides banner",
      () => cdp.eval(`!document.querySelector('.template-edit-banner')`) as Promise<boolean>,
      (gone) => gone === true,
    );

    // Click `+` directly on Templates in the sidebar (optimistic temp ID -> real server ID):
    // confirm the banner appears immediately and switching to Canvas only changes the new template.
    const sidebarPlus = (await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const addBtn = document.querySelector('button[aria-label="New child page under Templates"]');
      if (!addBtn) return { ok: false, step: 'no-add-btn' };
      addBtn.click();
      let hasBanner = false;
      for (let i = 0; i < 40; i++) {
        await sleep(50);
        if (document.querySelector('.template-edit-banner')) { hasBanner = true; break; }
      }
      if (!hasBanner) return { ok: false, step: 'no-banner' };
      await sleep(300);
      const menuBtn = document.querySelector('.page-header .page-menu-anchor button');
      menuBtn?.click();
      await sleep(150);
      const canvasOpt = document.querySelector('.page-menu-popover .page-view-option[data-view="canvas"]');
      if (!canvasOpt) return { ok: false, step: 'no-canvas-opt' };
      canvasOpt.click();
      let isCanvas = false;
      for (let i = 0; i < 40; i++) {
        await sleep(50);
        if (document.querySelector('.page-header[data-view="canvas"]')) { isCanvas = true; break; }
      }
      return { ok: isCanvas, step: isCanvas ? 'done' : 'not-canvas' };
    })()`)) as { ok: boolean; step: string };
    assert(sidebarPlus.ok, `sidebar + under Templates creates a template that switches cleanly to Canvas: ${JSON.stringify(sidebarPlus)}`);
    const tplFolderAfter = (await listNodes()).find((n) => n.id === tplFolderId);
    assert(tplFolderAfter && tplFolderAfter.view_mode !== "canvas" && tplFolderAfter.view_mode !== "collection", `Templates folder remained untouched: ${JSON.stringify(tplFolderAfter)}`);
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

}
