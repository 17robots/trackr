// Computed-style snapshot of the web UI, for proving a CSS refactor changes nothing.
//
//   bun tests/style-snapshot.ts capture <out.json> [--db <file.trackr>] [--dist <dir>]
//   bun tests/style-snapshot.ts diff <before.json> <after.json>
//
// `capture` copies the database (default: ../dev.trackr, so real content is
// covered), serves the built UI from --dist (default: web/dist), opens a fixed
// list of scenes in headless Chromium and records the computed style of every
// element and its ::before / ::after. The scenes cover every page in the
// database, every collection view type, the main dialogs, every theme and a
// phone-width viewport. Hover and focus states are not covered.
//
// Typical use: capture before.json, change the CSS, `bun run build`, capture
// after.json, then diff. Capture twice without changes to see the noise floor.

import { spawn } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { encodeFlatDcf, parseFlatDcf } from "../src/api";
import { CdpClient, findChromeBinary, waitForHttp } from "./cdp";

const TRACKR_ROOT = resolve(import.meta.dir, "..", "..");
const BINARY_PATH = join(TRACKR_ROOT, "build", "trackr");
const VIEW_TYPES = ["table", "cards", "board", "list", "calendar", "timeline", "tracker", "chart"];
const THEMES = ["notion", "notion-light", "graphite", "nordic", "rosepine", "paper"];

interface SceneShot {
  styles: string[];
  els: [string, number][];
}
type Snapshot = Record<string, SceneShot>;

// Runs in the page: computed style of every element, deduplicated.
const CAPTURE_JS = `(() => {
  const styles = [];
  const index = new Map();
  const els = [];
  const styleId = (cs) => {
    const parts = [];
    for (let i = 0; i < cs.length; i++) {
      const p = cs[i];
      parts.push(p + ":" + cs.getPropertyValue(p));
    }
    // Custom properties come back in no fixed order, so sort.
    const s = parts.sort().join(";");
    let id = index.get(s);
    if (id === undefined) { id = styles.length; styles.push(s); index.set(s, id); }
    return id;
  };
  const walk = (el, path) => {
    els.push([path, styleId(getComputedStyle(el))]);
    for (const pseudo of ["::before", "::after"]) {
      const cs = getComputedStyle(el, pseudo);
      if (cs.content !== "none" && cs.content !== "normal") els.push([path + pseudo, styleId(cs)]);
    }
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
      els.push([path + "::placeholder", styleId(getComputedStyle(el, "::placeholder"))]);
    }
    const seen = new Map();
    for (const child of el.children) {
      const sig = child.tagName.toLowerCase() + [...child.classList].sort().map((c) => "." + c).join("");
      const n = (seen.get(sig) || 0) + 1;
      seen.set(sig, n);
      walk(child, path + ">" + sig + "[" + n + "]");
    }
  };
  walk(document.documentElement, "html");
  return { styles, els };
})()`;

