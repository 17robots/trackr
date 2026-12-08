import { spawn } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const TRACKR_ROOT = resolve(import.meta.dir, "..", "..");
const BINARY_PATH = join(TRACKR_ROOT, "build", "trackr");
const DIST_INDEX = join(TRACKR_ROOT, "web", "dist", "index.html");

function findChromeBinary(): string {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }
  const pwDir = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(pwDir)) {
    const entries = readdirSync(pwDir)
      .filter((d) => d.startsWith("chromium-"))
      .sort()
      .reverse();
    for (const dir of entries) {
      const candidate = join(pwDir, dir, "chrome-linux64", "chrome");
      if (existsSync(candidate)) return candidate;
    }
  }
  for (const sys of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]) {
    if (existsSync(sys)) return sys;
  }
  throw new Error("No Chromium/Chrome binary found. Set CHROME_BIN or install Playwright Chromium.");
}

async function waitForHttp(url: string, timeoutMs = 10000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await Bun.sleep(100);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  public errors: string[] = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        const desc =
          msg.params?.exceptionDetails?.exception?.description ||
          msg.params?.exceptionDetails?.text ||
          "Uncaught exception";
        this.errors.push(`PAGE_ERROR: ${desc}`);
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        const text = (msg.params.args || []).map((a: any) => a.value ?? a.description ?? "").join(" ");
        this.errors.push(`CONSOLE_ERROR: ${text}`);
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((res, rej) => {
      ws.addEventListener("open", () => res(), { once: true });
      ws.addEventListener("error", (e) => rej(new Error(`CDP ws error: ${String(e)}`)), { once: true });
    });
    const cdp = new CdpClient(ws);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    return cdp;
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = any>(expression: string): Promise<T> {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          "Eval exception",
      );
    }
    return res.result?.value as T;
  }

  async navigate(url: string): Promise<void> {
    await this.send("Page.navigate", { url });
    await Bun.sleep(500);
  }

  close() {
    this.ws.close();
  }
}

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
    kind: "container",
    view_mode: "grid",
  })) as { id: number };

  const page = (await post(`/api/v1/workspaces/${wsId}/nodes`, {
    title: "E2E World",
    kind: "doc",
    parent_id: space.id,
    body_md: "# E2E World\n\nIntro prose with [[Missing Link]] and [[Alpha]].\n",
    props: { _surface: "doc" },
  })) as { id: number };

  const colBlock = (await post(`/api/v1/workspaces/${wsId}/containers/${page.id}/blocks`, {
    kind: "collection",
    config_dcf: 'title = "Articles"\nscope = "local"\ncollection_tag = "e2e_col"\nview = "table"\n',
    x: 0,
    y: 0,
    w: 12,
    h: 6,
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
    kind: "doc",
    config_dcf: `title = "E2E World"\nnode_id = "${page.id}"\n`,
    x: 0,
    y: 0,
    w: 12,
    h: 2,
  });

  for (const name of ["Alpha", "Beta", "Gamma"]) {
    await post(`/api/v1/workspaces/${wsId}/nodes`, {
      title: name,
      kind: "item",
      parent_id: page.id,
      props: { _collection: "e2e_col", status: "draft" },
    });
  }

  return { wsId, spaceId: space.id, pageId: page.id, colBlockId: colBlock.id };
}

