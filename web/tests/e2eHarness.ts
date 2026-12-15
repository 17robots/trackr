import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { encodeFlatDcf, parseFlatDcf } from "../src/api";
import { CdpClient, findChromeBinary, waitForHttp } from "./cdp";

export const TRACKR_ROOT = resolve(import.meta.dir, "..", "..");
export const BINARY_PATH = join(TRACKR_ROOT, "build", "trackr");
export const DIST_INDEX = join(TRACKR_ROOT, "web", "dist", "index.html");
export const SHARD_COUNT = Math.max(1, Number(process.env.E2E_SHARDS ?? 8) || 8);

export function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

export interface E2eFixture {
  wsId: number;
  spaceId: number;
  pageId: number;
  colBlockId: number;
}

export interface E2eSuiteCtx {
  cdp: CdpClient;
  baseUrl: string;
  wsPath: string;
  fixture: E2eFixture;
  api: (method: string, path: string, body?: unknown) => Promise<unknown>;
  post: (path: string, body: unknown) => Promise<unknown>;
  listNodes: () => Promise<any[]>;
  patchBlockConfig: (containerId: number, blockId: number, patch: Record<string, string | null>) => Promise<void>;
  resetBrowserState: () => Promise<void>;
  openPage: (nodeId: number) => Promise<void>;
  tableBlock: (host: number, title: string, parent: number, rows: number) => Promise<number>;
  test: (name: string, fn: () => Promise<void>) => Promise<void>;
}

export async function seedFixture(baseUrl: string): Promise<E2eFixture> {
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

// How long a test took (seconds) when it takes clearly longer than most
// (about 3 s): the shards are balanced with these.
const SLOW_TESTS: Record<number, number> = {
  19: 9, 27: 6, 49: 6, 61: 7, 77: 7, 78: 7, 81: 12, 82: 6, 86: 10, 87: 7, 90: 19, 98: 7, 99: 19,
  102: 7, 109: 12, 111: 7, 117: 5, 119: 7, 120: 6, 138: 11, 139: 9, 141: 12, 151: 18, 152: 31, 153: 24,
  155: 10, 157: 6, 158: 14, 160: 11, 161: 5, 162: 5,
};

/** Which shard runs each test (by its number): the slowest first, each to the least loaded shard. */
export function shardPlan(count: number, sourcePaths: string[]): Map<number, number> {
  const nums: number[] = [];
  for (const p of sourcePaths) {
    const source = readFileSync(p, "utf8");
    for (const m of source.matchAll(/await (?:ctx\.)?test\("(\d+)\./g)) {
      nums.push(Number(m[1]));
    }
  }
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
export async function runShards(entryPath: string): Promise<number> {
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
        const child = spawn(process.execPath, [entryPath], {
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

export async function startE2eEnvironment(sourcePaths: string[]) {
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
  const plan = shard === null ? null : shardPlan(SHARD_COUNT, sourcePaths);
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

  const resetBrowserState = async () => {
    await cdp.navigate(`${baseUrl}/api/v1/meta`);
    await cdp.eval(`(() => {
      localStorage.clear();
      localStorage.setItem('trackr.vaults.v1', JSON.stringify([{ label: 'E2E', url: ${JSON.stringify(baseUrl)} }]));
      localStorage.setItem('trackr.lastSession.v1', JSON.stringify({ url: ${JSON.stringify(baseUrl)}, workspaceId: ${fixture.wsId}, containerId: ${fixture.spaceId} }));
      localStorage.setItem('trackr_vim_mode', '1');
    })()`);
  };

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

  return {
    cdp,
    baseUrl,
    dbPath,
    serverPort,
    cdpPort,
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
    getPassed: () => passed,
    cleanup,
  };
}