async function capture(outPath: string, dbSource: string, distDir: string) {
  const scratch = `/tmp/trackr-style-${process.pid}`;
  mkdirSync(join(scratch, "web"), { recursive: true });
  symlinkSync(distDir, join(scratch, "web", "dist"));
  const dbPath = join(scratch, "snap.trackr");
  const backup = Bun.spawnSync(["sqlite3", dbSource, `.backup '${dbPath}'`]);
  if (backup.exitCode !== 0) throw new Error(`sqlite3 backup failed: ${backup.stderr}`);

  const serverPort = 18400 + (process.pid % 400);
  const cdpPort = 20400 + (process.pid % 400);
  const baseUrl = `http://127.0.0.1:${serverPort}`;
  const serverProc = spawn(BINARY_PATH, ["serve", dbPath, "--port", String(serverPort)], { cwd: scratch, stdio: "ignore" });
  const chromeProc = spawn(
    findChromeBinary(),
    ["--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${join(scratch, "chrome")}`, "--window-size=1280,820", "about:blank"],
    { stdio: "ignore" },
  );

  try {
    await waitForHttp(`${baseUrl}/api/v1/meta`);
    await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`);
    const targets = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()) as any[];
    const cdp = await CdpClient.connect((targets.find((t) => t.type === "page") ?? targets[0]).webSocketDebuggerUrl);

    const api = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`${method} ${path} failed: ${r.status} ${await r.text()}`);
      return r.json();
    };
    const ws = ((await api("GET", "/api/v1/workspaces")) as any).workspaces[0];
    const wsPath = `/api/v1/workspaces/${ws.id}`;
    const nodes = ((await api("GET", `${wsPath}/nodes`)) as any).nodes as any[];
    const blocks = ((await api("GET", `${wsPath}/blocks`)) as any).blocks as any[];
    const pages = nodes.filter((n) => n.kind !== "item").sort((a, b) => a.id - b.id);
    const home = pages.find((n) => n.kind === "container") ?? pages[0];
    const firstDoc = pages.find((n) => n.kind === "doc") ?? home;
    const items = nodes.filter((n) => n.kind === "item").sort((a, b) => a.id - b.id).slice(0, 3);

    const snapshot: Snapshot = {};
    const shoot = async (
      name: string,
      nodeId: number,
      opts: { theme?: string; width?: number; keys?: { key: string; code: string; modifiers?: number }[] } = {},
    ) => {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: opts.width ?? 1280, height: 820, deviceScaleFactor: 1, mobile: false,
      });
      await cdp.navigate(`${baseUrl}/api/v1/meta`);
      await cdp.eval(`(() => {
        localStorage.clear();
        localStorage.setItem('trackr.vaults.v1', JSON.stringify([{ label: 'Snap', url: ${JSON.stringify(baseUrl)} }]));
        localStorage.setItem('trackr.lastSession.v1', JSON.stringify({ url: ${JSON.stringify(baseUrl)}, workspaceId: ${ws.id}, containerId: ${home.id} }));
        localStorage.setItem('trackr.theme.v2', ${JSON.stringify(opts.theme ?? "notion")});
      })()`);
      await cdp.navigate(`${baseUrl}/#node/${nodeId}`);
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline && !(await cdp.eval<boolean>(`Boolean(document.querySelector('.ws-tab'))`))) {
        await Bun.sleep(100);
      }
      await Bun.sleep(1200);
      for (const k of opts.keys ?? []) {
        const base = { key: k.key, code: k.code, modifiers: k.modifiers ?? 0 };
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...base, text: k.modifiers ? undefined : k.key });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
        await Bun.sleep(600);
      }
      snapshot[name] = await cdp.eval<SceneShot>(CAPTURE_JS);
      process.stdout.write(`  ${name}: ${snapshot[name].els.length} elements\n`);
    };

    for (const n of pages) await shoot(`page ${n.id} ${n.title}`, n.id);
    for (const n of items) await shoot(`item ${n.id} ${n.title}`, n.id);

    const ALT = 1, CTRL = 2, SHIFT = 8;
    const overlays: [string, { key: string; code: string; modifiers?: number }[]][] = [
      ["quick open", [{ key: "o", code: "KeyO", modifiers: CTRL }]],
      ["command palette", [{ key: "p", code: "KeyP", modifiers: CTRL }]],
      ["quick capture", [{ key: "j", code: "KeyJ", modifiers: CTRL }]],
      ["app settings", [{ key: "<", code: "Comma", modifiers: CTRL | SHIFT }]],
      ["shortcuts", [{ key: "?", code: "Slash", modifiers: SHIFT }]],
      ["move dialog", [{ key: "m", code: "KeyM", modifiers: ALT }]],
    ];
    for (const [name, keys] of overlays) await shoot(`overlay ${name}`, home.id, { keys });
    for (const [name, keys] of overlays.slice(0, 2)) await shoot(`overlay ${name} on page`, firstDoc.id, { keys });

    for (const theme of THEMES) {
      await shoot(`theme ${theme} home`, home.id, { theme });
      await shoot(`theme ${theme} page`, firstDoc.id, { theme });
      await shoot(`theme ${theme} palette`, home.id, { theme, keys: overlays[1][1] });
    }
    await shoot("narrow home", home.id, { width: 390 });
    await shoot("narrow page", firstDoc.id, { width: 390 });

    // Last, because it rewrites one collection block: show it in every view type.
    const col = blocks.find((b) => b.kind === "collection" && pages.some((p) => p.id === b.container_id));
    if (col) {
      const cfg = parseFlatDcf(col.config_dcf);
      let fields: any[] = [];
      try { fields = JSON.parse(cfg.fields_json || "[]"); } catch {}
      const fieldOf = (...types: string[]) => fields.find((f) => types.includes(f.type ?? f.widget))?.name;
      const dateField = fieldOf("date");
      const groupField = fieldOf("select", "status");
      for (const type of VIEW_TYPES) {
        const view = {
          id: `snap_${type}`, name: type, type, filters: [], sortField: "title", sortDir: "asc",
          groupBy: groupField, dateField, startDateField: dateField, chartGroupBy: groupField,
        };
        const next: Record<string, string> = { ...cfg, views_json: JSON.stringify([view]), active_view: view.id };
        delete next.collapsed;
        await api("POST", `${wsPath}/containers/${col.container_id}/blocks`, {
          id: col.id, kind: col.kind, config_dcf: encodeFlatDcf(next),
        });
        await shoot(`view ${type}`, col.container_id);
      }
    }

    await Bun.write(outPath, JSON.stringify(snapshot));
    console.log(`Wrote ${Object.keys(snapshot).length} scenes to ${outPath}`);
    cdp.close();
  } finally {
    try { serverProc.kill("SIGKILL"); } catch {}
    try { chromeProc.kill("SIGKILL"); } catch {}
    rmSync(scratch, { recursive: true, force: true });
  }
}

