import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { encodeFlatDcf, parseFlatDcf } from "../src/api";
import { pageTileTarget } from "../src/pageTile";
import { encodeReportConfig } from "../src/reports";
import { CdpClient, findChromeBinary, waitForHttp } from "./cdp";
import { Database } from "bun:sqlite";

const TRACKR_ROOT = resolve(import.meta.dir, "..", "..");
const BINARY_PATH = join(TRACKR_ROOT, "build", "trackr");
const DIST_INDEX = join(TRACKR_ROOT, "web", "dist", "index.html");

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function seedFixture(baseUrl: string) {
  const meta = (await (await fetch(`${baseUrl}/api/v1/meta`)).json()) as {
    workspaces: { id: number }[];
  };
  const wsId = meta.workspaces[0].id;
  const post = async (path: string, body: unknown) => {
    const r = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`Seed POST ${path} failed: ${r.status} ${await r.text()}`);
    return r.json();
  };

  // Create a Space container, a Document page with an embedded collection, and 3 items
  const space = (await post(`/api/v1/workspaces/${wsId}/nodes`, {
    title: "E2E Hub",
    view_mode: "text",
  })) as { id: number };

  const page = (await post(`/api/v1/workspaces/${wsId}/nodes`, {
    title: "E2E World",
    parent_id: space.id,
    body_md: "# E2E World\n\nIntro prose with [[Missing Link]] and [[Alpha]].\n",
    view_mode: "text",
  })) as { id: number };

  const colBlock = (await post(`/api/v1/workspaces/${wsId}/containers/${page.id}/blocks`, {
    kind: "collection",
    config_dcf: 'title = "Articles"\nscope = "local"\ncollection_tag = "e2e_col"\nview = "table"\n',
  })) as { id: number };

  await fetch(`${baseUrl}/api/v1/workspaces/${wsId}/nodes/${page.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      body_md: `# E2E World\n\nIntro prose with [[Missing Link]] and [[Alpha]].\n\n:::trackr-embed ${colBlock.id}:::\n`,
    }),
  });

  // Also link page on E2E Hub canvas so sidebar shows it
  await post(`/api/v1/workspaces/${wsId}/containers/${space.id}/blocks`, {
    kind: "page",
    config_dcf: `title = "E2E World"\nnode_id = "${page.id}"\n`,
  });

  for (const name of ["Alpha", "Beta", "Gamma"]) {
    await post(`/api/v1/workspaces/${wsId}/nodes`, {
      title: name,
      parent_id: page.id,
      props: { _collection: "e2e_col", status: "draft" },
    });
  }

  return { wsId, spaceId: space.id, pageId: page.id, colBlockId: colBlock.id };
}

// ---- Shards ----
//
// `bun run test:e2e` runs the whole suite as parallel shards: each shard is
// this file run again with E2E_SHARD set, with its own server, vault, browser
// and ports, and runs its share of the tests in their order. E2E_ONLY=n (one
// test or a few) and E2E_SHARDS=1 run in one process, as before.
//
// Ports, all inside 27000-27999 (never 7331): a sharded run takes a block of
// 200 at 27000 + (pid % 4) * 200, 20 per shard; a run in one process takes 20
// at 27800 + (pid % 9) * 20. In each block of 20: the server, the browser's
// debugging port, then the servers some tests start of their own (extraPort).

const SHARD_COUNT = Math.max(1, Number(process.env.E2E_SHARDS ?? 8) || 8);

// How long a test took (seconds) when it takes clearly longer than most
// (about 3 s): the shards are balanced with these.
const SLOW_TESTS: Record<number, number> = {
  19: 9, 27: 6, 49: 6, 61: 7, 77: 7, 78: 7, 81: 12, 82: 6, 86: 10, 87: 7, 90: 19, 98: 7, 99: 19,
  102: 7, 109: 12, 111: 7, 117: 5, 119: 7, 120: 6, 138: 11, 139: 9, 141: 12, 151: 18, 152: 31, 153: 24,
  155: 10, 157: 6, 158: 14, 160: 11, 161: 5, 162: 5,
};