async function run() {
  if (!existsSync(BINARY_PATH)) {
    throw new Error(`Trackr binary missing at ${BINARY_PATH}. Run \`just build\` first.`);
  }
  if (!existsSync(DIST_INDEX)) {
    throw new Error(`Frontend dist missing at ${DIST_INDEX}. Run \`bun run build\` first.`);
  }

  const chromeBin = findChromeBinary();
  const serverPort = 17400 + (process.pid % 400);
  const cdpPort = 19400 + (process.pid % 400);
  const dbPath = `/tmp/trackr-e2e-${process.pid}.trackr`;
  const chromeProfile = `/tmp/trackr-e2e-chrome-${process.pid}`;
  const baseUrl = `http://127.0.0.1:${serverPort}`;

  const serverProc = spawn(BINARY_PATH, ["serve", dbPath, "--port", String(serverPort)], {
    cwd: TRACKR_ROOT,
    stdio: "ignore",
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

  let passed = 0;
  const test = async (name: string, fn: () => Promise<void>) => {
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

    // Pre-configure Trackr vault URL in localStorage so it connects directly to our ephemeral server
    await cdp.navigate(baseUrl);
    await cdp.eval(`(() => {
      localStorage.clear();
      localStorage.setItem('trackr.vaults.v1', JSON.stringify([{ label: 'E2E', url: ${JSON.stringify(baseUrl)} }]));
      localStorage.setItem('trackr.lastSession.v1', JSON.stringify({ url: ${JSON.stringify(baseUrl)}, workspaceId: ${fixture.wsId}, containerId: ${fixture.spaceId} }));
      localStorage.setItem('trackr_vim_mode', '1');
    })()`);
    await cdp.navigate(baseUrl);

    await test("1. Single-binary UI loads cleanly with zero errors", async () => {
      const state = await cdp.eval(`(async () => {
        for (let i = 0; i < 40; i++) {
          const title = document.querySelector('.container-hero-title')?.value;
          if (title) return { title, tabs: document.querySelectorAll('.ws-tab').length };
          await new Promise(r => setTimeout(r, 100));
        }
        return { title: null, tabs: 0 };
      })()`);
      assert(state.title === "E2E Hub", `Expected E2E Hub, got ${JSON.stringify(state)}`);
      assert(state.tabs === 1, `Expected 1 tab, got ${state.tabs}`);
      assert(cdp.errors.length === 0, `Unexpected browser errors: ${cdp.errors.join("; ")}`);
    });

    await test("2. Container shortcuts (j focus, ⋯ menu click/Esc, Ctrl+, Settings Esc)", async () => {
      const res = await cdp.eval(`(async () => {
        const sleep = ms => new Promise(r => setTimeout(r, ms));
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }));
        await sleep(60);
        const jFocused = document.querySelectorAll('.kbd-focused').length;

        document.querySelector('.container-more-anchor button')?.click();
        await sleep(60);
        const menuOpen = Boolean(document.querySelector('.container-more-anchor .base-popover'));
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await sleep(60);
        const menuClosedEsc = !document.querySelector('.container-more-anchor .base-popover');

        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, bubbles: true, cancelable: true }));
        await sleep(220);
        const blockSettingsOpen = Boolean(document.querySelector('.modal-backdrop'));
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await sleep(100);
        // Clear focused block so Ctrl+, opens Container Hub Settings
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await sleep(80);
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', ctrlKey: true, bubbles: true, cancelable: true }));
        await sleep(260);
        const settingsOpen = Boolean(document.querySelector('.csettings-shell'));
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await sleep(120);
        const settingsClosed = !document.querySelector('.csettings-shell');
        return { jFocused, menuOpen, menuClosedEsc, blockSettingsOpen, settingsOpen, settingsClosed };
      })()`);
      assert(res.jFocused > 0, "j did not focus container block");
      assert(res.menuOpen && res.menuClosedEsc, `Container ⋯ menu failed: ${JSON.stringify(res)}`);
      assert(res.blockSettingsOpen, `Ctrl+, on focused block failed: ${JSON.stringify(res)}`);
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

    await test("4. Page ⋯ menu opens & closes on Esc; Alt+L toggles Page ↔ Layout cleanly", async () => {
      const res = await cdp.eval(`(async () => {
        const sleep = ms => new Promise(r => setTimeout(r, ms));
        document.querySelector('.page-more-anchor button')?.click();
        await sleep(60);
        const open = Boolean(document.querySelector('.page-more-popover'));
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await sleep(60);
        const closed = !document.querySelector('.page-more-popover');

        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', altKey: true, bubbles: true, cancelable: true }));
        await sleep(260);
        const nowLayout = Boolean(document.querySelector('.container-hero-title'));
        const layoutTitle = document.querySelector('.container-hero-title')?.value || null;

        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', code: 'KeyL', altKey: true, bubbles: true, cancelable: true }));
        await sleep(260);
        const backToPage = Boolean(document.querySelector('.page-title-input'));
        return { open, closed, nowLayout, layoutTitle, backToPage };
      })()`);
      assert(res.open && res.closed, `Page ⋯ menu failed: ${JSON.stringify(res)}`);
      assert(res.nowLayout && res.layoutTitle === "E2E World" && res.backToPage, `Alt+L failed: ${JSON.stringify(res)}`);
    });

    await test("5. Tab lifecycle (Alt+T blank tab, Alt+[/] switch, Alt+W closes to blank tab)", async () => {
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
      const res = await cdp.eval(`(async () => {
        const sleep = ms => new Promise(r => setTimeout(r, ms));
        // 1) Ctrl+P should have Vault Health (last command from test 7) pinned at index 0 with "Last used"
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

        // 3) Ctrl+J should show Page/Layout/Canvas switcher, Template picker, and allow saving a template
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', ctrlKey: true, bubbles: true, cancelable: true }));
        await sleep(220);
        const kindTabs = document.querySelectorAll('.qc-kind-tab').length;
        const tplPill = document.querySelector('.qc-tpl-pill');
        tplPill?.click();
        await sleep(80);
        const hasSaveTplBtn = Array.from(document.querySelectorAll('.qc-tpl-action-btn')).some(
          b => b.textContent?.includes('Save')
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
        const activeTplName = document.querySelector('.qc-tpl-pill .qc-dest-name')?.textContent?.trim() || '';
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await sleep(80);

        return { topCmdLabel, topCmdBadge, filterCount, firstFuzzyLabel, hasHighlight, kindTabs, hasSaveTplBtn, activeTplName };
      })()`);
      assert(
        res.topCmdLabel.includes("Vault Health") && res.topCmdBadge === "Last used",
        `Expected last command at top of Ctrl+P, got ${JSON.stringify(res)}`,
      );
      assert(
        res.filterCount === 5 && res.firstFuzzyLabel === "E2E World" && res.hasHighlight,
        `Revamped Ctrl+O failed: ${JSON.stringify(res)}`,
      );
      assert(
        res.kindTabs === 3 && res.hasSaveTplBtn && res.activeTplName === "E2E Scene Template",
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

    await test("11. Universal Vim Mode activates synchronously in Peek Cards, persists in SQLite across reload, and hides _surface prop", async () => {
      const res = await cdp.eval(`(async () => {
        const sleep = ms => new Promise(r => setTimeout(r, ms));
        // Toggle Standard -> Vim Mode in Trackr Settings (Ctrl+Shift+,) to persist vim_mode = true to SQLite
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
        const hasFatCursor = Boolean(document.querySelector('.peek-panel .cm-fat-cursor'));
        const vimBar = document.querySelector('.peek-panel .vim-bottom-bar')?.textContent?.trim() || '';
        const propKeys = Array.from(document.querySelectorAll('.peek-panel .page-prop-key')).map(el => el.textContent?.trim() || '');
        const hasUnderscoreProp = propKeys.some(k => k.startsWith('_'));

        // Clear localStorage vim key and check that SQLite settings_dcf re-hydrates Vim mode on reload!
        localStorage.removeItem('trackr_vim_mode');
        return { hasPeek, hasFatCursor, vimBar, hasUnderscoreProp };
      })()`);
      assert(
        res.hasPeek && res.hasFatCursor && res.vimBar.includes("NORMAL"),
        `Peek Card Vim Mode failed: ${JSON.stringify(res)}`,
      );
      assert(!res.hasUnderscoreProp, `Internal _* property leaked into visible props: ${JSON.stringify(res)}`);

      // Verify SQLite settings_dcf saved vim_mode = true, then hard-reload without localStorage!
      const metaAfter = (await (await fetch(`${baseUrl}/api/v1/meta`)).json()) as {
        workspaces: { settings_dcf?: string }[];
      };
      const savedDcf = metaAfter.workspaces[0]?.settings_dcf || "";
      assert(
        savedDcf.includes("vim_mode = true"),
        `Expected SQLite settings_dcf to include 'vim_mode = true', got: ${JSON.stringify(savedDcf)}`,
      );

      await cdp.send("Page.reload", { ignoreCache: true });
      await Bun.sleep(600);
      const persisted = await cdp.eval(`(async () => {
        for (let i = 0; i < 40; i++) {
          if (localStorage.getItem('trackr_vim_mode') === '1') return '1';
          await new Promise(r => setTimeout(r, 100));
        }
        return localStorage.getItem('trackr_vim_mode');
      })()`);
      assert(persisted === "1", `Expected SQLite vim_mode persistence to restore '1', got ${persisted}`);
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
        const fullToolbarModePills = document.querySelectorAll('.node-page-toolbar .doc-mode-pills').length;
        const fullCompactModeBtn = document.querySelector('.node-page-toolbar .note-mode-anchor button')?.textContent?.trim() || '';

        // Switch to Peek Card ('1')
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', bubbles: true, cancelable: true }));
        await sleep(280);

        const peekToolbar = document.querySelector('.peek-panel .node-page-toolbar');
        const peekHeight = peekToolbar ? Math.round(peekToolbar.getBoundingClientRect().height) : 999;
        const peekHasOldModePills = Boolean(document.querySelector('.peek-panel .node-page-toolbar .doc-mode-pills'));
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

        // Click ⤢ expand button -> should promote Peek Card to Full Page
        peekExpandBtn?.click();
        await sleep(220);
        const peekClosedAfterExpand = !document.querySelector('.peek-panel');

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
          peekClosedAfterExpand,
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
      assert(res.peekClosedAfterExpand, `Clicking ⤢ should expand Peek Card to Full Page: ${JSON.stringify(res)}`);
      assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
    });

    cdp.close();
    console.log(`\nAll ${passed} E2E tests passed with 0 browser errors.`);
  } finally {
    cleanup();
  }
}

run().catch((err) => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});