function styleMap(s: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const part of s.split(";")) {
    const i = part.indexOf(":");
    m.set(part.slice(0, i), part.slice(i + 1));
  }
  return m;
}

async function diff(aPath: string, bPath: string): Promise<number> {
  const a = (await Bun.file(aPath).json()) as Snapshot;
  const b = (await Bun.file(bPath).json()) as Snapshot;
  let changedScenes = 0;
  for (const scene of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const sa = a[scene];
    const sb = b[scene];
    if (!sa || !sb) {
      console.log(`## ${scene}: only in ${sa ? "before" : "after"}`);
      changedScenes++;
      continue;
    }
    const norm = (st: string) => st.split(";").sort().join(";");
    const ea = new Map(sa.els.map(([k, i]) => [k, norm(sa.styles[i])]));
    const eb = new Map(sb.els.map(([k, i]) => [k, norm(sb.styles[i])]));
    const lines: string[] = [];
    let count = 0;
    for (const key of new Set([...ea.keys(), ...eb.keys()])) {
      const va = ea.get(key);
      const vb = eb.get(key);
      if (va === vb) continue;
      // The CodeMirror cursor sits at sub-pixel offsets that vary run to run.
      if (key.includes(".cm-cursor")) continue;
      count++;
      if (lines.length >= 40) continue;
      if (va === undefined || vb === undefined) {
        lines.push(`  ${va === undefined ? "+" : "-"} ${key}`);
        continue;
      }
      const ma = styleMap(va);
      const mb = styleMap(vb);
      const props = [...new Set([...ma.keys(), ...mb.keys()])].filter((p) => ma.get(p) !== mb.get(p));
      lines.push(`  ~ ${key}`);
      for (const p of props.slice(0, 8)) lines.push(`      ${p}: ${ma.get(p)} -> ${mb.get(p)}`);
    }
    if (count > 0) {
      changedScenes++;
      console.log(`## ${scene}: ${count} element(s) differ`);
      console.log(lines.join("\n"));
    }
  }
  console.log(changedScenes === 0 ? "No differences." : `${changedScenes} scene(s) differ.`);
  return changedScenes === 0 ? 0 : 1;
}

const [cmd, ...args] = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? resolve(args[i + 1]) : fallback;
};
if (cmd === "capture" && args[0]) {
  await capture(resolve(args[0]), flag("--db", join(TRACKR_ROOT, "dev.trackr")), flag("--dist", join(TRACKR_ROOT, "web", "dist")));
} else if (cmd === "diff" && args.length === 2) {
  process.exit(await diff(args[0], args[1]));
} else {
  console.error("usage: bun tests/style-snapshot.ts capture <out.json> [--db <file>] [--dist <dir>]\n       bun tests/style-snapshot.ts diff <before.json> <after.json>");
  process.exit(2);
}