/** Which shard runs each test (by its number): the slowest first, each to the least loaded shard. */
function shardPlan(count: number): Map<number, number> {
  const source = readFileSync(import.meta.path, "utf8");
  const nums = Array.from(source.matchAll(/await test\("(\d+)\./g), (m) => Number(m[1]));
  const load = new Array<number>(count).fill(0);
  const plan = new Map<number, number>();
  const bySize = [...nums].sort((a, b) => (SLOW_TESTS[b] ?? 3) - (SLOW_TESTS[a] ?? 3) || a - b);
  for (const n of bySize) {
    let best = 0;
    for (let s = 1; s < count; s += 1) if (load[s] < load[best]) best = s;
    plan.set(n, best);
    load[best] += SLOW_TESTS[n] ?? 3;
  }
  return plan;
}

/** Runs the suite as SHARD_COUNT shards at once and reports them as one run. */
async function runShards(): Promise<number> {
  const t0 = performance.now();
  const base = 27000 + (process.pid % 4) * 200;
  const children: ChildProcess[] = [];
  const stop = () => {
    for (const c of children) {
      try { c.kill("SIGTERM"); } catch {}
    }
  };
  process.on("SIGINT", () => { stop(); process.exit(130); });
  process.on("SIGTERM", () => { stop(); process.exit(143); });
  const results = await Promise.all(
    Array.from({ length: SHARD_COUNT }, (_, i) =>
      new Promise<{ code: number; passed: number; out: string }>((done) => {
        const child = spawn(process.execPath, [import.meta.path], {
          cwd: process.cwd(),
          env: { ...process.env, E2E_SHARD: String(i), E2E_SHARDS: String(SHARD_COUNT), E2E_PORT_BASE: String(base + i * 20) },
          stdio: ["ignore", "pipe", "pipe"],
        });
        children.push(child);
        let out = "";
        let passed = 0;
        let partial = "";
        const onData = (chunk: Buffer) => {
          const text = partial + chunk.toString();
          const lines = text.split("\n");
          partial = lines.pop() ?? "";
          for (const line of lines) {
            out += `${line}\n`;
            if (line.startsWith("✓ ")) {
              passed += 1;
              console.log(`[${i + 1}/${SHARD_COUNT}] ${line}`);
            }
          }
        };
        child.stdout?.on("data", onData);
        child.stderr?.on("data", onData);
        child.on("close", (code) => {
          if (partial) out += partial;
          done({ code: code ?? 1, passed, out });
        });
      }),
    ),
  );
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  const passed = results.reduce((n, r) => n + r.passed, 0);
  const failed = results.map((r, i) => ({ ...r, i })).filter((r) => r.code !== 0);
  for (const r of failed) {
    console.log(`\n---- shard ${r.i + 1}/${SHARD_COUNT} failed (exit ${r.code}) ----\n${r.out}`);
  }
  if (failed.length > 0) {
    console.error(`E2E FAILED: ${failed.length} of ${SHARD_COUNT} shards failed; ${passed} tests passed (${secs}s)`);
    return 1;
  }
  console.log(`\nAll ${passed} E2E tests passed with 0 browser errors in ${secs}s (${SHARD_COUNT} shards).`);
  return 0;
}

async function run() {
  if (!existsSync(BINARY_PATH)) {
    throw new Error(`Trackr binary missing at ${BINARY_PATH}. Run \`just build\` first.`);
  }
  if (!existsSync(DIST_INDEX)) {
    throw new Error(`Frontend dist missing at ${DIST_INDEX}. Run \`bun run build\` first.`);
  }

  const chromeBin = findChromeBinary();
  const portBase = Number(process.env.E2E_PORT_BASE ?? 27800 + (process.pid % 9) * 20);
  const serverPort = portBase;
  const cdpPort = portBase + 1;
  // The servers some tests start of their own: up to six, each its own port.
  const extraPort = (k: number) => portBase + 2 + k;
  const shard = process.env.E2E_SHARD === undefined ? null : Number(process.env.E2E_SHARD);
  const plan = shard === null ? null : shardPlan(SHARD_COUNT);
  const dbPath = `/tmp/trackr-e2e-${process.pid}.trackr`;
  const chromeProfile = `/tmp/trackr-e2e-chrome-${process.pid}`;
  const baseUrl = `http://127.0.0.1:${serverPort}`;

  // items_match automations are checked every second here (not every minute).
  const serverProc = spawn(BINARY_PATH, ["serve", dbPath, "--port", String(serverPort)], {
    cwd: TRACKR_ROOT,
    stdio: "ignore",
    env: { ...process.env, TRACKR_AUTOMATION_TICK: "1" },
  });
  const chromeProc = spawn(
    chromeBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${chromeProfile}`,
      "--window-size=1280,820",
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  const cleanup = () => {
    try { serverProc.kill("SIGKILL"); } catch {}
    try { chromeProc.kill("SIGKILL"); } catch {}
    for (const p of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, chromeProfile]) {
      try { rmSync(p, { recursive: true, force: true }); } catch {}
    }
  };
  // A sharded run stopped early stops its shards: each takes its server and browser with it.
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(143);
  });

  let passed = 0;
  const only = process.env.E2E_ONLY;
  const test = async (name: string, fn: () => Promise<void>) => {
    if (only && !only.split(",").some((n) => name.startsWith(`${n}.`))) return;
    if (plan && plan.get(Number(name.match(/^(\d+)\./)?.[1] ?? -1)) !== shard) return;
    const t0 = performance.now();
    await fn();
    passed++;
    console.log(`✓ ${name} [${Math.round(performance.now() - t0)}ms]`);
  };

  try {
    await waitForHttp(`${baseUrl}/api/v1/meta`);
    await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`);
    const fixture = await seedFixture(baseUrl);

    const targets = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()) as any[];
    const pageTarget = targets.find((t) => t.type === "page") ?? targets[0];
    const cdp = await CdpClient.connect(pageTarget.webSocketDebuggerUrl);
    // Never let the browser reach the user's own Trackr server.
    await cdp.send("Network.enable");
    await cdp.send("Network.setBlockedURLs", { urls: ["*127.0.0.1:7331*", "*localhost:7331*"] });

    // Pre-configure Trackr vault URL in localStorage so it connects directly to our ephemeral server
    await cdp.navigate(baseUrl);
    await cdp.eval(`(() => {
      localStorage.clear();
      localStorage.setItem('trackr.vaults.v1', JSON.stringify([{ label: 'E2E', url: ${JSON.stringify(baseUrl)} }]));
      localStorage.setItem('trackr.lastSession.v1', JSON.stringify({ url: ${JSON.stringify(baseUrl)}, workspaceId: ${fixture.wsId}, containerId: ${fixture.spaceId} }));
      localStorage.setItem('trackr_vim_mode', '1');
    })()`);
    await cdp.navigate(baseUrl);

    // Each test sets up its own starting point with these helpers instead of
    // relying on where the previous test left the app.
    const api = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`${method} ${path} failed: ${r.status} ${await r.text()}`);
      return r.json();
    };
    const post = (path: string, body: unknown) => api("POST", path, body);
    const wsPath = `/api/v1/workspaces/${fixture.wsId}`;
    const listNodes = async () => ((await api("GET", `${wsPath}/nodes`)) as { nodes: any[] }).nodes;

    // Merge keys into a block's flat DCF config (null removes a key).
    const patchBlockConfig = async (containerId: number, blockId: number, patch: Record<string, string | null>) => {
      const res = (await api("GET", `${wsPath}/containers/${containerId}/blocks`)) as any;
      const list = (Array.isArray(res) ? res : res.blocks) as any[];
      const blk = list.find((b) => b.id === blockId);
      if (!blk) throw new Error(`block ${blockId} not found in container ${containerId}`);
      const cfg = parseFlatDcf(String(blk.config_dcf || ""));
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete cfg[k];
        else cfg[k] = v;
      }
      await api("POST", `${wsPath}/containers/${containerId}/blocks`, { ...blk, config_dcf: encodeFlatDcf(cfg) });
    };

    // Two Articles templates shared by the template tests, seeded once:
    // "World Hub" (a template with a local "Peoples" collection and a union
    // "World Overview" over it) and "Character Sheet" (plain item template).
    let worldTemplates: { worldHubId: number; characterSheetId: number; peoplesBlkId: number } | null = null;
    const ensureWorldTemplates = async () => {
      if (worldTemplates) return worldTemplates;
      const worldHub = (await api("POST", `${wsPath}/nodes`, {
        title: "World Hub",
        parent_id: fixture.pageId,
        props: {
          _page_template: "true",
          _template_collection: String(fixture.colBlockId),
          full_width: true,
          status: "draft",
        },
        body_md: "Template notes",
      })) as { id: number };
      const peoplesBlk = (await api("POST", `${wsPath}/containers/${worldHub.id}/blocks`, {
        kind: "collection",
        config_dcf: 'title = "Peoples"\nscope = "local"\ncollection_tag = "tpl_peoples"\nview = "table"\n',
      })) as { id: number };
      await api("POST", `${wsPath}/containers/${worldHub.id}/blocks`, {
        kind: "collection",
        config_dcf:
          'title = "World Overview"\nscope = "local"\nview = "table"\nsource_collections = "' +
          String(peoplesBlk.id) +
          '"\n',
      });
      const characterSheet = (await api("POST", `${wsPath}/nodes`, {
        title: "Character Sheet",
        parent_id: fixture.pageId,
        props: {
          _page_template: "true",
          _template_collection: String(fixture.colBlockId),
          status: "active",
          role: "Hero",
        },
        body_md: "Character bio",
      })) as { id: number };
      worldTemplates = { worldHubId: worldHub.id, characterSheetId: characterSheet.id, peoplesBlkId: peoplesBlk.id };
      return worldTemplates;
    };

    // Clear per-browser UI state (tabs, recents, command history) but keep the vault connection.
    // Runs on a same-origin JSON URL so the app is not loaded (and cannot re-save its state).
    const resetBrowserState = async () => {
      await cdp.navigate(`${baseUrl}/api/v1/meta`);
      await cdp.eval(`(() => {
        localStorage.clear();
        localStorage.setItem('trackr.vaults.v1', JSON.stringify([{ label: 'E2E', url: ${JSON.stringify(baseUrl)} }]));
        localStorage.setItem('trackr.lastSession.v1', JSON.stringify({ url: ${JSON.stringify(baseUrl)}, workspaceId: ${fixture.wsId}, containerId: ${fixture.spaceId} }));
        localStorage.setItem('trackr_vim_mode', '1');
      })()`);
    };

    // Fresh load straight onto a page, with a single tab and no leftover UI state.
    const openPage = async (nodeId: number) => {
      await resetBrowserState();
      await cdp.navigate(`${baseUrl}/#node/${nodeId}`);
      await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        for (let i = 0; i < 60; i++) {
          if (document.querySelector('.ws-tab') && location.hash === '#node/${nodeId}' && !document.title.startsWith('Trackr')) break;
          await sleep(100);
        }
        await sleep(400);
      })()`);
    };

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
        const hideBtn = Array.from(document.querySelectorAll('.peek-panel .page-add-prop-quiet')).find(b => b.textContent?.trim() === 'Hide');
        if (hideBtn) hideBtn.click();
        await sleep(100);
        const collapsedStored = localStorage.getItem('trackr.propsCollapsed.v1');
        // Restore expanded state
        const showBtn = Array.from(document.querySelectorAll('.peek-panel .page-add-prop-quiet')).find(b => b.textContent?.includes('Show '));
        if (showBtn) showBtn.click();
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
          filteredRows = document.querySelectorAll('.base-wrap table tbody tr:not(.table-quick-add-row):not(.table-summary-row)').length;
          searchInp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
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
        view.dispatch({ changes: { from: 0, insert: '\x60\x60\x60\\n' } });
        await sleep(400);
        const after = { code395: isCode('code395'), plain401: isCode('plain401') };
        view.dispatch({ changes: { from: 0, to: 4 } });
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
          const exportAs = async (label) => {
            for (let i = 0; i < 40 && !document.querySelector('.base-view-trigger'); i++) await sleep(100);
            document.querySelector('.base-view-trigger')?.click();
            await sleep(150);
            const btn = Array.from(document.querySelectorAll('.popover-ghost')).find(b => b.textContent.trim() === label);
            if (!btn) return false;
            btn.click();
            await sleep(150);
            return true;
          };
          if (!(await exportAs('↓ JSON'))) return { step: 'json-button' };
          if (!(await exportAs('↓ .md'))) return { step: 'md-button' };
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

    // Area D helpers: one node / one container's blocks straight from the API.
    const getNode = async (id: number) => (await api("GET", `${wsPath}/nodes/${id}`)) as any;
    const isTrashed = (n: any) => ["true", "1", true].includes(n?.props?._trashed);
    const blocksOf = async (containerId: number) => {
      const res = (await api("GET", `${wsPath}/containers/${containerId}/blocks`)) as any;
      return (Array.isArray(res) ? res : res.blocks) as any[];
    };
    // Right-click a canvas block and pick an item from its context menu.
    const blockMenuPick = (blockId: number, label: string) =>
      cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        let el = null;
        for (let i = 0; i < 40 && !el; i++) { el = document.querySelector('[data-block-id="${blockId}"]'); if (!el) await sleep(100); }
        if (!el) return 'no block';
        const leaf = Array.from(el.querySelectorAll('*')).find(x =>
          x.children.length === 0 && !x.closest('.notion-gutter-grip') && x.getBoundingClientRect().width > 0) ?? el;
        const r = leaf.getBoundingClientRect();
        leaf.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 2, clientY: r.top + 2 }));
        let btn = null;
        for (let i = 0; i < 20 && !btn; i++) {
          await sleep(60);
          btn = Array.from(document.querySelectorAll('.popover-item')).find(b => b.textContent?.includes(${JSON.stringify(label)}));
        }
        if (!btn) return 'no menu item (right-clicked ' + leaf.tagName + '.' + leaf.className + ')';
        btn.click();
        await sleep(600);
        return 'ok';
      })()`);
    const pressKey = (init: Record<string, unknown>, wait = 700) =>
      cdp.eval(`(async () => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...${JSON.stringify(init)} }));
        await new Promise(r => setTimeout(r, ${wait}));
      })()`);
    // Focus a sidebar row and press Delete on it; confirm the dialog when one opens.
    const sidebarDelete = (nodeId: number) =>
      cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        let row = null;
        for (let i = 0; i < 40 && !row; i++) { row = document.querySelector('.sidebar .tree-item[data-sidebar-node-id="${nodeId}"]'); if (!row) await sleep(100); }
        if (!row) return 'no sidebar row';
        row.focus();
        row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
        for (let i = 0; i < 10; i++) {
          await sleep(80);
          const ok = document.querySelector('.modal .btn.danger');
          if (ok) { ok.click(); break; }
        }
        await sleep(700);
        return 'ok';
      })()`);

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

    // --- [B] automations (area B fixes) ---
    const automationBlock = (def: Record<string, unknown>) => ({
      kind: "automation",
      config_dcf: encodeFlatDcf({ title: String(def.name ?? "auto"), automation_json: JSON.stringify({ version: 2, enabled: true, inputs: [], ...def }) }),
    });
    const rawCall = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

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
        button(ed, '×').click();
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

      const escape = async () => {
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        await new Promise((r) => setTimeout(r, 250));
        return cdp.eval(`({
          open: Boolean(document.querySelector('.studio-modal')),
          confirm: Boolean(document.querySelector('.studio-confirm-close')),
          inField: Boolean(document.activeElement && document.activeElement.matches('.studio-modal input, .studio-modal textarea')),
        })`);
      };
      const first = await escape();
      assert(first.open && !first.confirm && !first.inField, `Escape in a field should only blur it: ${JSON.stringify(first)}`);
      const second = await escape();
      assert(second.open && second.confirm, `Escape with unsaved edits should ask first: ${JSON.stringify(second)}`);
      const third = await escape();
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
        const script = Array.from(studio.querySelectorAll('.studio-block-editor label')).find(l => l.textContent.includes('Script Filter'))?.querySelector('input');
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
        const err = document.querySelector('.studio-source-error')?.textContent ?? '';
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
          const imp = Array.from(document.querySelectorAll('.popover-ghost')).find(b => b.textContent.trim() === '↑ .md');
          if (!imp) return { step: 'import button' };
          imp.click();
          for (let i = 0; i < 40 && !document.body.textContent.includes('C52 Imported'); i++) await sleep(100);
          await openMenu();
          const csv = Array.from(document.querySelectorAll('.popover-ghost')).find(b => b.textContent.trim() === '↓ CSV');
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
        const host = document.querySelector('.obsidian-cm-host');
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
          const host = document.querySelector('.obsidian-cm-host');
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
          const host = document.querySelector('.obsidian-cm-host');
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

    // A Markdown report with a date param: items dated on or after `start`.
    const r71Spec = {
      version: 2,
      params: [{ id: "p1", key: "start", label: "Start", type: "date", defaultValue: "2026-01-01" }],
      sources: [{ id: "s1", name: "work", collectionTag: "r_work", dateField: "day", startDateParam: "start" }],
      style: { pageSize: "letter", orientation: "portrait", margins: "normal", theme: "clean", fontFamily: "sans", fontSize: 11, accentColor: "#000", currencySymbol: "$", showPageNumbers: false },
      blocks: [
        { id: "b1", kind: "text", markdown: "Hours since {{start}}" },
        { id: "b2", kind: "items", sourceId: "s1", fields: "", showBody: false, layout: "sections" },
      ],
    } as const;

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
        Array.from(starters.querySelectorAll('button')).find(b => b.textContent.includes('New report'))?.click();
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

    await test("75. [V] Plain V switches views (Ctrl+V doesn't); Alt+V adds a view from the keyboard", async () => {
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
        const afterV = current();

        key('√', { code: 'KeyV', altKey: true });
        let input = null;
        for (let i = 0; i < 20 && !input; i++) { await sleep(50); input = document.querySelector('.base-wrap .popover-subform input'); }
        if (!input) return { step: 'alt-v', start, afterCtrlV, afterV };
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
        key('v', { code: 'KeyV' });
        await sleep(200);
        const afterNextV = current();
        return { step: 'done', start, afterCtrlV, afterV, focused, pickedType, afterAdd, popoverGone, afterNextV };
      })()`);
      assert(res.step === "done", `Keyboard view flow failed: ${JSON.stringify(res)}`);
      assert(res.start === "V75 All" && res.afterCtrlV === "V75 All", `Ctrl+V with nothing copied must not switch views: ${JSON.stringify(res)}`);
      assert(res.afterV === "V75 Board", `Plain V should switch to the next view: ${JSON.stringify(res)}`);
      assert(res.focused && res.pickedType?.includes("Board"), `Alt+V should focus the name and ↑↓ pick the type: ${JSON.stringify(res)}`);
      assert(res.afterAdd === "V75 Mine" && res.popoverGone, `Enter should add and show the new view: ${JSON.stringify(res)}`);
      assert(res.afterNextV === "V75 All", `Keys should return to the collection after adding: ${JSON.stringify(res)}`);
      const list = ((await api("GET", `${wsPath}/containers/${hub.id}/blocks`)) as any);
      const saved = ((Array.isArray(list) ? list : list.blocks) as any[]).find((b) => b.id === blk.id);
      const savedViews = JSON.parse(parseFlatDcf(String(saved.config_dcf)).views_json || "[]");
      assert(savedViews.some((v: any) => v.name === "V75 Mine" && v.type === "board"), `The new view should be saved: ${JSON.stringify(savedViews)}`);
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

    // Trusted j/k presses with a short read of where focus ended up after each one.
    const FOCUS_DESC = `(() => {
      const a = document.activeElement;
      if (a?.classList?.contains('cm-embed-slot')) {
        // In a row of several blocks, the one the keys act on.
        const cell = a.querySelector('[data-block-id].kbd-focused');
        const name = (cell?.textContent || '').match(/J\\d+ \\w+/)?.[0];
        return name ? 'card:' + name : 'card';
      }
      const row = a?.closest?.('.base-wrap')?.querySelector('.row-focused');
      if (row) return 'row:' + (row.textContent || '').match(/J\\d+ \\w+ \\d/)?.[0];
      const ed = a?.closest?.('.cm-editor');
      if (ed) {
        const c = ed.querySelector('.cm-content');
        const v = c.cmView?.view ?? c.cmTile?.view ?? c.cmTile?.root?.view;
        return 'page:' + v.state.doc.lineAt(v.state.selection.main.head).number;
      }
      if (document.querySelector('.page-header-hero.item-row-focused')) return a?.classList?.contains('page-title-input') ? 'title-edit' : 'title';
      const prop = document.querySelector('.node-page-shell .page-props-section .item-row-focused');
      if (prop) return 'prop:' + prop.getAttribute('data-prop-slot');
      return 'none';
    })()`;
    const walkKeys = async (keys: string[]) => {
      const trail: string[] = [];
      for (const key of keys) {
        const code = key === "j" ? "KeyJ" : key === "k" ? "KeyK" : key;
        const vk = key === "j" ? 74 : key === "k" ? 75 : 13;
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, text: key === "Enter" ? "\r" : key });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
        await Bun.sleep(160);
        trail.push(String(await cdp.eval(FOCUS_DESC)));
      }
      return trail;
    };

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

    // Where keyboard focus is, one level at a time, for the Escape and view-edge tests.
    const LEVEL_DESC = `(() => {
      const a = document.activeElement;
      const title = document.title.split(' —')[0];
      let where = 'none';
      const lit = [...document.querySelectorAll('.base-wrap .row-focused, .base-wrap .selected')].filter(e => e.offsetParent !== null);
      if (a?.classList?.contains('cm-embed-slot')) {
        const cell = a.querySelector('[data-block-id].kbd-focused');
        const name = (cell?.textContent || '').match(/[A-Z]\\d+ \\w+/)?.[0];
        where = name ? 'card:' + name : 'card';
      }
      else if (a?.closest?.('.base-wrap') && lit.length) where = 'row:' + (lit[0].textContent || '').match(/[A-Z]\\d+ \\w+ \\d|\\d{4}-\\d\\d-\\d\\d/)?.[0];
      else if (a?.closest?.('.cm-editor')) where = 'text';
      else if (document.querySelector('.item-row-focused[data-item-slot]')) where = 'prop';
      const peek = document.querySelector('.peek-panel') ? 'peek ' : '';
      return peek + title + ' ' + where + (lit.length && !where.startsWith('row') && !peek ? ' +stale' : '');
    })()`;
    const pressLevels = async (keys: string[]) => {
      const trail: string[] = [];
      for (const k0 of keys) {
        const ctrl = k0.startsWith("C-");
        const key = ctrl ? k0.slice(2) : k0;
        const code = key === "j" ? "KeyJ" : key === "k" ? "KeyK" : key;
        const vk = key === "j" ? 74 : key === "k" ? 75 : key === "Enter" ? 13 : 27;
        const text = ctrl ? {} : key === "Enter" ? { text: "\r" } : key.length === 1 ? { text: key } : {};
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...(ctrl ? { modifiers: 2 } : {}), ...text });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, ...(ctrl ? { modifiers: 2 } : {}) });
        await Bun.sleep(ctrl ? 600 : 180);
        trail.push(String(await cdp.eval(LEVEL_DESC)));
      }
      return trail;
    };
    const tableBlock = async (host: number, title: string, parent: number, rows: number) => {
      const slug = title.toLowerCase().replace(" ", "_");
      const b = (await post(`${wsPath}/containers/${host}/blocks`, {
        kind: "collection",
        config_dcf: encodeFlatDcf({ title, scope: "local", collection_tag: slug, view: "table" }),
      })) as { id: number };
      for (let n = 1; n <= rows; n++) await post(`${wsPath}/nodes`, { title: `${title} ${n}`, parent_id: parent, props: { _collection: slug, status: "open" } });
      return b.id;
    };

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

    // Two more servers on their own vaults: a home and a device synced with it.
    const extraServer = (db: string, port: number, extra: string[] = []): ChildProcess =>
      spawn(BINARY_PATH, ["serve", db, "--port", String(port), ...extra], { cwd: TRACKR_ROOT, stdio: "ignore" });
    const runCli = (args: string[]) => {
      const r = spawnSync(BINARY_PATH, args, { cwd: TRACKR_ROOT, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`trackr ${args.join(" ")} failed: ${r.stderr}`);
      return r.stdout.trim();
    };
    const until = async <T,>(what: string, read: () => Promise<T>, ok: (v: T) => boolean, ms = 15000): Promise<T> => {
      const end = Date.now() + ms;
      let last = await read();
      while (!ok(last) && Date.now() < end) {
        await Bun.sleep(250);
        last = await read();
      }
      assert(ok(last), `${what}: ${JSON.stringify(last)}`);
      return last;
    };
    const removeVault = (db: string) => {
      for (const p of [db, `${db}-wal`, `${db}-shm`, `${db}.blobs`, `${db}.backups`, `${db}.sync-snapshot`]) {
        try { rmSync(p, { recursive: true, force: true }); } catch {}
      }
    };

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

    await test("94. [Pages] New ▾ adds a row as any kind of page, and the table shows each row's view", async () => {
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
      const cells = await cdp.eval(`(async () => {
        for (let i = 0; i < 40 && !document.querySelector('.view-cell'); i++) await new Promise(r => setTimeout(r, 100));
        return Array.from(document.querySelectorAll('.view-cell')).map((el) => el.textContent.trim());
      })()`) as string[];
      assert(cells.some((c) => c.includes("Collection · 1")), `the view column counts a collection row's pages: ${JSON.stringify(cells)}`);
      assert(cells.some((c) => c.includes("Canvas")) && cells.some((c) => c.includes("Page")), `the view column names each view: ${JSON.stringify(cells)}`);
      const rows = await cdp.eval(`Array.from(document.querySelectorAll('.editable-title-text')).map((el) => el.textContent.trim())`) as string[];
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
        for (let i = 0; i < 40 && !document.querySelector('.notion-db-block'); i++) await sleep(100);
        const block = document.querySelector('.notion-db-block');
        const r = block.getBoundingClientRect();
        block.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 10 }));
        await sleep(200);
        const item = Array.from(document.querySelectorAll('.popover-item')).find((b) => b.textContent.includes('Turn into full page'));
        item?.click();
        for (let i = 0; i < 40 && !document.querySelector('.notion-page-row'); i++) await sleep(100);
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
      const link = await cdp.eval(`document.querySelector('.notion-page-row .notion-page-title')?.textContent ?? ''`);
      assert(link === "P95 Days", `the hub shows a link where the block was: ${link}`);
      const opened = await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        document.querySelector('.notion-page-link').click();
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
        "page-menu-new-tab", "page-menu-settings", "page-menu-graph", "page-menu-history", "page-menu-attach", "page-menu-cover", "page-menu-outline", "page-menu-pin",
        "page-share-open", "page-export-open", "page-menu-template", "page-menu-delete",
      ];
      const shared = order.filter((c) => !["page-menu-history", "page-menu-attach"].includes(c));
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
        const onCollection = Boolean(document.querySelector('.notion-fullpage-db'));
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
      assert(tree.step === "done" && tree.boardPad === "20px" && tree.notePad === "34px", `the text page sits two levels down: ${JSON.stringify(tree)}`);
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
      const want = ["page-ctx-new-tab", "page-ctx-split", "page-ctx-pin", "page-ctx-new-child", "page-ctx-rename", "page-ctx-settings", "page-ctx-move", "page-ctx-delete"];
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
            title: el.querySelector('.page-tile .notion-page-title')?.textContent.trim() ?? '',
            meta: el.querySelector('.page-tile .notion-page-meta')?.textContent.trim() ?? '',
            inline: Boolean(el.querySelector('.notion-inline-doc-card')),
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

    // The shared body: a page's text with its blocks.
    const nodeBody = async (id: number) => String(((await api("GET", `${wsPath}/nodes/${id}`)) as { body_md: string }).body_md ?? "");
    const pageBlockIds = async (id: number) => {
      const res = (await api("GET", `${wsPath}/containers/${id}/blocks`)) as any;
      return ((Array.isArray(res) ? res : res.blocks) as { id: number; kind: string }[]).filter((b) => b.kind === "collection").map((b) => b.id);
    };
    const collectionBlock = async (host: number, title: string) =>
      ((await post(`${wsPath}/containers/${host}/blocks`, {
        kind: "collection",
        config_dcf: encodeFlatDcf({ title, scope: "local", collection_tag: title.toLowerCase().replace(/\W+/g, "_"), view: "table" }),
      })) as { id: number }).id;
    const pressShift = async (k: string) => {
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: "Key" + k, windowsVirtualKeyCode: k.charCodeAt(0), text: k, modifiers: 8 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: "Key" + k, windowsVirtualKeyCode: k.charCodeAt(0), modifiers: 8 });
      await Bun.sleep(300);
    };
    // Names and adds the block in the open Add block dialog.
    const submitAddBlock = async (title: string) =>
      cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        for (let i = 0; i < 30 && !document.querySelector('.modal-backdrop form.modal'); i++) await sleep(100);
        const form = document.querySelector('.modal-backdrop form.modal');
        if (!form) return 'no dialog';
        const input = form.querySelector('input[type="text"], input:not([type])');
        if (input) {
          input.value = ${JSON.stringify(title)};
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        await sleep(150);
        form.requestSubmit();
        for (let i = 0; i < 30 && document.querySelector('.modal-backdrop form.modal'); i++) await sleep(100);
        await sleep(600);
        return 'ok';
      })()`);
    const waitForEditor = (sel: string) =>
      cdp.eval(`(async () => {
        for (let i = 0; i < 50 && !document.querySelector(${JSON.stringify(sel)}); i++) await new Promise(r => setTimeout(r, 100));
        await new Promise(r => setTimeout(r, 300));
        document.activeElement?.blur?.();
        return Boolean(document.querySelector(${JSON.stringify(sel)}));
      })()`);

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

    // A real key press, so focus and the page's own key handlers see it as a user's.
    const tapKey = async (k: string, wait = 300) => {
      const named: Record<string, [string, number]> = {
        Escape: ["Escape", 27], Enter: ["Enter", 13], ArrowDown: ["ArrowDown", 40], ArrowUp: ["ArrowUp", 38],
      };
      const [code, vk] = named[k] ?? ["Key" + k.toUpperCase(), k.toUpperCase().charCodeAt(0)];
      const text = k === "Enter" ? "\r" : k.length === 1 ? k : "";
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
      await Bun.sleep(wait);
    };
    const canvasJson = (cards: number) =>
      JSON.stringify({
        nodes: Array.from({ length: cards }, (_, i) => ({ id: `c${i}`, type: "text", text: `Card ${i}`, x: i * 300, y: 0, width: 250, height: 140 })),
        edges: [],
      }, null, "\t");
    const where = () => cdp.eval(`(() => {
      const a = document.activeElement;
      return a?.closest?.('.cd-viewport') ? 'diagram' : a?.closest?.('.page-body-prose') ? 'text' : a?.closest?.('.base-wrap') ? 'rows' : (a?.tagName ?? 'none');
    })()`) as Promise<string>;

    await test("117. [Canvas] A canvas page has its text above the diagram; i types, ↓ and Escape move between text and diagram, a click gives the diagram its keys", async () => {
      const page = (await post(`${wsPath}/nodes`, { title: "C117 Map", view_mode: "canvas", body_md: canvasJson(1) })) as { id: number };
      await openPage(page.id);
      assert((await waitForEditor(".cd-page-text .page-body-prose .cm-editor")) === true, "the canvas page should show its text editor");
      const shown = (await cdp.eval(`(async () => {
        for (let i = 0; i < 40 && !document.querySelector('.cd-viewport'); i++) await new Promise(r => setTimeout(r, 100));
        const body = document.querySelector('.cd-page-text .page-body-prose');
        const diagram = document.querySelector('.cd-viewport');
        return {
          placeholder: body?.querySelector('.cm-placeholder')?.textContent || '',
          text: body?.querySelector('.cm-content')?.textContent || '',
          bodyAbove: Boolean(diagram && body && (body.compareDocumentPosition(diagram) & Node.DOCUMENT_POSITION_FOLLOWING)),
          stats: document.querySelector('.cd-page-stats')?.textContent?.trim() || '',
        };
      })()`)) as { placeholder: string; text: string; bodyAbove: boolean; stats: string };
      assert(shown.placeholder.startsWith("Start writing") && !shown.text.includes("nodes"), `the text shows its placeholder, not the diagram's data: ${JSON.stringify(shown)}`);
      assert(shown.bodyAbove && shown.stats.startsWith("1 card"), `the text sits above the diagram: ${JSON.stringify(shown)}`);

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

    await test("118. [Body] A collection page always shows its text as one light placeholder line; j still enters the rows and i types the text", async () => {
      const parent = (await post(`${wsPath}/nodes`, { title: "L118 Parent", body_md: "" })) as { id: number };
      const list = (await post(`${wsPath}/nodes`, { title: "L118 List", parent_id: parent.id, view_mode: "collection", own_blocks: true })) as { id: number };
      await tableBlock(list.id, "L118 Rows", list.id, 2);
      await openPage(list.id);
      assert((await waitForEditor(".notion-fullpage-db .page-body-prose .cm-editor")) === true, "the collection page should show its text editor before any key");
      const shown = (await cdp.eval(`(async () => {
        for (let i = 0; i < 40 && !document.querySelector('.base-wrap tbody tr'); i++) await new Promise(r => setTimeout(r, 100));
        const body = document.querySelector('.notion-fullpage-db .page-body-prose');
        const rows = document.querySelector('.notion-fullpage-db .base-wrap');
        return {
          placeholder: body?.querySelector('.cm-placeholder')?.textContent || '',
          height: Math.round(body?.getBoundingClientRect().height ?? 0),
          lines: body?.querySelectorAll('.cm-line').length ?? 0,
          aboveRows: Boolean(rows && body && (body.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING)),
        };
      })()`)) as { placeholder: string; height: number; lines: number; aboveRows: boolean };
      assert(shown.placeholder.startsWith("Start writing") && shown.lines === 1 && shown.aboveRows, `the text is there with its placeholder above the rows: ${JSON.stringify(shown)}`);
      assert(shown.height > 0 && shown.height < 64, `an empty text is one light line, not a tall box: ${JSON.stringify(shown)}`);

      // j with nothing focused still steps into the rows; Escape lets go again.
      await tapKey("j");
      const row = await cdp.eval(`document.querySelector('.base-wrap tr.row-focused .editable-title-text')?.textContent.trim() ?? ''`);
      assert(row === "L118 Rows 1", `j focuses the first row: ${row}`);
      await tapKey("Escape");
      await tapKey("Escape");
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

      for (const [id, main, label] of [
        [chart.id, ".cd-viewport", "canvas"],
        [shelf.id, ".notion-fullpage-db .base-wrap", "collection"],
      ] as const) {
        await openPage(id);
        const got = await read(main);
        assert(
          got.backlinks.includes("Backlinks (1)") && got.mentions.includes("L120 Source") && got.footer && got.afterMain && !got.inText && got.visible,
          `the ${label} page shows its links after its main content: ${JSON.stringify(got)}`,
        );
      }
      await openPage(note.id);
      const text = await read(".page-editor-wrap .cm-content");
      assert(
        text.backlinks.includes("Backlinks (1)") && text.mentions.includes("L120 Source") && !text.footer && text.inText,
        `a text page keeps its links under its text: ${JSON.stringify(text)}`,
      );
      assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    // Rows of blocks in the text: a text page with collections A and B (and C) in the body.
    const rowPage = async (title: string, body: (ids: number[]) => string, count = 2) => {
      const page = (await post(`${wsPath}/nodes`, { title, body_md: "" })) as { id: number };
      const ids: number[] = [];
      for (let i = 0; i < count; i++) ids.push(await collectionBlock(page.id, `${title} ${"ABC"[i]}`));
      await api("PATCH", `${wsPath}/nodes/${page.id}`, { body_md: body(ids) });
      await openPage(page.id);
      await cdp.eval(`(async () => {
        for (let i = 0; i < 50 && document.querySelectorAll('.cm-embed-slot [data-block-id]').length < ${count}; i++) await new Promise(r => setTimeout(r, 100));
        await new Promise(r => setTimeout(r, 300));
      })()`);
      return { id: page.id, ids };
    };
    const rowState = () => cdp.eval(`(() => [...document.querySelectorAll('.cm-embed-slot .notion-row')].map((row) =>
      [...row.querySelectorAll(':scope > .notion-col')].map((col) => ({
        flex: col.style.flex.split(' ')[0],
        ids: [...col.querySelectorAll(':scope > [data-block-id]')].map((el) => Number(el.getAttribute('data-block-id'))),
      }))))()`) as Promise<{ flex: string; ids: number[] }[][]>;
    const focusLine = (line: number) => cdp.eval(`(() => {
      const c = document.querySelector('.page-editor-wrap .cm-content');
      const v = c?.cmView?.view ?? c?.cmTile?.view ?? c?.cmTile?.root?.view;
      if (!v) return false;
      v.focus();
      v.dispatch({ selection: { anchor: v.state.doc.line(${line}).to } });
      return true;
    })()`);

    await test("121. [Rows] Dragging a block beside another on a text page makes a two-column row that stays after a reload", async () => {
      const { id, ids: [a, b] } = await rowPage("R121", ([a, b]) => `R121 intro\n\n:::trackr-embed ${a}:::\n\n:::trackr-embed ${b}:::\n\nR121 outro`);
      const dropped = await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const grip = document.querySelector('.cm-embed-slot [data-block-id="${b}"] > .notion-gutter-grip');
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
        const divider = document.querySelector('.cm-embed-slot .notion-col-divider');
        const row = divider?.closest('.notion-row');
        if (!divider || !row) return 'missing';
        const d = divider.getBoundingClientRect();
        const unit = row.getBoundingClientRect().width / 12;
        const x = d.left + d.width / 2;
        const y = d.top + d.height / 2;
        divider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
        await sleep(30);
        window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x + unit * 2, clientY: y }));
        await sleep(60);
        const live = [...row.querySelectorAll(':scope > .notion-col')].map((c) => c.style.flex.split(' ')[0]).join('/');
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
      assert((await waitForEditor(".cd-page-text .page-body-prose .cm-editor")) === true, "the canvas page should show its text editor");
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
      assert(first.board >= first.pane * 0.6, `the diagram keeps at least 60% of the pane: ${JSON.stringify(first)}`);
      assert(first.scrolls, `the long text and backlinks scroll with the page: ${JSON.stringify(first)}`);

      // j from the end of the text goes into the diagram and brings all of it into view.
      await tapKey("i");
      assert((await where()) === "text", "i puts the cursor in the canvas page's text");
      await cdp.eval(`(() => {
        const c = document.querySelector('.cd-page-text .cm-content');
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

    // Runs a command-palette command by its exact label.
    const runPaletteCommand = (label: string) => cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      document.activeElement?.blur?.();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
      let input = null;
      for (let i = 0; i < 30 && !input; i++) { await sleep(100); input = document.querySelector('.cmd-input'); }
      if (!input) return 'no palette';
      input.value = ${JSON.stringify(label)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      const item = Array.from(document.querySelectorAll('.cmd-item')).find((b) => b.querySelector('.cmd-item-label')?.textContent?.trim() === ${JSON.stringify(label)});
      if (!item) return 'no command';
      item.click();
      await sleep(300);
      return 'ran';
    })()`);
    const templatesTitled = async (title: string) =>
      (await listNodes()).filter((n) => n.title === title && String(n.props?._page_template ?? "") === "true");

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
        for (let i = 0; i < 40 && !document.querySelector('.page-header[data-view="collection"] .notion-fullpage-db, .notion-fullpage-db'); i++) await sleep(100);
        return {
          step: 'done',
          options,
          title: document.title.split(' —')[0],
          table: Boolean(document.querySelector('.notion-fullpage-db')),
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

    await test("130. [Templates] A row template is picked from the one template list and makes a row of its collection", async () => {
      const { characterSheetId } = await ensureWorldTemplates();
      await openPage(fixture.pageId);
      assert((await runPaletteCommand("New page from template…")) === "ran", "the palette opens the template picker");
      const made = await newPageFromTemplate(`node_${characterSheetId}`, "T130 Hero");
      assert(made.step === "done", `the template list offers the row template: ${JSON.stringify(made)}`);
      const listed = (made.options ?? []).filter((o) => o.includes("Character Sheet"));
      assert(listed.length === 1 && listed[0].includes("— row of"), `the row template is listed once, as a row: ${JSON.stringify(made.options)}`);
      assert(!(made.options ?? []).some((o) => o.includes("Preset") || o.includes("Blueprint")), `one list of templates: ${JSON.stringify(made.options)}`);
      const row = (await listNodes()).find((n) => n.title === "T130 Hero");
      assert(row, "the page is made");
      assert(row.props?._collection === "e2e_col" && row.parent_id === fixture.pageId, `it is a row of the template's collection: ${JSON.stringify(row)}`);
      assert(row.props?.role === "Hero" && row.body_md.includes("Character bio"), `it takes the template's fields and text: ${JSON.stringify(row)}`);
      assert(!row.props?._page_template && !row.props?._template_collection, `the row is not a template: ${JSON.stringify(row.props)}`);
      assert(made.title === "T130 Hero" || made.peek === "T130 Hero", `the row opens as its collection opens rows: ${JSON.stringify(made)}`);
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
        const fav = sections.find((s) => s.querySelector('.sidebar-heading')?.textContent?.includes('Favorites'));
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

    await test("91. [Login] A server open to other computers asks for an access token before showing the app", async () => {
      const db = `/tmp/trackr-e2e-open-${process.pid}.trackr`;
      removeVault(db);
      const port = extraPort(2);
      const url = `http://127.0.0.1:${port}`;
      const refused = spawnSync(BINARY_PATH, ["serve", db, "--host", "0.0.0.0", "--port", String(port)], { cwd: TRACKR_ROOT, encoding: "utf8" });
      assert(refused.status === 1 && refused.stderr.includes("trackr token new"), `--host without a token should refuse to start: ${refused.stderr}`);
      const token = runCli(["token", "new", db, "--name", "e2e"]);
      const open = extraServer(db, port, ["--host", "0.0.0.0"]);
      try {
        await waitForHttp(`${url}/`);
        assert((await fetch(`${url}/api/v1/meta`)).status === 401, "the API needs a token");
        await cdp.navigate(`${url}/`);
        const state = () => cdp.eval(`({ login: !!document.querySelector('.login-card'), app: !!document.querySelector('.ws-tab, .sidebar'), error: document.querySelector('.login-error')?.textContent ?? '' })`) as Promise<{ login: boolean; app: boolean; error: string }>;
        await until("the login screen shows", state, (s) => s.login && !s.app);
        const typeToken = async (value: string) => {
          await cdp.eval(`(() => {
            const input = document.querySelector('.login-token');
            input.focus();
            const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            set.call(input, ${JSON.stringify(value)});
            input.dispatchEvent(new Event('input', { bubbles: true }));
          })()`);
          await Bun.sleep(100);
          await cdp.eval(`document.querySelector('.login-card button[type=submit]').click()`);
        };
        await typeToken("trk_wrong");
        await until("a wrong token is refused", state, (s) => s.error.includes("not valid"));
        await typeToken(token);
        await until("the right token opens the app", state, (s) => !s.login && s.app);
      } finally {
        open.kill("SIGKILL");
        removeVault(db);
      }
      assert(cdp.errors.filter((e) => !e.includes("401")).length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    await test("92. [Vaults] One server hosts a folder of vaults; each address opens its own vault and their pages stay apart", async () => {
      const dir = `/tmp/trackr-e2e-vaults-${process.pid}`;
      rmSync(dir, { recursive: true, force: true });
      const port = extraPort(3);
      const url = `http://127.0.0.1:${port}`;
      const host = spawn(BINARY_PATH, ["serve", "--vaults", dir, "--port", String(port)], { cwd: TRACKR_ROOT, stdio: "ignore" });
      try {
        await waitForHttp(`${url}/api/v1/meta`);
        const made = await fetch(`${url}/api/v1/vaults`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Work" }) });
        assert(made.status === 201, `creating a vault answers 201, got ${made.status}`);
        const meta = (await (await fetch(`${url}/api/v1/meta`)).json()) as { vaults: { name: string; title: string }[] };
        assert(meta.vaults.map((v) => v.name).join(",") === "personal,work", `vaults: ${JSON.stringify(meta.vaults)}`);
        const nodeIn = async (vault: string, title: string) => {
          const r = await fetch(`${url}/v/${vault}/api/v1/workspaces/1/nodes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, body_md: "" }) });
          assert(r.ok, `create a page in ${vault}: ${r.status}`);
        };
        await nodeIn("work", "S92 Work only");
        await nodeIn("personal", "S92 Personal only");
        const titles = async (vault: string) =>
          JSON.stringify(await (await fetch(`${url}/v/${vault}/api/v1/workspaces/1/nodes`)).json());
        assert(!(await titles("personal")).includes("S92 Work only"), "a work page must not show up in personal");
        assert((await titles("work")).includes("S92 Work only"), "the work page is in work");

        const shown = () => cdp.eval(`({ vault: document.querySelector('.vault-name')?.textContent ?? '', text: document.body.innerText })`) as Promise<{ vault: string; text: string }>;
        await cdp.navigate(`${url}/`);
        await until("/ opens the first vault", shown, (s) => s.vault === "Personal" && s.text.includes("S92 Personal only"));
        await cdp.navigate(`${url}/v/work/`);
        await until("/v/work/ opens Work", shown, (s) => s.vault === "Work" && s.text.includes("S92 Work only") && !s.text.includes("S92 Personal only"));
        await cdp.navigate(`${url}/v/personal/`);
        await until("the address wins over the last session", shown, (s) => s.vault === "Personal");
      } finally {
        host.kill("SIGKILL");
        rmSync(dir, { recursive: true, force: true });
      }
      assert(cdp.errors.filter((e) => !e.includes("401")).length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    await test("93. [Accounts] A vault server with accounts asks members to sign in and keeps others out", async () => {
      const dir = `/tmp/trackr-e2e-accounts-${process.pid}`;
      rmSync(dir, { recursive: true, force: true });
      const port = extraPort(4);
      const url = `http://127.0.0.1:${port}`;
      const addUser = (name: string, password: string, flags: string[]) => {
        const r = spawnSync(BINARY_PATH, ["user", "add", dir, name, ...flags], { cwd: TRACKR_ROOT, encoding: "utf8", env: { ...process.env, TRACKR_PASSWORD: password } });
        if (r.status !== 0) throw new Error(`trackr user add ${name} failed: ${r.stderr}`);
      };
      addUser("ann", "ann-password", ["--admin"]);
      addUser("bob", "bob-password", []);
      const host = spawn(BINARY_PATH, ["serve", "--vaults", dir, "--port", String(port)], { cwd: TRACKR_ROOT, stdio: "ignore" });
      try {
        await waitForHttp(`${url}/api/v1/meta`);
        const signedOut = await fetch(`${url}/v/personal/api/v1/workspaces`);
        assert(signedOut.status === 401, `a vault needs a signed-in member, got ${signedOut.status}`);
        assert(((await signedOut.json()) as { login?: string }).login === "account", "the 401 asks for an account");
        const meta = (await (await fetch(`${url}/api/v1/meta`)).json()) as { accounts: boolean; vaults: unknown[] };
        assert(meta.accounts && meta.vaults.length === 0, `signed out, the server lists no vaults: ${JSON.stringify(meta)}`);

        const login = async (username: string, password: string) =>
          fetch(`${url}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
        assert((await login("bob", "wrong-password")).status === 401, "a wrong password is refused");
        const bob = ((await (await login("bob", "bob-password")).json()) as { token: string }).token;
        const asBob = { Authorization: `Bearer ${bob}` };
        assert((await fetch(`${url}/v/personal/api/v1/workspaces`, { headers: asBob })).status === 403, "bob is not a member yet");
        const ann = ((await (await login("ann", "ann-password")).json()) as { token: string }).token;
        const asAnn = { Authorization: `Bearer ${ann}`, "Content-Type": "application/json" };
        const grant = await fetch(`${url}/api/v1/vaults/personal/members`, { method: "PUT", headers: asAnn, body: JSON.stringify({ username: "bob", role: "editor" }) });
        assert(grant.ok, `the admin adds bob to personal: ${grant.status}`);
        assert((await fetch(`${url}/v/personal/api/v1/workspaces`, { headers: asBob })).ok, "bob opens personal once a member");
        const bobMade = await fetch(`${url}/api/v1/vaults`, { method: "POST", headers: { ...asBob, "Content-Type": "application/json" }, body: JSON.stringify({ name: "Bob Notes" }) });
        assert(bobMade.status === 403, `bob may not create vaults, got ${bobMade.status}`);
        const annMade = await fetch(`${url}/api/v1/vaults`, { method: "POST", headers: asAnn, body: JSON.stringify({ name: "Team" }) });
        assert(annMade.status === 201, `the admin creates a vault, got ${annMade.status}`);
        assert((await fetch(`${url}/v/team/api/v1/workspaces`, { headers: asBob })).status === 403, "bob cannot open the new vault");

        const state = () =>
          cdp.eval(`({ login: !!document.querySelector('.login-username'), vault: document.querySelector('.vault-name')?.textContent ?? '', error: document.querySelector('.login-error')?.textContent ?? '' })`) as Promise<{ login: boolean; vault: string; error: string }>;
        await cdp.navigate(`${url}/v/personal/`);
        await until("the sign-in form shows", state, (s) => s.login);
        const signIn = async (username: string, password: string) => {
          await cdp.eval(`(() => {
            const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            for (const [sel, value] of [['.login-username', ${JSON.stringify(username)}], ['.login-password', ${JSON.stringify(password)}]]) {
              const input = document.querySelector(sel);
              set.call(input, value);
              input.dispatchEvent(new Event('input', { bubbles: true }));
            }
          })()`);
          await Bun.sleep(100);
          await cdp.eval(`document.querySelector('.login-card button[type=submit]').click()`);
        };
        await signIn("bob", "nope-nope-nope");
        await until("a wrong password shows an error", state, (s) => s.error.includes("wrong username or password"));
        await signIn("bob", "bob-password");
        await until("bob's sign-in opens the vault", state, (s) => !s.login && s.vault === "Personal");
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("the menu offers sign out", () => cdp.eval(`document.querySelector('.vault-sign-out')?.textContent ?? ''`) as Promise<string>, (t) => t.includes("bob"));
        await cdp.eval(`document.querySelector('.vault-sign-out').click()`);
        await until("signing out shows the form again", state, (s) => s.login);
      } finally {
        host.kill("SIGKILL");
        rmSync(dir, { recursive: true, force: true });
      }
      assert(cdp.errors.filter((e) => !e.includes("401") && !e.includes("403")).length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    // Switcher helpers: fill inputs the way typing does, read state safely
    // across page loads, and save screenshots when E2E_SHOTS names a folder.
    const fill = async (pairs: [string, string][]) => {
      await cdp.eval(`(() => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        for (const [sel, value] of ${JSON.stringify(pairs)}) {
          const input = document.querySelector(sel);
          set.call(input, value);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      })()`);
      await Bun.sleep(150);
    };
    const safeEval = async <T,>(expr: string, fallback: T): Promise<T> => {
      try {
        return ((await cdp.eval(expr)) as T) ?? fallback;
      } catch {
        return fallback;
      }
    };
    const shot = async (name: string) => {
      const dir = process.env.E2E_SHOTS;
      if (!dir) return;
      await Bun.sleep(250);
      const r = await cdp.send("Page.captureScreenshot", { format: "png" });
      await Bun.write(join(dir, `${name}.png`), Buffer.from(r.data, "base64"));
    };
    const addAccount = (dir: string, name: string, password: string, flags: string[]) => {
      const r = spawnSync(BINARY_PATH, ["user", "add", dir, name, ...flags], { cwd: TRACKR_ROOT, encoding: "utf8", env: { ...process.env, TRACKR_PASSWORD: password } });
      if (r.status !== 0) throw new Error(`trackr user add ${name} failed: ${r.stderr}`);
    };
    const vaultShown = () =>
      safeEval(`({ href: location.href, vault: document.querySelector('.vault-name')?.textContent ?? '', login: !!document.querySelector('.login-card') })`, { href: "", vault: "", login: false });
    const groupState = (origin: string) =>
      safeEval(
        `(() => {
          const g = document.querySelector('.vault-server-group[data-server=${JSON.stringify(origin)}]');
          if (!g) return null;
          return {
            label: g.querySelector('.vault-server-heading-label')?.textContent ?? '',
            user: g.querySelector('.vault-server-user')?.textContent ?? '',
            signIn: !!g.querySelector('.vault-sign-in'),
            vaults: Array.from(g.querySelectorAll('.vault-row')).map((r) => r.dataset.vault + (r.classList.contains('active') ? '*' : '') + Array.from(r.querySelectorAll('.vault-mark')).map((m) => ':' + m.className.replace('vault-mark ', '')).join('')),
            newVault: !!g.querySelector('.vault-new'),
          };
        })()`,
        null as null | { label: string; user: string; signIn: boolean; vaults: string[]; newVault: boolean },
      );
    const clickIn = (origin: string, sel: string) =>
      cdp.eval(`document.querySelector('.vault-server-group[data-server=${JSON.stringify(origin)}] ${sel}').click()`);

    await test("136. [Switcher] Add a server, sign in there, switch to its vault with the token handed over in the fragment, and make a new vault", async () => {
      const dirA = `/tmp/trackr-e2e-switch-a-${process.pid}`;
      const dirB = `/tmp/trackr-e2e-switch-b-${process.pid}`;
      for (const d of [dirA, dirB]) rmSync(d, { recursive: true, force: true });
      const portA = extraPort(0);
      const portB = extraPort(1);
      const urlA = `http://127.0.0.1:${portA}`;
      // Another host name, so the two servers' cookies stay apart as they would on two machines.
      // (Both are on this computer, so neither marks its vaults online; unit tests cover that.)
      const urlB = `http://localhost:${portB}`;
      addAccount(dirB, "ann", "ann-password", ["--admin"]);
      const hostA = spawn(BINARY_PATH, ["serve", "--vaults", dirA, "--port", String(portA)], { cwd: TRACKR_ROOT, stdio: "ignore" });
      const hostB = spawn(BINARY_PATH, ["serve", "--vaults", dirB, "--port", String(portB)], { cwd: TRACKR_ROOT, stdio: "ignore" });
      try {
        await waitForHttp(`${urlA}/api/v1/meta`);
        await waitForHttp(`${urlB}/api/v1/meta`);

        // CORS for a page on an origin the server doesn't trust: bearer calls only.
        const foreign = "https://elsewhere.example";
        const plain = await fetch(`${urlB}/api/v1/vaults`, { headers: { Origin: foreign } });
        assert(!plain.headers.get("access-control-allow-origin"), "no token, no CORS");
        const badPreflight = await fetch(`${urlB}/v/personal/api/v1/workspaces`, { method: "OPTIONS", headers: { Origin: foreign, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "content-type" } });
        assert(badPreflight.status === 403 && !badPreflight.headers.get("access-control-allow-origin"), `a preflight without authorization is refused: ${badPreflight.status}`);
        const preflight = await fetch(`${urlB}/v/personal/api/v1/workspaces`, { method: "OPTIONS", headers: { Origin: foreign, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization" } });
        assert(preflight.status === 204 && preflight.headers.get("access-control-allow-origin") === foreign, `the preflight for a bearer call passes: ${preflight.status}`);
        assert((preflight.headers.get("access-control-allow-headers") ?? "").includes("Authorization"), "the preflight allows Authorization");
        const login = await fetch(`${urlB}/api/v1/auth/login`, { method: "POST", headers: { Origin: foreign, "Content-Type": "application/json" }, body: JSON.stringify({ username: "ann", password: "ann-password" }) });
        assert(login.ok && login.headers.get("access-control-allow-origin") === foreign, "signing in works from another origin");
        const annToken = ((await login.json()) as { token: string }).token;
        const withToken = await fetch(`${urlB}/api/v1/vaults`, { headers: { Origin: foreign, Authorization: `Bearer ${annToken}` } });
        assert(withToken.ok && withToken.headers.get("access-control-allow-origin") === foreign, "a bearer call is allowed");
        for (const r of [plain, preflight, login, withToken]) {
          assert(!r.headers.get("access-control-allow-credentials"), "credentials are never allowed");
        }
        const viaCookie = (await (await fetch(`${urlB}/api/v1/meta`, { headers: { Origin: foreign, Cookie: `trackr_session=${annToken}` } })).json()) as { user: unknown };
        assert(viaCookie.user === null, "a foreign origin is never signed in by cookie");
        const adoptForeign = await fetch(`${urlB}/api/v1/auth/session`, { method: "POST", headers: { Origin: foreign, Authorization: `Bearer ${annToken}` } });
        assert(adoptForeign.status === 403, `only the server's own page adopts a session: ${adoptForeign.status}`);

        // This computer: the local server's vaults.
        await cdp.navigate(`${urlA}/v/personal/`);
        await until("the local vault opens", vaultShown, (s) => s.vault === "Personal");
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("this computer lists its vault", () => groupState(urlA), (g) => g?.label === "This computer" && g.vaults.join() === "personal*" && g.newVault);
        await shot("switcher-1-this-computer");

        // + Add server, then sign in there.
        await cdp.eval(`document.querySelector('.vault-add-server').click()`);
        await Bun.sleep(150);
        await fill([[".vault-add-server-url", urlB]]);
        await cdp.eval(`document.querySelector('.vault-add-server-form button[type=submit]').click()`);
        await until("the new server asks to sign in", () => groupState(urlB), (g) => !!g && g.signIn && g.vaults.length === 0);
        await clickIn(urlB, ".vault-sign-in");
        await Bun.sleep(150);
        await fill([[".vault-sign-in-user", "ann"], [".vault-sign-in-password", "wrong-password"]]);
        await clickIn(urlB, ".vault-sign-in-form button[type=submit]");
        await until("a wrong password shows inline", () => safeEval(`document.querySelector('.vault-server-group[data-server=${JSON.stringify(urlB)}] .login-error')?.textContent ?? ''`, ""), (t) => t.includes("wrong username or password"));
        await fill([[".vault-sign-in-password", "ann-password"]]);
        await shot("switcher-2-sign-in");
        await clickIn(urlB, ".vault-sign-in-form button[type=submit]");
        await until("signed in, the server lists its vaults", () => groupState(urlB), (g) => g?.user === "ann" && g.vaults.join() === "personal" && g.newVault);
        await shot("switcher-3-two-servers");
        const stored = await safeEval(`JSON.parse(localStorage.getItem('trackr.serverTokens.v1') || '{}')`, {} as Record<string, string>);
        assert((stored[urlB] ?? "").startsWith("trs_"), `the token is kept by server URL: ${JSON.stringify(Object.keys(stored))}`);

        // Switch to the other server's vault: the token rides in the fragment and is stripped.
        await clickIn(urlB, ".vault-row[data-vault=personal]");
        const landed = await until("the other server's vault opens", vaultShown, (s) => s.href.startsWith(urlB) && s.vault === "Personal" && !s.login);
        assert(landed.href === `${urlB}/v/personal/`, `the token is gone from the address: ${landed.href}`);
        const there = await safeEval(`fetch('/api/v1/meta').then((r) => r.json()).then((m) => m.user?.username ?? '')`, "");
        assert(there === "ann", `the handoff signed this page in: ${there}`);
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("there, the server is its own group", () => groupState(urlB), (g) => g?.user === "ann" && g.vaults.join() === "personal*");
        await shot("switcher-4-on-the-server");

        // Back home, + New vault on the other server opens it there.
        await cdp.navigate(`${urlA}/v/personal/`);
        await until("back on this computer", vaultShown, (s) => s.vault === "Personal" && s.href.startsWith(urlA));
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("the other server is still signed in", () => groupState(urlB), (g) => g?.user === "ann" && g.newVault);
        // Admin sees a single Admin… button on the remote server card even while viewing a local vault,
        // and can open the admin modal + My Account (MCP API keys) directly for urlB.
        await until("Admin… shows on remote card from local vault", () => safeEval(`!!document.querySelector('.vault-server-group[data-server=${JSON.stringify(urlB)}] .vault-admin')`, false), (v) => v);
        await clickIn(urlB, ".vault-admin");
        await until("admin modal opens for urlB", () => safeEval(`({ ok: !!document.querySelector('.accounts-modal'), tab: !!document.querySelector('.accounts-tabs [data-tab=account]') })`, { ok: false, tab: false }), (v) => v.ok && v.tab);
        await cdp.eval(`document.querySelector('.accounts-tabs [data-tab=account]').click()`);
        await until("My Account tab renders MCP key form", () => safeEval(`!!document.querySelector('.accounts-add-key')`, false), (v) => v);
        await fill([[".accounts-key-name", "e2e-mcp"]]);
        await cdp.eval(`document.querySelector('.accounts-create-key-btn').click()`);
        await until("API key created and shown once", () => safeEval(`document.querySelector('.accounts-key-value')?.textContent ?? ''`, ""), (k) => k.startsWith("tka_"));
        await cdp.eval(`document.querySelector('tr[data-key="e2e-mcp"] .accounts-revoke-key').click()`);
        await until("API key revoked", () => safeEval(`!document.querySelector('tr[data-key="e2e-mcp"]')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.accounts-modal .icon-btn').click()`);
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("switcher re-opens with urlB", () => groupState(urlB), (g) => g?.user === "ann" && g.newVault);
        await clickIn(urlB, ".vault-new");
        await Bun.sleep(150);
        await fill([[".vault-new-name", "S136 Team"]]);
        await shot("switcher-5-new-vault");
        await clickIn(urlB, ".vault-new-form button[type=submit]");
        const made = await until("the new vault opens on its server", vaultShown, (s) => s.href.startsWith(urlB) && s.vault === "S136 Team" && !s.login);
        assert(made.href === `${urlB}/v/s136-team/`, `the new vault's address: ${made.href}`);
        const listed = (await (await fetch(`${urlB}/api/v1/vaults`, { headers: { Authorization: `Bearer ${annToken}` } })).json()) as { vaults: { name: string; title: string; role: string }[] };
        assert(listed.vaults.some((v) => v.name === "s136-team" && v.role === "owner"), `ann owns the new vault: ${JSON.stringify(listed)}`);

        // Rename the active vault right from the vault switcher and verify it persists.
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("the new vault shows its rename button", () => safeEval(`!!document.querySelector('.vault-row[data-vault="s136-team"]')?.closest('.vault-row-wrap')?.querySelector('.vault-rename')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.vault-row[data-vault="s136-team"]').closest('.vault-row-wrap').querySelector('.vault-rename').click()`);
        await Bun.sleep(100);
        await fill([[".vault-rename-input", "S136 Core"]]);
        await cdp.eval(`document.querySelector('.vault-rename-form button[type=submit]').click()`);
        await until("the switcher and sidebar footer update immediately", () => safeEval(`({ footer: document.querySelector('.vault-name')?.textContent ?? '', row: document.querySelector('.vault-row[data-vault="s136-team"] .tree-label')?.textContent ?? '' })`, { footer: "", row: "" }), (v) => v.footer === "S136 Core" && v.row === "S136 Core");
        const renamed = (await (await fetch(`${urlB}/api/v1/vaults`, { headers: { Authorization: `Bearer ${annToken}` } })).json()) as { vaults: { name: string; title: string }[] };
        assert(renamed.vaults.some((v) => v.name === "s136-team" && v.title === "S136 Core"), `server persisted vault rename: ${JSON.stringify(renamed)}`);

        // Download a WAL-safe .trackr snapshot and verify SQLite magic header.
        const dlRes = await fetch(`${urlB}/api/v1/vaults/s136-team/download`, { headers: { Authorization: `Bearer ${annToken}` } });
        assert(dlRes.status === 200, `vault download returns 200: ${dlRes.status}`);
        const dlBytes = new Uint8Array(await dlRes.arrayBuffer());
        const magic = new TextDecoder().decode(dlBytes.slice(0, 15));
        assert(magic === "SQLite format 3", `downloaded snapshot is valid SQLite DB: ${magic}`);

        // Archive the secondary vault safely into .removed/.
        const archRes = await fetch(`${urlB}/api/v1/vaults/s136-team`, { method: "DELETE", headers: { Authorization: `Bearer ${annToken}` } });
        assert(archRes.status === 200, `archive vault returns 200: ${archRes.status}`);
        const afterArch = (await (await fetch(`${urlB}/api/v1/vaults`, { headers: { Authorization: `Bearer ${annToken}` } })).json()) as { vaults: { name: string }[] };
        assert(!afterArch.vaults.some((v) => v.name === "s136-team"), `archived vault removed from active list: ${JSON.stringify(afterArch)}`);
      } finally {
        hostA.kill("SIGKILL");
        hostB.kill("SIGKILL");
        for (const d of [dirA, dirB]) rmSync(d, { recursive: true, force: true });
      }
      assert(cdp.errors.filter((e) => !e.includes("401") && !e.includes("403")).length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    await test("137. [Accounts] The admin's users table adds an account, the members list gives it a role, and the member then sees the vault", async () => {
      const dir = `/tmp/trackr-e2e-admin-${process.pid}`;
      rmSync(dir, { recursive: true, force: true });
      const port = extraPort(2);
      const url = `http://127.0.0.1:${port}`;
      addAccount(dir, "ann", "ann-password", ["--admin"]);
      const host = spawn(BINARY_PATH, ["serve", "--vaults", dir, "--port", String(port)], { cwd: TRACKR_ROOT, stdio: "ignore" });
      const signInPage = async (username: string, password: string) => {
        await until("the sign-in form shows", vaultShown, (s) => s.login);
        await fill([[".login-username", username], [".login-password", password]]);
        await cdp.eval(`document.querySelector('.login-card button[type=submit]').click()`);
        await until(`${username} opens the vault`, vaultShown, (s) => !s.login && s.vault === "Personal");
      };
      const rows = (sel: string) => safeEval(`Array.from(document.querySelectorAll('${sel}')).map((r) => r.dataset.user ?? (r.dataset.member + ':' + r.querySelector('.accounts-role').value))`, [] as string[]);
      try {
        await waitForHttp(`${url}/api/v1/meta`);
        await cdp.navigate(`${url}/v/personal/`);
        await signInPage("ann", "ann-password");
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("an admin gets the single Admin… button", () => safeEval(`[!!document.querySelector('.vault-admin'), !!document.querySelector('.vault-users'), !!document.querySelector('.vault-members')]`, [false, true, true]), (v) => v[0] && !v[1] && !v[2]);
        await cdp.eval(`document.querySelector('.vault-admin').click()`);
        await until("Users tab shows in admin modal", () => safeEval(`!!document.querySelector('.accounts-tabs [data-tab=users]')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.accounts-tabs [data-tab=users]').click()`);
        await until("the users table lists ann", () => rows(".accounts-table tr[data-user]"), (r) => r.join() === "ann");

        await fill([[".accounts-new-name", "cy"], [".accounts-new-password", "cy-password"]]);
        await cdp.eval(`document.querySelector('.accounts-add-user button[type=submit]').click()`);
        await until("cy is added", () => rows(".accounts-table tr[data-user]"), (r) => r.join() === "ann,cy");
        await cdp.eval(`document.querySelector('tr[data-user=cy] .flag-can_create_vaults').click()`);
        await until("cy may now create vaults", async () => ((await (await fetch(`${url}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "cy", password: "cy-password" }) })).json()) as { user: { can_create_vaults: boolean } }).user.can_create_vaults, (v) => v === true);
        await shot("accounts-1-users");

        await cdp.eval(`document.querySelector('.accounts-tabs [data-tab=members]').click()`);
        await until("the members tab shows", () => safeEval(`!!document.querySelector('.accounts-add-member')`, false), (v) => v);
        await fill([[".accounts-member-name", "cy"]]);
        await cdp.eval(`(() => { const s = document.querySelector('.accounts-member-role'); s.value = 'viewer'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await Bun.sleep(150);
        await cdp.eval(`document.querySelector('.accounts-add-member button[type=submit]').click()`);
        await until("cy is a viewer of Personal", () => rows(".accounts-table tr[data-member]"), (r) => r.join() === "cy:viewer");
        await shot("accounts-2-members");

        // A viewer reads but can't change the vault.
        const cy = ((await (await fetch(`${url}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "cy", password: "cy-password" }) })).json()) as { token: string }).token;
        const asCy = { Authorization: `Bearer ${cy}`, "Content-Type": "application/json" };
        assert((await fetch(`${url}/v/personal/api/v1/workspaces/1/nodes`, { headers: asCy })).ok, "a viewer reads");
        const write = await fetch(`${url}/v/personal/api/v1/workspaces/1/nodes`, { method: "POST", headers: asCy, body: JSON.stringify({ title: "S137 nope" }) });
        assert(write.status === 403, `a viewer can't write: ${write.status}`);

        // The role select makes cy an editor.
        await cdp.eval(`(() => { const s = document.querySelector('tr[data-member=cy] .accounts-role'); s.value = 'editor'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await until("cy is an editor", () => rows(".accounts-table tr[data-member]"), (r) => r.join() === "cy:editor");
        const wrote = await fetch(`${url}/v/personal/api/v1/workspaces/1/nodes`, { method: "POST", headers: asCy, body: JSON.stringify({ title: "S137 by cy" }) });
        assert(wrote.ok, `an editor writes: ${wrote.status}`);
        await cdp.eval(`document.querySelector('.accounts-modal .icon-btn').click()`);

        // Signed in as cy, the switcher shows the vault.
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("sign out shows", () => safeEval(`!!document.querySelector('.vault-sign-out')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.vault-sign-out').click()`);
        await signInPage("cy", "cy-password");
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("cy sees Personal, and no admin links", () => safeEval(`[document.querySelector('.vault-row[data-vault=personal]')?.textContent ?? '', !!document.querySelector('.vault-admin'), !!document.querySelector('.vault-server-user')]`, ["", true, false] as [string, boolean, boolean]), (v) => v[0].includes("Personal") && !v[1] && v[2]);
        await cdp.eval(`document.querySelector('.vault-sign-out').click()`);
        await until("signed out again", vaultShown, (s) => s.login);

        // Invite code registration + open self-registration toggle.
        await signInPage("ann", "ann-password");
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("Admin link shows for ann", () => safeEval(`!!document.querySelector('.vault-admin')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.vault-admin').click()`);
        await until("Signup & Invites tab shows", () => safeEval(`!!document.querySelector('.accounts-tabs [data-tab=invites]')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.accounts-tabs [data-tab=invites]').click()`);
        await until("invite form shows", () => safeEval(`!!document.querySelector('.accounts-add-invite')`, false), (v) => v);
        await cdp.eval(`(() => { const s = document.querySelector('.accounts-invite-vault'); s.value = 'personal'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await cdp.eval(`document.querySelector('.accounts-create-invite-btn').click()`);
        const invCode = await until("invite code appears", () => safeEval(`document.querySelector('.accounts-invite-code')?.textContent?.trim() ?? ''`, ""), (c) => c.length === 10);
        await cdp.eval(`document.querySelector('.accounts-modal .icon-btn').click()`);
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("sign out shows again", () => safeEval(`!!document.querySelector('.vault-sign-out')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.vault-sign-out').click()`);
        await until("back on login screen", vaultShown, (s) => s.login);

        // Visiting /#invite=<code> pre-fills the code and switches to Create account.
        await cdp.navigate(`${url}/#invite=${invCode}`);
        await until("register form pre-filled from invite link", () => safeEval(`document.querySelector('.login-invite')?.value ?? ''`, ""), (v) => v === invCode);
        await fill([[".login-username", "dan"], [".login-password", "dan-password"]]);
        await cdp.eval(`document.querySelector('.login-card button[type=submit]').click()`);
        await until("dan registers and opens Personal", vaultShown, (s) => s.vault === "Personal" && !s.login);
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("dan is signed in", () => safeEval(`document.querySelector('.vault-server-user')?.textContent ?? ''`, ""), (u) => u === "dan");
        await cdp.eval(`document.querySelector('.vault-sign-out').click()`);
        await until("dan signed out", vaultShown, (s) => s.login);

        // Open self-registration: admin toggles it on; eva creates an account and gets her own private vault.
        await signInPage("ann", "ann-password");
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("Admin link shows for toggle", () => safeEval(`!!document.querySelector('.vault-admin')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.vault-admin').click()`);
        await until("invites tab ready", () => safeEval(`!!document.querySelector('.accounts-tabs [data-tab=invites]')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.accounts-tabs [data-tab=invites]').click()`);
        await until("open signup toggle renders", () => safeEval(`!!document.querySelector('.accounts-allow-signup')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.accounts-allow-signup').click()`);
        await until("open signup toggle enabled", () => safeEval(`!!document.querySelector('.accounts-allow-signup')?.checked`, false), (v) => v);
        await cdp.eval(`document.querySelector('.accounts-modal .icon-btn').click()`);
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("sign out shows before eva", () => safeEval(`!!document.querySelector('.vault-sign-out')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.vault-sign-out').click()`);
        await until("login shows Create account tab", () => safeEval(`!!document.querySelector('.login-tab-register')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.login-tab-register').click()`);
        await Bun.sleep(100);
        await fill([[".login-username", "eva"], [".login-password", "eva-password"]]);
        await cdp.eval(`document.querySelector('.login-card button[type=submit]').click()`);
        const evaLanded = await until("eva lands in her own personal vault", vaultShown, (s) => s.vault === "Personal" && s.href.includes("/v/eva/") && !s.login);
        assert(evaLanded.href.endsWith("/v/eva/"), `eva got her own vault: ${evaLanded.href}`);
        const evaDenied = await fetch(`${url}/v/personal/api/v1/workspaces/1/nodes`, {
          headers: { Authorization: `Bearer ${((await (await fetch(`${url}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "eva", password: "eva-password" }) })).json()) as { token: string }).token}` },
        });
        assert(evaDenied.status === 403, `eva cannot access ann's private vault: ${evaDenied.status}`);

        // Active sessions management: eva logs in twice, lists sessions, and signs out other sessions.
        const evaLogin1 = (await (await fetch(`${url}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "eva", password: "eva-password" }) })).json()) as { token: string };
        const evaLogin2 = (await (await fetch(`${url}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "eva", password: "eva-password" }) })).json()) as { token: string };
        const sessBefore = (await (await fetch(`${url}/api/v1/auth/sessions`, { headers: { Authorization: `Bearer ${evaLogin2.token}` } })).json()) as { sessions: { id: string; current: boolean }[] };
        assert(sessBefore.sessions.length >= 2 && sessBefore.sessions.some((s) => s.current), `sessions listed with current marked: ${JSON.stringify(sessBefore)}`);
        const revokeOthers = await fetch(`${url}/api/v1/auth/sessions`, { method: "DELETE", headers: { Authorization: `Bearer ${evaLogin2.token}` } });
        assert(revokeOthers.status === 200, `sign out other sessions returns 200: ${revokeOthers.status}`);
        const sessAfter = (await (await fetch(`${url}/api/v1/auth/sessions`, { headers: { Authorization: `Bearer ${evaLogin2.token}` } })).json()) as { sessions: { id: string; current: boolean }[] };
        assert(sessAfter.sessions.length === 1 && sessAfter.sessions[0].current, `only current session remains: ${JSON.stringify(sessAfter)}`);
        const oldCheck = await fetch(`${url}/api/v1/auth/sessions`, { headers: { Authorization: `Bearer ${evaLogin1.token}` } });
        assert(oldCheck.status === 401, `revoked session is unauthorized: ${oldCheck.status}`);
      } finally {
        host.kill("SIGKILL");
        rmSync(dir, { recursive: true, force: true });
      }
      assert(cdp.errors.filter((e) => !e.includes("401") && !e.includes("403")).length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    await test("138. [Copies] Keep an offline copy of another server's vault on this computer, sync it both ways, a viewer's copy only reads, remove copies, and one server list in Settings", async () => {
      const dirR = `/tmp/trackr-e2e-copies-remote-${process.pid}`;
      const dirL = `/tmp/trackr-e2e-copies-local-${process.pid}`;
      for (const d of [dirR, dirL]) rmSync(d, { recursive: true, force: true });
      const portR = extraPort(3);
      const portL = extraPort(4);
      // The remote server by another host name, so the two servers' cookies stay apart.
      const urlR = `http://localhost:${portR}`;
      const urlL = `http://127.0.0.1:${portL}`;
      addAccount(dirR, "ann", "ann-password", ["--admin"]);
      addAccount(dirR, "cy", "cy-password", []);
      const remote = spawn(BINARY_PATH, ["serve", "--vaults", dirR, "--port", String(portR)], { cwd: TRACKR_ROOT, stdio: "ignore" });
      const local = spawn(BINARY_PATH, ["serve", "--vaults", dirL, "--port", String(portL)], { cwd: TRACKR_ROOT, stdio: "ignore" });
      const signIn = async (username: string) =>
        ((await (await fetch(`${urlR}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password: `${username}-password` }) })).json()) as { token: string }).token;
      const titles = async (base: string, token = "") =>
        ((await (await fetch(`${base}/api/v1/workspaces/1/nodes`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })).json()) as { nodes: { title: string }[] }).nodes.map((n) => n.title);
      const copyRows = () =>
        safeEval(`Array.from(document.querySelectorAll('.vault-server-group[data-server=${JSON.stringify(urlL)}] .vault-row')).map((r) => r.dataset.vault + '|' + (r.querySelector('.vault-row-sub')?.textContent ?? ''))`, [] as string[]);
      try {
        await waitForHttp(`${urlR}/api/v1/meta`);
        await waitForHttp(`${urlL}/api/v1/meta`);
        const ann = await signIn("ann");
        const asAnn = { Authorization: `Bearer ${ann}`, "Content-Type": "application/json" };
        assert((await fetch(`${urlR}/api/v1/vaults`, { method: "POST", headers: asAnn, body: JSON.stringify({ name: "Team" }) })).ok, "ann makes Team");
        assert((await fetch(`${urlR}/api/v1/vaults/team/members`, { method: "PUT", headers: asAnn, body: JSON.stringify({ username: "cy", role: "viewer" }) })).ok, "cy views Team");

        // Only this computer's own page may make copies.
        const foreign = await fetch(`${urlL}/api/v1/copies`, { method: "POST", headers: { Origin: "https://elsewhere.example", Authorization: "Bearer x", "Content-Type": "application/json" }, body: JSON.stringify({ url: `${urlR}/v/personal`, token: ann }) });
        assert(foreign.status === 403 && !foreign.headers.get("access-control-allow-origin"), `another origin can't make a copy: ${foreign.status}`);

        // From the local server's switcher: sign in to the remote one and keep a copy.
        await cdp.navigate(`${urlL}/v/personal/`);
        await until("the local vault opens", vaultShown, (s) => s.vault === "Personal");
        await cdp.eval(`localStorage.setItem('trackr.vaults.v1', JSON.stringify([{ label: 'remote', url: ${JSON.stringify(urlR)} }]))`);
        await cdp.navigate(`${urlL}/v/personal/`);
        await until("the local vault opens again", vaultShown, (s) => s.vault === "Personal");
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("the remote server asks to sign in", () => groupState(urlR), (g) => !!g && g.signIn);
        await clickIn(urlR, ".vault-sign-in");
        await Bun.sleep(150);
        await fill([[".vault-sign-in-user", "ann"], [".vault-sign-in-password", "ann-password"]]);
        await clickIn(urlR, ".vault-sign-in-form button[type=submit]");
        await until("signed in, its vaults offer offline copies", () => safeEval(`document.querySelectorAll('.vault-server-group[data-server=${JSON.stringify(urlR)}] .vault-keep-copy').length`, 0), (n) => n === 2);
        await shot("copies-1-keep-offline-copy");
        await cdp.eval(`(() => { const g = document.querySelector('.vault-server-group[data-server=${JSON.stringify(urlR)}]'); const row = g.querySelector('.vault-row[data-vault=personal]').closest('.vault-row-wrap'); row.querySelector('.vault-keep-copy').click(); })()`);
        const rows = await until("the copy is listed under This computer", copyRows, (r) => r.some((x) => x.startsWith("personal-2|") && x.includes(`from localhost:${portR}`)));
        assert(rows.some((x) => x.startsWith("personal|")), `the local vault is still there: ${JSON.stringify(rows)}`);
        await until("the copy syncs", copyRows, (r) => r.some((x) => x.startsWith("personal-2|") && x.endsWith("Synced")), 20000);
        await until("the remote row shows the copy and offers no second one", () => groupState(urlR), (g) => !!g && g.vaults.some((v) => v.startsWith("personal") && v.includes(":offline")));
        await shot("copies-2-copy-under-this-computer");

        // Opening the remote vault opens the copy here.
        await clickIn(urlR, ".vault-row[data-vault=personal]");
        await until("the local copy opens", vaultShown, (s) => s.href === `${urlL}/v/personal-2/` && s.vault === "Personal");
        await until("the footer says this computer and synced", () => safeEval(`document.querySelector('.vault-url')?.textContent ?? ''`, ""), (t) => t.includes("This computer") && t.includes("⇅ Synced"));

        // Edit on the copy, see it on the remote; edit on the remote, see it on the copy.
        const copyApi = `${urlL}/v/personal-2`;
        assert((await fetch(`${copyApi}/api/v1/workspaces/1/nodes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "S138 from the copy" }) })).ok, "the copy takes an edit");
        await until("the edit reaches the remote", () => titles(`${urlR}/v/personal`, ann), (t) => t.includes("S138 from the copy"), 20000);
        assert((await fetch(`${urlR}/v/personal/api/v1/workspaces/1/nodes`, { method: "POST", headers: asAnn, body: JSON.stringify({ title: "S138 from the remote" }) })).ok, "the remote takes an edit");
        await until("the remote edit reaches the copy", () => titles(copyApi), (t) => t.includes("S138 from the remote"), 20000);
        await cdp.navigate(`${urlL}/v/personal-2/`);
        await until("the copy's sidebar shows it", () => safeEval(`Array.from(document.querySelectorAll('.sidebar .tree-label')).map((e) => e.textContent)`, [] as string[]), (t) => t.includes("S138 from the remote"), 20000);

        // A viewer's copy: receives, never sends, and the app is view only.
        const cy = await signIn("cy");
        const made = await fetch(`${urlL}/api/v1/copies`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: `${urlR}/v/team`, token: cy, title: "Team" }) });
        assert(made.status === 201, `cy keeps a copy of Team: ${made.status}`);
        assert(((await made.json()) as { access: string }).access === "viewer", "the copy knows it only views");
        const refused = await fetch(`${urlL}/v/team/api/v1/workspaces/1/nodes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "S138 nope" }) });
        assert(refused.status === 403 && ((await refused.json()) as { view_only?: boolean }).view_only === true, `a viewer's copy refuses changes: ${refused.status}`);
        assert((await fetch(`${urlR}/v/team/api/v1/workspaces/1/nodes`, { method: "POST", headers: asAnn, body: JSON.stringify({ title: "S138 team note" }) })).ok, "ann writes in Team");
        await until("the viewer's copy still receives", () => titles(`${urlL}/v/team`), (t) => t.includes("S138 team note"), 20000);
        await cdp.navigate(`${urlL}/v/team/`);
        await until("the viewer copy opens view only", () => safeEval(`({ vault: document.querySelector('.vault-name')?.textContent ?? '', badge: document.querySelector('.vault-view-only')?.textContent ?? '', shell: document.querySelector('.shell')?.classList.contains('view-only') ?? false, newPage: !!document.querySelector('.sidebar-heading .icon-btn[title="New page"]')?.offsetParent })`, { vault: "", badge: "", shell: false, newPage: true }), (v) => v.vault === "Team" && v.badge === "View only" && v.shell && !v.newPage);
        await until("its pages are listed", () => safeEval(`Array.from(document.querySelectorAll('.sidebar [data-sidebar-node-id]')).map((e) => e.textContent ?? '').join('|')`, ""), (t) => t.includes("S138 team note"));
        await cdp.eval(`document.querySelector('.sidebar [data-sidebar-node-id]').click()`);
        await until("the page's text is read only", () => safeEval(`document.querySelector('.cm-content')?.getAttribute('contenteditable') ?? ''`, ""), (v) => v === "false");
        assert(await safeEval(`document.querySelector('.page-title-input')?.readOnly ?? false`, false), "the title is read only");
        // Renaming doesn't start; pinning and the sidebar order are vault
        // settings, so their controls go the way of the other edit controls.
        const treeItem = `document.querySelector('.sidebar [data-sidebar-node-id][title^="Click to open"]')`;
        await cdp.eval(`${treeItem}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
        await Bun.sleep(200);
        assert(!(await safeEval(`!!document.querySelector('.tree-rename-input')`, true)), "a viewer can't rename in the sidebar");
        const pinControls = () =>
          safeEval(
            `({ header: !!document.querySelector('.page-pin-btn'), stars: Array.from(document.querySelectorAll('.sidebar .tree-action')).filter((e) => /Pin|Unpin/.test(e.title) && e.offsetParent).length, drag: Array.from(document.querySelectorAll('.sidebar [data-sidebar-node-id]')).filter((e) => e.getAttribute('draggable') === 'true').length, favorites: document.querySelector('.sidebar')?.textContent?.includes('Favorites') ?? false })`,
            { header: true, stars: 1, drag: 1, favorites: true },
          );
        const noPin = await pinControls();
        assert(!noPin.header && noPin.stars === 0 && noPin.drag === 0 && !noPin.favorites, `no pin or reorder controls: ${JSON.stringify(noPin)}`);
        await cdp.eval(`${treeItem}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 120 }))`);
        await until("the page menu has no edit items", () => safeEval(`({ menu: !!document.querySelector('.page-context-menu'), pin: !!document.querySelector('.page-ctx-pin'), del: !!document.querySelector('.page-ctx-delete'), move: !!document.querySelector('.page-ctx-move') })`, { menu: false, pin: true, del: true, move: true }), (v) => v.menu && !v.pin && !v.del && !v.move);
        await cdp.eval(`document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
        await Bun.sleep(150);
        // The pin key still asks; the refusal is one view-only toast, not a
        // raw error, and the page doesn't stay pinned.
        await cdp.eval(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', bubbles: true, cancelable: true }))`);
        await until("the refusal is one view-only toast", () => safeEval(`({ toast: document.querySelector('.toast-pill')?.textContent ?? '', banner: document.querySelector('.error-banner')?.textContent ?? '' })`, { toast: "", banner: "" }), (v) => v.toast.includes("This vault is view only") && !v.banner);
        await until("the refused pin is rolled back", pinControls, (v) => !v.favorites && !v.header);
        await shot("copies-3-viewer-copy-view-only");

        // The switcher lists both copies; remove the editor's copy (it moves to .removed).
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("both copies are listed", copyRows, (r) => r.some((x) => x.startsWith("personal-2|")) && r.some((x) => x.startsWith("team|")));
        await until("the viewer's copy is marked view only", () => groupState(urlL), (g) => !!g && g.vaults.some((v) => v.startsWith("team*") && v.includes(":offline") && v.includes(":viewer")));
        await cdp.eval(`(() => { const row = document.querySelector('.vault-row[data-vault="personal-2"]').closest('.vault-row-wrap'); row.querySelector('.vault-remove-copy').click(); })()`);
        await until("removing asks first", () => safeEval(`!!document.querySelector('.vault-row-confirm[data-copy="personal-2"]')`, false), (v) => v);
        await shot("copies-4-remove-offline-copy");
        await cdp.eval(`document.querySelector('.vault-row-confirm[data-copy="personal-2"] .vault-remove-copy-confirm').click()`);
        await until("the copy is gone from the list", copyRows, (r) => !r.some((x) => x.startsWith("personal-2|")) && r.some((x) => x.startsWith("team|")));
        assert(existsSync(`${dirL}/.removed/personal-2.trackr`) && !existsSync(`${dirL}/personal-2.trackr`), "the copy's file moved to .removed");
        assert((await titles(`${urlR}/v/personal`, ann)).includes("S138 from the copy"), "the remote keeps what the copy sent");
        await shot("copies-5-after-removing");

        // Settings: the same server list, remove one and add it back.
        await cdp.eval(`document.querySelector('.vault-settings-link').click()`);
        const settingsServers = () => safeEval(`Array.from(document.querySelectorAll('.settings-server-row')).map((r) => r.dataset.server)`, [] as string[]);
        await until("settings lists this computer and the remote", settingsServers, (s) => s.join() === `${urlL},${urlR}`);
        assert(!(await safeEval(`!!document.querySelector('form .field-grid')`, false)), "the old connect-in-place form is gone");
        await cdp.eval(`document.querySelector('.settings-server-row[data-server=${JSON.stringify(urlR)}] .settings-remove-server').click()`);
        await until("the remote is removed", settingsServers, (s) => s.join() === urlL);
        const saved = await safeEval(`({ vaults: localStorage.getItem('trackr.vaults.v1') ?? '', tokens: localStorage.getItem('trackr.serverTokens.v1') ?? '' })`, { vaults: "", tokens: "" });
        assert(!saved.vaults.includes(`localhost:${portR}`) && !saved.tokens.includes(`localhost:${portR}`), `removing forgets the server and its sign-in: ${JSON.stringify(saved)}`);
        await cdp.eval(`document.querySelector('.settings-add-server').click()`);
        await Bun.sleep(150);
        await fill([[".vault-add-server-url", urlR]]);
        await cdp.eval(`document.querySelector('.vault-add-server-form button[type=submit]').click()`);
        await until("the remote is back in the list", settingsServers, (s) => s.join() === `${urlL},${urlR}`);
        await until("adding in Settings auto-prompts sign in", () => safeEval(`!!document.querySelector('.settings-sign-in-form')`, false), (v) => v);
        await fill([[".settings-sign-in-user", "ann"], [".settings-sign-in-password", "ann-password"]]);
        await cdp.eval(`document.querySelector('.settings-sign-in-form button[type=submit]').click()`);
        await until("Settings signs in and shows the account", () => safeEval(`document.querySelector('.settings-server-row[data-server=${JSON.stringify(urlR)}]')?.textContent ?? ''`, ""), (t) => t.includes("signed in as ann"));
        await shot("copies-6-settings-servers");
      } finally {
        remote.kill("SIGKILL");
        local.kill("SIGKILL");
        for (const d of [dirR, dirL]) rmSync(d, { recursive: true, force: true });
      }
      assert(cdp.errors.filter((e) => !e.includes("401") && !e.includes("403")).length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    await test("139. [Copies] A change pulled from home shows on the copy's open page without a reload, and text being typed there is kept and merged", async () => {
      const dirR = `/tmp/trackr-e2e-live-remote-${process.pid}`;
      const dirL = `/tmp/trackr-e2e-live-local-${process.pid}`;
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
        const homeNodes = `${urlR}/v/personal/api/v1/workspaces/1/nodes`;
        const page = (await (await fetch(homeNodes, { method: "POST", headers: asAnn, body: JSON.stringify({ title: "S139 Live", body_md: "one\n" }) })).json()) as { id: number };
        const homeBody = async () => ((await (await fetch(`${homeNodes}/${page.id}`, { headers: asAnn })).json()) as { body_md: string }).body_md;
        const editHome = async (body: string) =>
          assert((await fetch(`${homeNodes}/${page.id}`, { method: "PATCH", headers: asAnn, body: JSON.stringify({ body_md: body }) })).ok, "home takes the edit");
        const made = await fetch(`${urlL}/api/v1/copies`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: `${urlR}/v/personal`, token: ann }) });
        assert(made.status === 201, `this computer keeps a copy: ${made.status}`);
        const copy = ((await made.json()) as { name: string }).name;
        const copyNode = async () => (await (await fetch(`${urlL}/v/${copy}/api/v1/workspaces/1/nodes/${page.id}`)).json()) as { body_md?: string };
        await until("the copy has the page", copyNode, (n) => n.body_md === "one\n", 20000);

        // The page is open on the copy; home changes it; it shows here, with no reload.
        await cdp.navigate(`${urlL}/v/${copy}/#node/${page.id}`);
        const editorText = () => safeEval(`document.querySelector('.node-page-shell .cm-content')?.textContent ?? ''`, "");
        await until("the copy's page opens", editorText, (t) => t.includes("one"));
        await cdp.eval(`window.__s139 = 'same page load'`);
        await editHome("one\ntwo from home\n");
        await until("home's edit shows on the open page", editorText, (t) => t.includes("two from home"), 20000);
        assert((await safeEval(`window.__s139 ?? ''`, "")) === "same page load", "the page was not reloaded");

        // Text being typed here is not replaced by what home sends meanwhile;
        // once typing stops, sync merges both.
        await cdp.eval(`(async () => {
          document.querySelector('.obsidian-cm-host').dispatchEvent(new CustomEvent('trackr:editor-focus-edge', { detail: { edge: 'start' } }));
          await new Promise(r => setTimeout(r, 150));
        })()`);
        await cdp.send("Input.insertText", { text: "typed here " });
        await until("the copy saves the typed text", copyNode, (n) => (n.body_md ?? "").startsWith("typed here one"));
        await editHome("one\ntwo from home\nthree from home\n");
        await until("home merges the typed line with its own", homeBody, (b) => b === "typed here one\ntwo from home\nthree from home\n", 20000);
        await until("the copy pulls the merge", copyNode, (n) => (n.body_md ?? "").includes("three from home"), 20000);
        const whileTyping = await editorText();
        assert(whileTyping.includes("typed here one") && !whileTyping.includes("three from home"), `the editor in use keeps its text: ${whileTyping}`);
        await cdp.eval(`document.activeElement?.blur()`);
        await until("after typing, the open page shows the merge", editorText, (t) => t.includes("typed here one") && t.includes("three from home"), 20000);
        assert((await safeEval(`window.__s139 ?? ''`, "")) === "same page load", "still no reload");
      } finally {
        remote.kill("SIGKILL");
        local.kill("SIGKILL");
        for (const d of [dirR, dirL]) rmSync(d, { recursive: true, force: true });
      }
      assert(cdp.errors.filter((e) => !e.includes("401") && !e.includes("403")).length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    await test("140. [Rows] Alt+j/k/h/l and Alt+arrows move the selected block past text and rows, the selection follows it, and Alt in the text moves nothing", async () => {
      const { id, ids: [a, b] } = await rowPage(
        "R140",
        ([a, b]) => `R140 one\n\n:::trackr-embed ${a}:::\n\nR140 two\n\n:::trackr-embed ${b}:::\n\nR140 three`,
      );
      // The body as a line of tokens: paragraphs by their word, rows as [ids|ids].
      const name = (x: number) => (x === a ? "A" : x === b ? "B" : String(x));
      const shape = (body: string) =>
        body
          .split("\n")
          .filter((l) => l.trim() !== "")
          .map((l) => {
            const em = l.match(/^:::trackr-embed (\d+):::$/);
            if (em) return name(Number(em[1]));
            const rm = l.match(/^:::trackr-row (.*):::$/);
            if (rm) return `[${rm[1].split(" ").map((c) => c.split(":")[1].split(",").map((x) => name(Number(x))).join(",")).join("|")}]`;
            return l.replace("R140 ", "");
          })
          .join(" ");
      const bodyShape = async () => shape(await nodeBody(id));
      // The block the keys act on: the highlighted one in a row of several, else the row's one block.
      const selected = () => cdp.eval(`(() => {
        const s = document.activeElement;
        if (!s?.classList?.contains('cm-embed-slot')) return 'none';
        const cell = s.querySelector('[data-block-id].kbd-focused');
        if (cell) return cell.getAttribute('data-block-id');
        const all = s.querySelectorAll('.notion-row > .notion-col > [data-block-id]');
        return all.length === 1 ? all[0].getAttribute('data-block-id') : 'row of ' + all.length;
      })()`) as Promise<string>;
      const KEYS: Record<string, [string, number]> = {
        j: ["KeyJ", 74], k: ["KeyK", 75], h: ["KeyH", 72], l: ["KeyL", 76],
        ArrowUp: ["ArrowUp", 38], ArrowDown: ["ArrowDown", 40], ArrowLeft: ["ArrowLeft", 37], ArrowRight: ["ArrowRight", 39],
      };
      const alt = async (k: string, wait = 160) => {
        const [code, vk] = KEYS[k];
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers: 1 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers: 1 });
        if (wait) await Bun.sleep(wait);
      };
      const step = async (k: string, want: string, wait = 160) => {
        await alt(k, wait);
        if (!wait) return;
        const got = await until(`Alt+${k} saves ${want}`, bodyShape, (s) => s === want);
        assert(got === want, `Alt+${k}: ${got}`);
        const sel = await selected();
        assert(sel === String(a), `after Alt+${k} block A is still selected: ${sel}`);
      };
      assert((await bodyShape()) === "one A two B three", `the page starts as written: ${await bodyShape()}`);

      // Typing in the text: Alt+keys belong to the editor and move no block
      // (Alt+h/l on a paragraph is test 141's: it joins the nearest row).
      assert((await focusLine(1)) === true, "the editor mounts");
      for (const k of ["j", "ArrowDown", "k"]) await alt(k);
      await Bun.sleep(400);
      assert((await bodyShape()) === "one A two B three", `Alt in the text moves nothing: ${await bodyShape()}`);
      const inText = String(await cdp.eval(FOCUS_DESC));
      assert(inText.startsWith("page:"), `the cursor stays in the text: ${inText}`);

      // j into the row selects block A.
      await focusLine(1);
      for (let i = 0; i < 4 && (await selected()) !== String(a); i++) {
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "j", code: "KeyJ", windowsVirtualKeyCode: 74, text: "j" });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "j", code: "KeyJ", windowsVirtualKeyCode: 74 });
        await Bun.sleep(160);
      }
      assert((await selected()) === String(a), "j selects block A");

      // Two quick Alt+j: past the paragraph, then past row B; neither move is lost.
      await alt("j", 0);
      await step("j", "one two B A three");
      await step("k", "one two A B three");
      // A lone block pairs with the nearest row (B, just below), then swaps columns.
      await step("l", "one two [B|A] three");
      await step("h", "one two [A|B] three");
      // The arrows do the same: out of the shared row onto its own row, then back past B.
      await step("ArrowDown", "one two B A three");
      await step("ArrowUp", "one two A B three");
      await step("ArrowUp", "one A two B three");
      await step("ArrowUp", "A one two B three");
      // At the top Alt+↑ keeps the key: nothing moves, the page stays open and A stays selected.
      await step("ArrowUp", "A one two B three");
      // Alt+← on a lone block joins the only other row, past the text; it never steps to another page.
      await step("ArrowLeft", "one two [A|B] three");
      // One move is one undo step.
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 2 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 2 });
      const undone = await until("undo takes back the last move", bodyShape, (s) => s === "A one two B three");
      assert(undone === "A one two B three", `undo: ${undone}`);
      assert(String(await cdp.eval(`location.hash`)) === `#node/${id}`, "the page stayed open");
      assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    await test("141. [Rows] Text beside a block: Add text, a wikilink typed in it, Alt+h/l across columns, Alt+j out to body text, a paragraph Alt+h into the row, a line Alt+↓ past the row, undo, search, reload, and a viewer reads it", async () => {
      await post(`${wsPath}/nodes`, { title: "G141 Target", body_md: "" });
      const { id, ids: [a] } = await rowPage("G141", ([a]) => `G141 intro\n\n:::trackr-embed ${a}:::\n\nG141 para\n\nG141 tail`, 1);
      // The body as tokens: rows as [col|col] with T for a text cell, then each cell's text.
      const shape = (body: string) => {
        const out: string[] = [];
        for (const l of body.split("\n")) {
          if (l.trim() === "" || l === ":::" || l === ":::trackr-text:::") continue;
          const em = l.match(/^:::trackr-embed (\d+):::$/);
          const rm = l.match(/^:::trackr-row (.*?)(:::)?$/);
          if (em) out.push(Number(em[1]) === a ? "A" : em[1]);
          else if (rm) out.push(`[${rm[1].split(" ").map((c) => c.split(":")[1].split(",").map((x) => (x === "text" ? "T" : Number(x) === a ? "A" : x)).join(",")).join("|")}]`);
          else out.push(l.replace(/^G141 /, ""));
        }
        return out.join(" / ");
      };
      const bodyShape = async () => shape(await nodeBody(id));
      const selected = () => safeEval(`(() => {
        const s = document.activeElement;
        if (!s?.classList?.contains('cm-embed-slot')) return 'none';
        const cell = s.querySelector('[data-block-id].kbd-focused');
        return cell ? cell.getAttribute('data-block-id') : 'slot';
      })()`, "none");
      const KEYS: Record<string, [string, number]> = {
        h: ["KeyH", 72], j: ["KeyJ", 74], l: ["KeyL", 76], ArrowUp: ["ArrowUp", 38], ArrowDown: ["ArrowDown", 40],
      };
      const alt = async (k: string) => {
        const [code, vk] = KEYS[k];
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers: 1 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers: 1 });
        await Bun.sleep(200);
      };
      const key = async (k: string, code: string, vk: number, text?: string) => {
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
        await Bun.sleep(150);
      };
      const expectShape = async (what: string, want: string) => {
        const got = await until(what, bodyShape, (s) => s === want);
        assert(got === want, `${what}: ${got}`);
      };
      const cellText = () => safeEval(`Array.from(document.querySelectorAll('.cm-embed-slot .row-text-cell .cm-content')).map((c) => c.textContent).join(' | ')`, "");
      const vimBar = () => safeEval(`document.querySelector('.node-page-shell .vim-bottom-bar')?.textContent?.trim() ?? ''`, "");
      await expectShape("the page starts as written", "intro / A / para / tail");

      // Add text beside the collection: a new column with an editor of its own, focused.
      const added = await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const block = document.querySelector('.cm-embed-slot [data-block-id="${a}"] .notion-db-block') ?? document.querySelector('.cm-embed-slot [data-block-id="${a}"]');
        const r = block.getBoundingClientRect();
        block.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 10 }));
        await sleep(200);
        const item = Array.from(document.querySelectorAll('.block-context-menu .popover-item')).find((b) => b.textContent.includes('Add text beside'));
        item?.click();
        return Boolean(item);
      })()`);
      assert(added === true, "the block menu offers Add text beside");
      await expectShape("Add text makes a text column", "intro / [A|T] / para / tail");
      assert((await nodeBody(id)).includes(`:::trackr-row 6:${a} 6:text:::`), "an empty cell keeps the one-line row");
      await until("the new cell's editor has the cursor", () => safeEval(`!!document.activeElement?.closest('.row-text-cell .cm-content')`, false), (v) => v);
      // Vim is on: the new cell is ready to type in, in Insert mode.
      await until("Add text leaves Vim in Insert mode", vimBar, (t) => t.includes("INSERT"));
      await shot("g5-1-add-text");

      // Typing in the empty cell, a wikilink included, saves the cell into the row.
      await cdp.send("Input.insertText", { text: "Notes on [[G141 Target]] zephyr" });
      await until("the typed text saves inside the row", () => nodeBody(id), (b) => b.includes(`:::trackr-row 6:${a} 6:text\n\nNotes on [[G141 Target]] zephyr\n\n:::`));
      assert(!!(await safeEval(`!!document.activeElement?.closest('.row-text-cell .cm-content')`, false)), "the cursor stays in the cell while it saves");
      // Escape leaves Insert, then (in Normal) selects the cell like a block.
      for (let i = 0; i < 3 && (await selected()) !== "-1"; i++) await key("Escape", "Escape", 27);
      assert((await selected()) === "-1", `Escape in vim normal selects the cell like a block: ${await selected()}`);
      await until("the wikilink draws in the cell", () => safeEval(`document.querySelector('.cm-embed-slot .row-text-cell .cm-md-wikilink')?.textContent ?? ''`, ""), (t) => t.includes("G141 Target"));
      await shot("g5-2-cell-with-wikilink");

      // Alt+h / Alt+l trade the columns; the selection follows the cell.
      await alt("h");
      await expectShape("Alt+h puts the text on the left", "intro / [T|A] / Notes on [[G141 Target]] zephyr / para / tail");
      assert((await selected()) === "-1", `the cell stays selected: ${await selected()}`);
      await alt("l");
      await expectShape("Alt+l puts it back on the right", "intro / [A|T] / Notes on [[G141 Target]] zephyr / para / tail");
      assert((await selected()) === "-1", `the cell stays selected: ${await selected()}`);
      // Alt+j: out of the row; alone it is plain body text again, the cursor in it.
      await alt("j");
      await expectShape("Alt+j moves the text out as body text", "intro / A / Notes on [[G141 Target]] zephyr / para / tail");
      assert((await nodeBody(id)).includes(`:::trackr-embed ${a}:::\n\nNotes on [[G141 Target]] zephyr\n\nG141 para`), "the row is one block again and the text a paragraph below it");
      await until("the cursor is on the moved text", () => safeEval(FOCUS_DESC, ""), (d) => d === "page:5");

      // Alt+h on a paragraph (vim normal) makes it a text column of the nearest row,
      // and the cursor goes with it, still in Normal mode.
      await focusLine(7);
      await alt("h");
      await expectShape("Alt+h moves the paragraph into the row", "intro / [T|A] / para / Notes on [[G141 Target]] zephyr / tail");
      await until("the cursor is in the moved cell's text", () => safeEval(`!!document.activeElement?.closest('[data-block-id="-1"] .cm-content')`, false), (v) => v);
      assert((await vimBar()).includes("NORMAL"), `the moved paragraph keeps Normal mode: ${await vimBar()}`);
      assert((await cellText()) === "G141 para", `the cell shows the paragraph: ${await cellText()}`);
      await shot("g5-3-paragraph-into-row");

      // Alt+↓ on a line just above the row steps past the whole row, and Alt+↑ back.
      await focusLine(1);
      await alt("ArrowDown");
      await Bun.sleep(600);
      await expectShape("the blank line goes first", "intro / [T|A] / para / Notes on [[G141 Target]] zephyr / tail");
      await alt("ArrowDown");
      await expectShape("Alt+↓ steps over the row", "[T|A] / para / intro / Notes on [[G141 Target]] zephyr / tail");
      await Bun.sleep(600);
      await alt("ArrowUp");
      await expectShape("Alt+↑ steps back over the row", "intro / [T|A] / para / Notes on [[G141 Target]] zephyr / tail");
      assert(String(await cdp.eval(FOCUS_DESC)).startsWith("page:"), "the cursor stays on the moved line");
      await Bun.sleep(600);
      // Undo takes back the last move.
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 2 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 2 });
      await expectShape("undo puts the line back below the row", "[T|A] / para / intro / Notes on [[G141 Target]] zephyr / tail");

      // Search finds the cell's text, in the app and on the server.
      const found = ((await api("GET", `${wsPath}/search?q=${encodeURIComponent("G141 para")}`)) as { nodes: { id: number }[] }).nodes.map((n) => n.id);
      assert(found.includes(id), `server search finds the cell text: ${JSON.stringify(found)}`);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "F", code: "KeyF", windowsVirtualKeyCode: 70, modifiers: 2 | 8 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "F", code: "KeyF", windowsVirtualKeyCode: 70, modifiers: 2 | 8 });
      await until("the search opens", () => safeEval(`!!document.querySelector('.gsearch-input')`, false), (v) => v);
      await fill([[".gsearch-input", "G141 para"]]);
      const hits = await until("the app's search finds the cell", () => safeEval(`document.querySelector('.gsearch-results')?.textContent ?? ''`, ""), (t) => t.includes("G141") && t.includes("para"));
      assert(!hits.includes(":::"), `no row markup in the hits: ${hits}`);
      await shot("g5-4-search");
      await key("Escape", "Escape", 27);

      // A reload draws the same row with the text in it.
      await openPage(id);
      await until("the cell draws after a reload", cellText, (t) => t === "G141 para");
      await shot("g5-5-after-reload");
      // A text cell drags like a block: dropped on the right edge of A.
      const dragged = await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const grip = document.querySelector('.cm-embed-slot [data-block-id="-1"] > .notion-gutter-grip');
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
      assert(String(dragged).includes("drop-right"), `a text cell drags onto a block's edge: ${dragged}`);
      await expectShape("the dropped cell is the right column", "[A|T] / para / intro / Notes on [[G141 Target]] zephyr / tail");
      await until("the moved cell keeps its text", cellText, (t) => t === "G141 para");

      // A viewer of the vault sees the text, read only, with no cell actions.
      const dir = `/tmp/trackr-e2e-g141-${process.pid}`;
      rmSync(dir, { recursive: true, force: true });
      const port = extraPort(5);
      const url = `http://127.0.0.1:${port}`;
      addAccount(dir, "ann", "ann-password", ["--admin"]);
      addAccount(dir, "cy", "cy-password", []);
      const host = spawn(BINARY_PATH, ["serve", "--vaults", dir, "--port", String(port)], { cwd: TRACKR_ROOT, stdio: "ignore" });
      try {
        await waitForHttp(`${url}/api/v1/meta`);
        const login = async (u: string, p: string) => ((await (await fetch(`${url}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: u, password: p }) })).json()) as { token: string }).token;
        const asAnn = { Authorization: `Bearer ${await login("ann", "ann-password")}`, "Content-Type": "application/json" };
        const ws = `${url}/v/personal/api/v1/workspaces/1`;
        const page = (await (await fetch(`${ws}/nodes`, { method: "POST", headers: asAnn, body: JSON.stringify({ title: "G141 Shared", body_md: "" }) })).json()) as { id: number };
        const block = (await (await fetch(`${ws}/containers/${page.id}/blocks`, {
          method: "POST",
          headers: asAnn,
          body: JSON.stringify({ kind: "collection", config_dcf: encodeFlatDcf({ title: "G141 Things", scope: "local", collection_tag: "g141_things", view: "table" }) }),
        })).json()) as { id: number };
        const shared = `Above\n\n:::trackr-row 6:${block.id} 6:text\n\nShared **note** for viewers\n\n:::\n\nBelow`;
        assert((await fetch(`${ws}/nodes/${page.id}`, { method: "PATCH", headers: asAnn, body: JSON.stringify({ body_md: shared }) })).ok, "ann writes the page");
        assert((await fetch(`${url}/api/v1/vaults/personal/members`, { method: "PUT", headers: asAnn, body: JSON.stringify({ username: "cy", role: "viewer" }) })).ok, "cy views Personal");
        await cdp.navigate(`${url}/v/personal/`);
        await until("the sign-in form shows", vaultShown, (s) => s.login);
        await fill([[".login-username", "cy"], [".login-password", "cy-password"]]);
        await cdp.eval(`document.querySelector('.login-card button[type=submit]').click()`);
        await until("cy opens the vault", vaultShown, (s) => !s.login && s.vault === "Personal");
        await cdp.navigate(`${url}/v/personal/#node/${page.id}`);
        const view = await until(
          "the viewer sees the cell, read only",
          () => safeEval(`(() => {
            const c = document.querySelector('.cm-embed-slot .row-text-cell .cm-content');
            return { text: c?.textContent ?? '', editable: c?.getAttribute('contenteditable') ?? '', dots: !!document.querySelector('.row-text-dots'), shell: document.querySelector('.shell')?.classList.contains('view-only') ?? false };
          })()`, { text: "", editable: "", dots: true, shell: false }),
          (v) => v.text.includes("Shared") && v.text.includes("note for viewers") && v.editable === "false" && !v.dots && v.shell,
        );
        assert(!view.text.includes(":::"), `no row markup shows: ${view.text}`);
        await shot("g5-6-viewer");
        // Delete on a selected block does nothing for a viewer but the one view-only toast.
        await cdp.eval(`document.querySelector('.page-editor-wrap .obsidian-cm-host').dispatchEvent(new CustomEvent('trackr:editor-select-block', { detail: { blockId: ${block.id} } }))`);
        await until("the viewer selects the block", () => safeEval(`!!document.activeElement?.classList?.contains('cm-embed-slot')`, false), (v) => v);
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
        await until("Delete is one view-only toast", () => safeEval(`document.querySelector('.toast-pill')?.textContent ?? ''`, ""), (t) => t.includes("This vault is view only"));
        assert(!(await safeEval(`!!document.querySelector('.modal-backdrop')`, true)), "a viewer's Delete asks nothing");
        assert(!!(await safeEval(`!!document.querySelector('.cm-embed-slot [data-block-id="${block.id}"]')`, false)), "the block is still there");
        await cdp.eval(`document.querySelector('.vault-trigger').click()`);
        await until("sign out shows", () => safeEval(`!!document.querySelector('.vault-sign-out')`, false), (v) => v);
        await cdp.eval(`document.querySelector('.vault-sign-out').click()`);
        await until("signed out again", vaultShown, (s) => s.login);
        assert((await (await fetch(`${ws}/nodes/${page.id}`, { headers: asAnn })).json()).body_md === shared, "viewing changed nothing");
      } finally {
        host.kill("SIGKILL");
        rmSync(dir, { recursive: true, force: true });
      }
      assert(cdp.errors.filter((e) => !e.includes("401") && !e.includes("403")).length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    // A row page's body as tokens: rows as [col|col] (named letters for known ids, T
    // for a text cell, X for any other id), the other non-blank lines as they are.
    const rowShape = (body: string, names: Record<number, string>, prefix: string) => {
      const name = (x: string) => (x === "text" ? "T" : names[Number(x)] ?? "X");
      const out: string[] = [];
      for (const l of body.split("\n")) {
        if (l.trim() === "" || l === ":::" || l === ":::trackr-text:::") continue;
        const em = l.match(/^:::trackr-embed (\d+):::$/);
        const rm = l.match(/^:::trackr-row (.*?)(:::)?$/);
        if (em) out.push(name(em[1]));
        else if (rm) out.push(`[${rm[1].split(" ").map((c) => c.split(":")[1].split(",").map(name).join(",")).join("|")}]`);
        else out.push(l.startsWith(prefix) ? l.slice(prefix.length) : l);
      }
      return out.join(" / ");
    };
    const rowSelected = () => safeEval(`(() => {
      const s = document.activeElement;
      if (!s?.classList?.contains('cm-embed-slot')) return s === document.body ? 'body' : 'none';
      const cell = s.querySelector('[data-block-id].kbd-focused');
      return cell ? cell.getAttribute('data-block-id') : 'slot:' + s.dataset.embedBlockId;
    })()`, "none");
    const selectInRow = async (id: number) => {
      await cdp.eval(`document.querySelector('.page-editor-wrap .obsidian-cm-host').dispatchEvent(new CustomEvent('trackr:editor-select-block', { detail: { blockId: ${id} } }))`);
      await Bun.sleep(150);
    };
    const pressDelete = async () => {
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
      await Bun.sleep(200);
    };
    const pressUndo = async () => {
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 2 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 2 });
    };
    const confirmShown = () => safeEval(`document.querySelector('.modal-backdrop .modal')?.textContent ?? ''`, "");

    await test("142. [Rows] Delete in a row: a block, a text cell, and a collection that owns a page (it asks first); the selection moves on and one undo step brings each back", async () => {
      const page = (await post(`${wsPath}/nodes`, { title: "G142", body_md: "" })) as { id: number };
      const id = page.id;
      const [a, b, c] = [await collectionBlock(id, "G142 A"), await collectionBlock(id, "G142 B"), await collectionBlock(id, "G142 C")];
      const owned = (await post(`${wsPath}/nodes`, { title: "G142 Owned", parent_id: id, props: { _collection: "g142_a" } })) as { id: number };
      await api("PATCH", `${wsPath}/nodes/${id}`, { body_md: `G142 intro\n\n:::trackr-row 4:${a} 4:${b},${c} 4:text\n\nSide note\n\n:::\n\nG142 tail` });
      await openPage(id);
      await until("the row draws", () => safeEval(`document.querySelectorAll('.cm-embed-slot [data-block-id]').length`, 0), (n) => n >= 3);
      await until("collection A lists its page", () => safeEval(`document.querySelector('.cm-embed-slot [data-block-id="${a}"]')?.textContent ?? ''`, ""), (t) => t.includes("G142 Owned"));
      const names: Record<number, string> = { [a]: "A", [b]: "B", [c]: "C" };
      const shape = async () => rowShape(await nodeBody(id), names, "G142 ");
      const expectShape = async (what: string, want: string) => {
        const got = await until(what, shape, (v) => v === want);
        assert(got === want, `${what}: ${got}`);
      };
      const expectSelected = async (what: string, want: string) => {
        const got = await until(what, rowSelected, (v) => v === want, 5000);
        assert(got === want, `${what}: ${got}`);
      };
      await expectShape("the page starts as written", "intro / [A|B,C|T] / Side note / tail");

      // A block that owns nothing: Delete takes it and its place in the row; the one below it is selected.
      await selectInRow(b);
      await expectSelected("B is selected", String(b));
      await pressDelete();
      await expectShape("Delete takes B out of the row", "intro / [A|C|T] / Side note / tail");
      assert(!(await blocksOf(id)).some((x) => x.id === b), "block B is deleted");
      await expectSelected("C, below B in its column, is selected", String(c));
      // One undo step: B is back, the same block (same id), where it was.
      await pressUndo();
      await expectShape("undo puts B back in its place", "intro / [A|B,C|T] / Side note / tail");
      const b2 = b;
      assert((await blocksOf(id)).some((x) => x.id === b && parseFlatDcf(x.config_dcf).title === "G142 B"), "B comes back with its id");

      // A text cell: Delete is the menu's Delete text; the column beside it takes the keys.
      await selectInRow(-1);
      await expectSelected("the text cell is selected", "-1");
      await pressDelete();
      await expectShape("Delete takes the text cell", "intro / [A|B,C] / tail");
      await expectSelected("B, in the column beside, is selected", String(b2));
      await pressUndo();
      await expectShape("undo puts the text back", "intro / [A|B,C|T] / Side note / tail");

      // A collection that owns a page asks first; Cancel keeps it all and the selection.
      await selectInRow(a);
      await pressDelete();
      const asked = await until("Delete asks first", confirmShown, (t) => t.includes("G142 A"));
      assert(asked.includes("1 page") && asked.includes("Trash"), `the question names what goes: ${asked}`);
      await cdp.eval(`document.querySelector('.modal-backdrop .modal-footer .btn:not(.danger)').click()`);
      await until("the question closes", confirmShown, (t) => t === "");
      await expectSelected("A is still selected", String(a));
      assert((await shape()) === "intro / [A|B,C|T] / Side note / tail", `Cancel keeps the row: ${await shape()}`);
      assert(!isTrashed(await getNode(owned.id)), "Cancel keeps A's page");
      // Confirmed, A goes, its page goes to Trash, and the column to its right is selected.
      await pressDelete();
      await until("Delete asks again", confirmShown, (t) => t.includes("G142 A"));
      await cdp.eval(`document.querySelector('.modal-backdrop .modal-footer .btn.danger').click()`);
      await expectShape("A goes from the row", "intro / [B,C|T] / Side note / tail");
      await until("A's page goes to Trash", () => getNode(owned.id), (n) => isTrashed(n));
      await expectSelected("B, to A's right, is selected", String(b2));
      await pressUndo();
      await expectShape("undo puts A back first in the row", "intro / [A|B,C|T] / Side note / tail");
      await until("undo brings A's page back", () => getNode(owned.id), (n) => !isTrashed(n));
      const a2 = a;
      assert((await blocksOf(id)).some((x) => x.id === a), "A comes back with its id");
      await until("A lists its page again", () => safeEval(`document.querySelector('.cm-embed-slot [data-block-id="${a2}"]')?.textContent ?? ''`, ""), (t) => t.includes("G142 Owned"));

      assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    await test("143. [Rows] Deleting a page whose tile sits in a row takes the tile out of the row; undo puts the same tile back", async () => {
      const host = (await post(`${wsPath}/nodes`, { title: "G143 Host", parent_id: fixture.spaceId, view_mode: "text" })) as { id: number };
      const shown = (await post(`${wsPath}/nodes`, { title: "G143 Shown", parent_id: fixture.spaceId, view_mode: "text" })) as { id: number };
      const a = await collectionBlock(host.id, "G143 A");
      const tile = ((await post(`${wsPath}/containers/${host.id}/blocks`, {
        kind: "page",
        config_dcf: encodeFlatDcf({ title: "G143 Shown", node_id: String(shown.id) }),
      })) as { id: number }).id;
      await api("PATCH", `${wsPath}/nodes/${host.id}`, { body_md: `G143 intro\n\n:::trackr-row 6:${a} 6:${tile}:::\n\nG143 tail` });
      // Deleted from the sidebar while the page itself is open: the host's text is fixed all the same.
      await openPage(shown.id);
      const del = await sidebarDelete(shown.id);
      assert(del === "ok", `sidebar Delete: ${del}`);
      await until("the page goes to Trash", () => getNode(shown.id), (n) => isTrashed(n));
      const cleaned = await until("the tile's place goes from the row", () => nodeBody(host.id), (b) => b === `G143 intro\n\n:::trackr-embed ${a}:::\n\nG143 tail`);
      assert(cleaned === `G143 intro\n\n:::trackr-embed ${a}:::\n\nG143 tail`, `no id left behind: ${JSON.stringify(cleaned)}`);
      assert(!(await blocksOf(host.id)).some((x) => x.id === tile), "the tile is deleted");
      await pressKey({ key: "z", code: "KeyZ", ctrlKey: true }, 900);
      await until("undo restores the page", () => getNode(shown.id), (n) => !isTrashed(n));
      const back = await until("undo puts the tile back in its place", () => nodeBody(host.id), (b) => b === `G143 intro\n\n:::trackr-row 6:${a} 6:${tile}:::\n\nG143 tail`);
      assert(back === `G143 intro\n\n:::trackr-row 6:${a} 6:${tile}:::\n\nG143 tail`, `the tile is back in its place: ${JSON.stringify(back)}`);
      assert((await blocksOf(host.id)).some((x) => x.id === tile), "the tile comes back with its id");
      assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    await test("144. [Rows] Lines of ::: typed into a text cell stay its text through a reload", async () => {
      const { id, ids: [a] } = await rowPage("G144", ([a]) => `G144 intro\n\n:::trackr-embed ${a}:::\n\nG144 tail`, 1);
      const added = await blockMenuPick(a, "Add text beside");
      assert(added === "ok", `Add text beside: ${added}`);
      await until("Add text puts the cursor in the cell, in Insert mode", () => safeEval(`({ cell: !!document.activeElement?.closest('.row-text-cell .cm-content'), vim: document.querySelector('.node-page-shell .vim-bottom-bar')?.textContent ?? '' })`, { cell: false, vim: "" }), (v) => v.cell && v.vim.includes("INSERT"));
      const lines = ["first", ":::", ":::trackr-text:::", "last", "  :::trackr-embed 1:::"];
      for (let i = 0; i < lines.length; i++) {
        if (i > 0) {
          await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
          await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        }
        await cdp.send("Input.insertText", { text: lines[i] });
        await Bun.sleep(80);
      }
      const want = `G144 intro\n\n:::trackr-row 6:${a} 6:text\n\nfirst\n\\:::\n\\:::trackr-text:::\nlast\n  \\:::trackr-embed 1:::\n\n:::\n\nG144 tail`;
      const saved = await until("the cell saves with its ::: lines escaped", () => nodeBody(id), (b) => b === want);
      assert(saved === want, `saved: ${JSON.stringify(saved)}`);
      await openPage(id);
      const cellLines = () => safeEval(`Array.from(document.querySelectorAll('.cm-embed-slot [data-block-id="-1"] .cm-line')).map((l) => l.textContent)`, [] as string[]);
      const got = await until("the cell reads back after a reload", cellLines, (v) => JSON.stringify(v) === JSON.stringify(lines));
      assert(JSON.stringify(got) === JSON.stringify(lines), `cell lines: ${JSON.stringify(got)}`);
      assert((await nodeBody(id)) === want, `the reload writes nothing new: ${JSON.stringify(await nodeBody(id))}`);
      assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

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
          const fav = Array.from(document.querySelectorAll('.sidebar-section')).find((s) => s.querySelector('.sidebar-heading')?.textContent?.includes('Favorites'));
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
      await cdp.eval(`document.querySelector('.trash-block-row[data-block-id="${auto.id}"] button[title="Delete permanently"]')?.click()`);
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
        pubHtml.includes("v050 Showcase") && pubHtml.includes("Status:") && pubHtml.includes("Ready") && pubHtml.includes("Shared read-only page"),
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
          const outlineBtn = [...document.querySelectorAll('.ghost-tool')].find((b) => (b.textContent || '').includes('Outline'));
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

    await test("172. Chronicle view: fantasy timelines, minimized stacks, search spotlight, orientation & diagram zoom", async () => {
      const hub = (await post(`${wsPath}/nodes`, { title: "Chronicle E2E Hub", view_mode: "text" })) as { id: number };
      const tag = "e143_chronicle";
      const views = [
        {
          id: "v_chron",
          name: "Chronicle",
          type: "chronicle",
          filters: [],
          sortField: "title",
          sortDir: "asc",
          chronicleDateField: "Epoch",
          chronicleOrientation: "horizontal",
          chronicleScale: "proportional",
          showExcerpt: true,
        },
      ];
      const block = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
        kind: "collection",
        config_dcf: encodeFlatDcf({
          title: "World History",
          scope: "local",
          collection_tag: tag,
          view: "chronicle",
          views_json: JSON.stringify(views),
          active_view: "v_chron",
        }),
      })) as { id: number };

      // Seed 4 fantasy-era milestones where 2 share the exact same year ("1E 100") so they form a minimized stack
      await post(`${wsPath}/nodes`, {
        title: "Founding of Oasia",
        parent_id: hub.id,
        body_md: "The great coastal citadel was raised in the first century.",
        props: { _collection: tag, Epoch: "1E 100", Location: "Oasia" },
      });
      await post(`${wsPath}/nodes`, {
        title: "Treaty of Tides",
        parent_id: hub.id,
        body_md: "Sea captains signed the charter at high tide.",
        props: { _collection: tag, Epoch: "1E 100", Location: "Harbor" },
      });
      await post(`${wsPath}/nodes`, {
        title: "The Iron Shattering",
        parent_id: hub.id,
        body_md: "A meteor split the northern ridge.",
        props: { _collection: tag, Epoch: "1E 500", Location: "North Ridge" },
      });
      await post(`${wsPath}/nodes`, {
        title: "Return of the Star",
        parent_id: hub.id,
        body_md: "The second age began under twin comets.",
        props: { _collection: tag, Epoch: "2E 40", Location: "Observatory" },
      });

      await api("PATCH", `${wsPath}/nodes/${hub.id}`, {
        body_md: `:::trackr-embed ${block.id}:::\n`,
      });
      await openPage(hub.id);

      await cdp.eval(`(async () => {
        for (let i = 0; i < 60; i++) {
          if (document.querySelector('.chr-root') && document.querySelectorAll('.chr-branch').length >= 3) break;
          await new Promise(r => setTimeout(r, 100));
        }
      })()`);

      // 1. Verify Chronicle rendered in horizontal mode with era bands ("1E", "2E") and a minimized stack for the two 1E 100 events
      const initState = (await cdp.eval(`(() => {
        const root = document.querySelector('.chr-root');
        const eras = [...document.querySelectorAll('.chr-era-band-h')].map(e => e.textContent?.trim());
        const stackCount = document.querySelectorAll('.chr-stack-deck').length;
        const zoomText = document.querySelector('.chr-zoom-readout')?.textContent?.trim();
        return {
          orient: root?.getAttribute('data-orientation'),
          eras,
          stackCount,
          zoomText,
        };
      })()`)) as { orient: string; eras: string[]; stackCount: number; zoomText: string };
      assert(initState.orient === "horizontal", `expected horizontal, got ${JSON.stringify(initState)}`);
      assert(initState.eras.includes("1E") && initState.eras.includes("2E"), `missing fantasy era bands: ${JSON.stringify(initState.eras)}`);
      assert(initState.stackCount === 1, `expected 1 minimized stack deck for colliding 1E 100 events, got ${initState.stackCount}`);
      assert(initState.zoomText === "100%", `expected 100% zoom, got ${initState.zoomText}`);

      // 2. Use inline jump-search to search & select "Treaty of Tides" — pops it out of the minimized stack into spotlight with selected properties & excerpt!
      await cdp.eval(`(() => {
        const inp = document.querySelector('.chr-search-input');
        inp.focus();
        inp.value = 'Treaty';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await cdp.eval(`(async () => {
        for (let i = 0; i < 20 && !document.querySelector('.chr-search-item'); i++) await new Promise(r => setTimeout(r, 50));
        document.querySelector('.chr-search-item')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        await new Promise(r => setTimeout(r, 200));
      })()`);

      const spotlightState = (await cdp.eval(`(() => {
        const active = document.querySelector('.chr-branch.active');
        return {
          title: active?.querySelector('.chr-card-title')?.textContent?.trim(),
          excerpt: active?.querySelector('.chr-card-excerpt')?.textContent?.trim(),
          stackBar: active?.querySelector('.chr-stack-bar-label')?.textContent?.trim(),
          propsText: active?.querySelector('.chr-card-props')?.textContent?.trim(),
        };
      })()`)) as { title?: string; excerpt?: string; stackBar?: string; propsText?: string };
      assert(spotlightState.title === "Treaty of Tides", `expected Treaty of Tides spotlighted, got ${JSON.stringify(spotlightState)}`);
      assert(Boolean(spotlightState.excerpt?.includes("high tide")), `missing excerpt: ${JSON.stringify(spotlightState)}`);
      assert(spotlightState.stackBar === "Stack 2 / 2", `expected Stack 2 / 2 bar, got ${JSON.stringify(spotlightState)}`);
      assert(Boolean(spotlightState.propsText?.includes("Harbor")), `expected Location property rendered: ${JSON.stringify(spotlightState)}`);

      // 3. Test diagram-style zoom (+ button + Ctrl+Wheel) and View settings stay-open-until-Save flow
      await cdp.eval(`(() => {
        document.querySelectorAll('.chr-zoom-btn')[1]?.click();
        const stage = document.querySelector('.chr-stage');
        stage?.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, clientX: 360, clientY: 200, bubbles: true, cancelable: true }));
        // Open the collection's View settings popover and click Edit on Chronicle
        const viewBtn = [...document.querySelectorAll('.base-view-trigger, button')].find(b => b.textContent?.includes('Chronicle'));
        viewBtn?.click();
      })()`);
      await cdp.eval(`(async () => {
        for (let i = 0; i < 20 && !document.querySelector('.base-popover'); i++) await new Promise(r => setTimeout(r, 40));
        const editBtn = document.querySelector('.base-popover button[title*="Edit"]');
        editBtn?.click();
        await new Promise(r => setTimeout(r, 80));
        const vertBtn = [...document.querySelectorAll('.base-popover .segmented button')].find(b => b.textContent?.trim() === 'Vertical');
        vertBtn?.click();
        await new Promise(r => setTimeout(r, 60));
        // Clicking outside while editing must NOT close the view settings popover
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        await new Promise(r => setTimeout(r, 60));
      })()`);

      const stayedOpen = (await cdp.eval(`Boolean(document.querySelector('.base-popover .popover-subform'))`)) as boolean;
      assert(stayedOpen, "expected View edit settings popover to stay open until Save/Cancel");

      // Now click Save to apply Vertical layout and close the popover
      await cdp.eval(`(async () => {
        const saveBtn = [...document.querySelectorAll('.base-popover button')].find(b => b.textContent?.trim() === 'Save');
        saveBtn?.click();
        await new Promise(r => setTimeout(r, 150));
      })()`);

      const afterZoomAndVert = (await cdp.eval(`(() => ({
        orient: document.querySelector('.chr-root')?.getAttribute('data-orientation'),
        zoom: document.querySelector('.chr-zoom-readout')?.textContent?.trim(),
        hasVertSpine: Boolean(document.querySelector('.chr-spine-v')),
        popoverClosed: !document.querySelector('.base-popover'),
      }))()`)) as { orient: string; zoom: string; hasVertSpine: boolean; popoverClosed: boolean };
      assert(afterZoomAndVert.orient === "vertical", `expected vertical orientation: ${JSON.stringify(afterZoomAndVert)}`);
      assert(afterZoomAndVert.hasVertSpine, `expected vertical spine`);
      assert(afterZoomAndVert.popoverClosed, `expected popover closed after Save`);
      assert(parseInt(afterZoomAndVert.zoom, 10) > 125, `expected zoomed > 125%, got ${afterZoomAndVert.zoom}`);

      // 4. Delete the spotlighted milestone directly from Chronicle view (4 -> 3 items)
      const countBeforeDel = (await cdp.eval(`document.querySelector('.chr-step-pos')?.textContent?.trim()`)) as string;
      assert(countBeforeDel?.endsWith("/ 4"), `expected 4 milestones before delete, got ${countBeforeDel}`);
      await cdp.eval(`(async () => {
        document.querySelector('.chr-branch.active .chr-delete-btn')?.click();
        for (let i = 0; i < 30; i++) {
          if (document.querySelector('.chr-step-pos')?.textContent?.trim().endsWith('/ 3')) break;
          await new Promise(r => setTimeout(r, 100));
        }
      })()`);
      const countAfterDel = (await cdp.eval(`document.querySelector('.chr-step-pos')?.textContent?.trim()`)) as string;
      assert(countAfterDel?.endsWith("/ 3"), `expected 3 milestones after delete, got ${countAfterDel}`);

      // 5. Regression: pressing h/j/k/l on an inlined collection (outer slot OR inside Chronicle)
      // must NEVER print 'h'/'j'/'k'/'l' into the text above or below the embed!
      await api("PATCH", `${wsPath}/nodes/${hub.id}`, {
        body_md: `Line above\n\n:::trackr-embed ${block.id}:::\n\nLine below`,
      });
      await openPage(hub.id);
      await cdp.eval(`(async () => {
        for (let i = 0; i < 60 && !document.querySelector('.cm-embed-slot .chr-root'); i++) await new Promise(r => setTimeout(r, 80));
        await new Promise(r => setTimeout(r, 150));
      })()`);
      const pressChar = async (k: string) => {
        const code = `Key${k.toUpperCase()}`;
        const vk = k.toUpperCase().charCodeAt(0);
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text: k });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
      };
      // Focus outer .cm-embed-slot and press h, l, k (exit above), then re-select and press j (exit below)
      await cdp.eval(`document.querySelector('.cm-embed-slot')?.focus()`);
      await pressChar("h");
      await pressChar("l");
      await pressChar("k");
      await cdp.eval(`document.querySelector('.cm-embed-slot')?.focus()`);
      await pressChar("j");
      // Focus inside the inlined Chronicle (.base-wrap) and press h, l, j, k
      await cdp.eval(`document.querySelector('.cm-embed-slot .base-wrap')?.focus()`);
      await pressChar("h");
      await pressChar("l");
      await pressChar("j");
      await cdp.eval(`document.querySelector('.cm-embed-slot .base-wrap')?.focus()`);
      await pressChar("k");
      await cdp.eval(`new Promise(r => setTimeout(r, 150))`);
      const cmLines = (await cdp.eval(`[...document.querySelectorAll('.cm-content .cm-line')].map(el => el.textContent).join('|')`)) as string;
      assert(
        cmLines.includes("Line above") && cmLines.includes("Line below") &&
          !cmLines.includes("Line abovek") && !cmLines.includes("kLine above") &&
          !cmLines.includes("Line aboveh") && !cmLines.includes("Line abovel") &&
          !cmLines.includes("jLine below") && !cmLines.includes("Line belowj") &&
          !cmLines.includes("hLine below") && !cmLines.includes("lLine below"),
        `h/j/k/l leaked into editor text around inline embed: ${JSON.stringify(cmLines)}`,
      );

      assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    await test("173. Adding an item to an inlined collection keeps focus inside the collection until Escape", async () => {
      const host = (await post(`${wsPath}/nodes`, { title: "Inline Focus Host", view_mode: "text" })) as { id: number };
      const colId = await tableBlock(host.id, "Inline Focus Col", host.id, 1);
      await api("PATCH", `${wsPath}/nodes/${host.id}`, {
        body_md: `Intro line\n\n:::trackr-embed ${colId}:::\n\nOutro line`,
      });
      await openPage(host.id);
      await cdp.eval(`(async () => {
        for (let i = 0; i < 60 && !document.querySelector('.cm-embed-slot .base-wrap .base-add-btn'); i++) {
          await new Promise(r => setTimeout(r, 80));
        }
        await new Promise(r => setTimeout(r, 150));
      })()`);

      // 1. Add item via the New button (CreateNodeModal): after Create, focus must return to the inline collection
      await cdp.eval(`document.querySelector('.cm-embed-slot .base-wrap .base-add-btn')?.click()`);
      await cdp.eval(`(async () => {
        for (let i = 0; i < 40 && !document.querySelector('.modal-backdrop form input.input'); i++) {
          await new Promise(r => setTimeout(r, 50));
        }
      })()`);
      await cdp.send("Input.insertText", { text: "Modal Added Item" });
      await cdp.eval(`document.querySelector('.modal-backdrop button[type="submit"]')?.click()`);
      await cdp.eval(`(async () => {
        for (let i = 0; i < 40; i++) {
          const closed = !document.querySelector('.modal-backdrop');
          const hasItem = (document.querySelector('.cm-embed-slot .base-wrap')?.textContent || '').includes('Modal Added Item');
          if (closed && hasItem) break;
          await new Promise(r => setTimeout(r, 80));
        }
        await new Promise(r => setTimeout(r, 150));
      })()`);

      const afterModalCreate = (await cdp.eval(`(() => {
        const wrap = document.querySelector('.cm-embed-slot .base-wrap');
        const active = document.activeElement;
        const focusedRow = wrap?.querySelector('.row-focused');
        return {
          inWrap: Boolean(wrap && active && wrap.contains(active)),
          focusedText: focusedRow?.textContent?.trim() || '',
        };
      })()`)) as { inWrap: boolean; focusedText: string };
      assert(afterModalCreate.inWrap, `expected focus to stay in inline collection after CreateNodeModal submit: ${JSON.stringify(afterModalCreate)}`);
      assert(afterModalCreate.focusedText.includes("Modal Added Item"), `expected newly added item to be focused in inline collection: ${JSON.stringify(afterModalCreate)}`);

      // 2. Pressing Shift+N right away re-opens CreateNodeModal for the same inline collection, and Escape returns focus to the collection
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "N", code: "KeyN", modifiers: 8, windowsVirtualKeyCode: 78, text: "N" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "N", code: "KeyN", modifiers: 8, windowsVirtualKeyCode: 78 });
      await cdp.eval(`(async () => {
        for (let i = 0; i < 40 && !document.querySelector('.modal-backdrop'); i++) await new Promise(r => setTimeout(r, 50));
      })()`);
      const reopenedModal = (await cdp.eval(`Boolean(document.querySelector('.modal-backdrop'))`)) as boolean;
      assert(reopenedModal, "expected Shift+N after modal add to re-open CreateNodeModal because inline collection kept focus");
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await cdp.eval(`new Promise(r => setTimeout(r, 150))`);
      const afterModalCancel = (await cdp.eval(`(() => {
        const wrap = document.querySelector('.cm-embed-slot .base-wrap');
        return Boolean(wrap && document.activeElement && wrap.contains(document.activeElement));
      })()`)) as boolean;
      assert(afterModalCancel, "expected inline collection to keep focus after canceling CreateNodeModal");

      // 3. Inline Table quick-add: clicking/focusing quick-add keeps focus in the expanded input,
      // Enter adds the item and keeps focus in quick-add, Escape returns focus to .base-wrap,
      // and only a subsequent Escape exits to .cm-embed-slot.
      await cdp.eval(`document.querySelector('.cm-embed-slot .table-quick-add-row input')?.focus()`);
      await cdp.eval(`new Promise(r => setTimeout(r, 120))`);
      const expandedInputFocused = (await cdp.eval(`(() => {
        const inp = document.querySelector('.cm-embed-slot .table-quick-add-row.expanded input');
        return Boolean(inp && document.activeElement === inp);
      })()`)) as boolean;
      assert(expandedInputFocused, "expected clicking/focusing Table quick-add input to keep focus on expanded input");
      await cdp.send("Input.insertText", { text: "Quick Added Item" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      await cdp.eval(`(async () => {
        for (let i = 0; i < 40; i++) {
          if ((document.querySelector('.cm-embed-slot .base-wrap')?.textContent || '').includes('Quick Added Item')) break;
          await new Promise(r => setTimeout(r, 80));
        }
        await new Promise(r => setTimeout(r, 150));
      })()`);
      const afterQuickAdd = (await cdp.eval(`(() => {
        const wrap = document.querySelector('.cm-embed-slot .base-wrap');
        const inp = document.querySelector('.cm-embed-slot .table-quick-add-row input');
        return {
          inWrap: Boolean(wrap && document.activeElement && wrap.contains(document.activeElement)),
          inQuickInput: Boolean(inp && document.activeElement === inp),
        };
      })()`)) as { inWrap: boolean; inQuickInput: boolean };
      assert(afterQuickAdd.inWrap && afterQuickAdd.inQuickInput, `expected focus to stay in quick-add inside inline collection: ${JSON.stringify(afterQuickAdd)}`);

      // First Escape exits quick-add back to the collection (.base-wrap), NOT out of the collection
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await cdp.eval(`new Promise(r => setTimeout(r, 120))`);
      const afterFirstEsc = (await cdp.eval(`(() => {
        const wrap = document.querySelector('.cm-embed-slot .base-wrap');
        return Boolean(wrap && document.activeElement === wrap);
      })()`)) as boolean;
      assert(afterFirstEsc, "expected first Escape from quick-add to keep focus on inline collection (.base-wrap)");

      // Second Escape exits .base-wrap up to the outer .cm-embed-slot card
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await cdp.eval(`new Promise(r => setTimeout(r, 120))`);
      const afterSecondEsc = (await cdp.eval(`document.activeElement === document.querySelector('.cm-embed-slot')`)) as boolean;
      assert(afterSecondEsc, "expected second Escape to exit inline collection up to .cm-embed-slot");

      assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    await test("174. All 8 new collection views (Split, Feed, Atlas, Matrix, Tree, Graph, Heatmap, Lightbox)", async () => {
      const hub = (await post(`${wsPath}/nodes`, { title: "Views174 Hub", view_mode: "text" })) as { id: number };
      const tag = "views174_col";
      const views = [
        { id: "v_split", name: "Split", type: "split", filters: [], sortField: "title", sortDir: "asc" },
        { id: "v_feed", name: "Feed", type: "feed", filters: [], sortField: "title", sortDir: "asc" },
        { id: "v_atlas", name: "Atlas", type: "atlas", filters: [], sortField: "title", sortDir: "asc", atlasXField: "map_x", atlasYField: "map_y" },
        { id: "v_matrix", name: "Matrix", type: "matrix", filters: [], sortField: "title", sortDir: "asc", matrixRowField: "priority", matrixColField: "status" },
        { id: "v_tree", name: "Tree", type: "tree", filters: [], sortField: "title", sortDir: "asc", treeParentField: "parent_ref" },
        { id: "v_graph", name: "Graph", type: "graph", filters: [], sortField: "title", sortDir: "asc" },
        { id: "v_heatmap", name: "Heatmap", type: "heatmap", filters: [], sortField: "title", sortDir: "asc", heatmapDateField: "date" },
        { id: "v_lightbox", name: "Lightbox", type: "lightbox", filters: [], sortField: "title", sortDir: "asc" },
      ];
      const block = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
        kind: "collection",
        config_dcf: encodeFlatDcf({
          title: "World Ledger",
          collection_tag: tag,
          scope: "local",
          view: "split",
          active_view: "v_split",
          views_json: JSON.stringify(views),
        }),
      })) as { id: number };
      await api("PATCH", `${wsPath}/nodes/${hub.id}`, { body_md: `:::trackr-embed ${block.id}:::` });

      const today = new Date().toISOString().slice(0, 10);
      await post(`${wsPath}/nodes`, {
        title: "Aurelia",
        parent_id: hub.id,
        body_md: "The continent of [[Oasia]].\n\n- [ ] Survey borders",
        props: { _collection: tag, priority: "High", status: "Todo", date: today, map_x: 35, map_y: 42, cover: "gradient:aurora" },
      });
      await post(`${wsPath}/nodes`, {
        title: "Oasia",
        parent_id: hub.id,
        body_md: "Walled harbor city linked to [[Aurelia]].",
        props: { _collection: tag, priority: "High", status: "Done", date: today, parent_ref: "Aurelia", map_x: 62, map_y: 58, cover: "gradient:sunset" },
      });
      await post(`${wsPath}/nodes`, {
        title: "North Outpost",
        parent_id: hub.id,
        body_md: "Watchtower overlooking Oasia.",
        props: { _collection: tag, priority: "Low", status: "Todo", date: today, parent_ref: "Oasia", cover: "gradient:forest" },
      });

      await openPage(hub.id);
      const waitSel = async (sel: string) => {
        await cdp.eval(`(async () => {
          for (let i = 0; i < 60 && !document.querySelector(${JSON.stringify(sel)}); i++) {
            await new Promise(r => setTimeout(r, 80));
          }
          await new Promise(r => setTimeout(r, 80));
        })()`);
      };
      const switchView = async (label: string, expectedSel: string) => {
        await cdp.eval(`(async () => {
          const trigger = document.querySelector('.base-view-trigger');
          trigger?.click();
          await new Promise(r => setTimeout(r, 120));
          const btn = [...document.querySelectorAll('.views-popover .view-row-main, .base-popover .view-row-main, .base-popover button')].find(
            (b) => (b.textContent || '').includes(${JSON.stringify(label)})
          );
          btn?.click();
        })()`);
        await waitSel(expectedSel);
      };

      // 1. Split view renders master list + detail pane and switches detail on click
      await waitSel(".split-view .split-list-item");
      await cdp.eval(`(async () => {
        const oasia = [...document.querySelectorAll('.split-list-item')].find(b => b.textContent?.includes('Oasia'));
        oasia?.click();
        await new Promise(r => setTimeout(r, 100));
      })()`);
      const splitTitle = (await cdp.eval(`document.querySelector('.split-detail-title')?.textContent?.trim()`)) as string;
      assert(splitTitle === "Oasia", `expected Split detail to show Oasia, got ${splitTitle}`);

      // 2. Feed view renders inline markdown cards
      await switchView("Feed", ".feed-view .feed-card");
      const feedCount = (await cdp.eval(`document.querySelectorAll('.feed-view .feed-card').length`)) as number;
      assert(feedCount === 3, `expected 3 Feed cards, got ${feedCount}`);

      // 3. Atlas view renders placed pins + spotlight + unplaced tray
      await switchView("Atlas", ".atlas-view .atlas-pin");
      const atlasState = (await cdp.eval(`({
        pins: document.querySelectorAll('.atlas-view .atlas-pin').length,
        hasSpotlight: Boolean(document.querySelector('.atlas-view .atlas-spotlight')),
      })`)) as { pins: number; hasSpotlight: boolean };
      assert(atlasState.pins === 2 && atlasState.hasSpotlight, `unexpected Atlas state: ${JSON.stringify(atlasState)}`);

      // 4. Matrix view renders 2D cards and switches cleanly to Pivot mode
      await switchView("Matrix", ".matrix-view .matrix-table");
      await cdp.eval(`(async () => {
        const pivotBtn = [...document.querySelectorAll('.matrix-bar .segmented button')].find(b => b.textContent?.trim() === 'Pivot');
        pivotBtn?.click();
        await new Promise(r => setTimeout(r, 100));
      })()`);
      const pivotBoxes = (await cdp.eval(`document.querySelectorAll('.matrix-view .matrix-pivot-box').length`)) as number;
      assert(pivotBoxes >= 4, `expected Pivot cells in Matrix view, got ${pivotBoxes}`);

      // 5. Tree view nests Aurelia -> Oasia -> North Outpost and collapses cleanly
      await switchView("Tree", ".tree-view .tree-row");
      const treeBefore = (await cdp.eval(`document.querySelectorAll('.tree-view .tree-row').length`)) as number;
      assert(treeBefore === 3, `expected 3 Tree rows, got ${treeBefore}`);
      await cdp.eval(`document.querySelector('.tree-view .tree-caret-btn')?.click()`);
      await cdp.eval(`new Promise(r => setTimeout(r, 100))`);
      const treeAfter = (await cdp.eval(`document.querySelectorAll('.tree-view .tree-row').length`)) as number;
      assert(treeAfter === 1, `expected collapsing root to leave 1 Tree row, got ${treeAfter}`);

      // 6. Graph view renders nodes + edges and switches to Hierarchy layout
      await switchView("Graph", ".cgraph-view .graph-node-g");
      const graphCounts = (await cdp.eval(`({
        nodes: document.querySelectorAll('.cgraph-view .graph-node-g').length,
        edges: document.querySelectorAll('.cgraph-view .cgraph-edge').length,
      })`)) as { nodes: number; edges: number };
      assert(graphCounts.nodes === 3 && graphCounts.edges >= 1, `unexpected Graph counts: ${JSON.stringify(graphCounts)}`);

      // 7. Heatmap view renders 365+ cells and shows today's items in the drawer
      await switchView("Heatmap", ".heatmap-view .hm-cell");
      const hmState = (await cdp.eval(`({
        cells: document.querySelectorAll('.heatmap-view .hm-cell').length,
        drawerItems: document.querySelectorAll('.heatmap-view .heatmap-day-item').length,
      })`)) as { cells: number; drawerItems: number };
      assert(hmState.cells >= 365 && hmState.drawerItems === 3, `unexpected Heatmap state: ${JSON.stringify(hmState)}`);

      // 8. Lightbox view renders hero stage + filmstrip and steps cleanly
      await switchView("Lightbox", ".lightbox-view .lb-thumb");
      const lbBefore = (await cdp.eval(`document.querySelector('.lb-counter')?.textContent?.trim()`)) as string;
      await cdp.eval(`document.querySelector('.lb-nav.next')?.click()`);
      await cdp.eval(`new Promise(r => setTimeout(r, 80))`);
      const lbAfter = (await cdp.eval(`document.querySelector('.lb-counter')?.textContent?.trim()`)) as string;
      assert(lbBefore === "1 / 3" && lbAfter === "2 / 3", `unexpected Lightbox stepping: ${lbBefore} -> ${lbAfter}`);

      assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    cdp.close();
    console.log(`\nAll ${passed} E2E tests passed with 0 browser errors.`);
  } finally {
    cleanup();
  }
}

const asShards = process.env.E2E_SHARD === undefined && !process.env.E2E_ONLY && SHARD_COUNT > 1;
if (asShards) {
  runShards().then((code) => process.exit(code));
} else {
  run().catch((err) => {
    console.error("E2E FAILED:", err);
    process.exit(1);
  });
}
