import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { encodeFlatDcf } from "../../src/api";
import { BINARY_PATH, TRACKR_ROOT, assert, type startE2eEnvironment } from "../e2eHarness";

export type E2eEnv = Awaited<ReturnType<typeof startE2eEnvironment>>;

export const r71Spec = {
  version: 2,
  params: [{ id: "p1", key: "start", label: "Start", type: "date", defaultValue: "2026-01-01" }],
  sources: [{ id: "s1", name: "work", collectionTag: "r_work", dateField: "day", startDateParam: "start" }],
  style: {
    pageSize: "letter",
    orientation: "portrait",
    margins: "normal",
    theme: "clean",
    fontFamily: "sans",
    fontSize: 11,
    accentColor: "#000",
    currencySymbol: "$",
    showPageNumbers: false,
  },
  blocks: [
    { id: "b1", kind: "text", markdown: "Hours since {{start}}" },
    { id: "b2", kind: "items", sourceId: "s1", fields: "", showBody: false, layout: "sections" },
  ],
} as const;

export const FOCUS_DESC = `(() => {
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

export function createE2eHelpers(env: E2eEnv) {
  const { cdp, baseUrl, wsPath, api, post, listNodes, openPage } = env;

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
          x.children.length === 0 && !x.closest('.doc-gutter-grip') && x.getBoundingClientRect().width > 0) ?? el;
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

  const automationBlock = (def: Record<string, unknown>) => ({
    kind: "automation",
    config_dcf: encodeFlatDcf({
      title: String(def.name ?? "auto"),
      automation_json: JSON.stringify({ version: 2, enabled: true, inputs: [], ...def }),
    }),
  });

  const rawCall = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const walkKeys = async (keys: string[]) => {
    const trail: string[] = [];
    for (const key of keys) {
      const code = key === "j" ? "KeyJ" : key === "k" ? "KeyK" : key;
      const vk = key === "j" ? 74 : key === "k" ? 75 : 13;
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key,
        code,
        windowsVirtualKeyCode: vk,
        text: key === "Enter" ? "\r" : key,
      });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
      await Bun.sleep(160);
      trail.push(String(await cdp.eval(FOCUS_DESC)));
    }
    return trail;
  };

  const pressLevels = async (keys: string[]) => {
    const trail: string[] = [];
    for (const k0 of keys) {
      const ctrl = k0.startsWith("C-");
      const key = ctrl ? k0.slice(2) : k0;
      const code = key === "j" ? "KeyJ" : key === "k" ? "KeyK" : key;
      const vk = key === "j" ? 74 : key === "k" ? 75 : key === "Enter" ? 13 : 27;
      const text = ctrl ? {} : key === "Enter" ? { text: "\r" } : key.length === 1 ? { text: key } : {};
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key,
        code,
        windowsVirtualKeyCode: vk,
        ...(ctrl ? { modifiers: 2 } : {}),
        ...text,
      });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key,
        code,
        windowsVirtualKeyCode: vk,
        ...(ctrl ? { modifiers: 2 } : {}),
      });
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
    for (let n = 1; n <= rows; n++) {
      await post(`${wsPath}/nodes`, {
        title: `${title} ${n}`,
        parent_id: parent,
        props: { _collection: slug, status: "open" },
      });
    }
    return b.id;
  };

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
      try {
        rmSync(p, { recursive: true, force: true });
      } catch {}
    }
  };

  // The shared body: a page's text with its blocks.
  const nodeBody = async (id: number) =>
    String(((await api("GET", `${wsPath}/nodes/${id}`)) as { body_md: string }).body_md ?? "");

  const pageBlockIds = async (id: number) => {
    const res = (await api("GET", `${wsPath}/containers/${id}/blocks`)) as any;
    return ((Array.isArray(res) ? res : res.blocks) as { id: number; kind: string }[])
      .filter((b) => b.kind === "collection")
      .map((b) => b.id);
  };

  const collectionBlock = async (host: number, title: string) =>
    (
      (await post(`${wsPath}/containers/${host}/blocks`, {
        kind: "collection",
        config_dcf: encodeFlatDcf({
          title,
          scope: "local",
          collection_tag: title.toLowerCase().replace(/\W+/g, "_"),
          view: "table",
        }),
      })) as { id: number }
    ).id;

  const pressShift = async (k: string) => {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: k,
      code: "Key" + k,
      windowsVirtualKeyCode: k.charCodeAt(0),
      text: k,
      modifiers: 8,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: k,
      code: "Key" + k,
      windowsVirtualKeyCode: k.charCodeAt(0),
      modifiers: 8,
    });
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

  // A real key press, so focus and the page's own key handlers see it as a user's.
  const tapKey = async (k: string, wait = 300) => {
    const named: Record<string, [string, number]> = {
      Escape: ["Escape", 27],
      Enter: ["Enter", 13],
      ArrowDown: ["ArrowDown", 40],
      ArrowUp: ["ArrowUp", 38],
    };
    const [code, vk] = named[k] ?? ["Key" + k.toUpperCase(), k.toUpperCase().charCodeAt(0)];
    const text = k === "Enter" ? "\r" : k.length === 1 ? k : "";
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: k,
      code,
      windowsVirtualKeyCode: vk,
      ...(text ? { text } : {}),
    });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
    await Bun.sleep(wait);
  };

  const canvasJson = (cards: number) =>
    JSON.stringify(
      {
        nodes: Array.from({ length: cards }, (_, i) => ({
          id: `c${i}`,
          type: "text",
          text: `Card ${i}`,
          x: i * 300,
          y: 0,
          width: 250,
          height: 140,
        })),
        edges: [],
      },
      null,
      "\t",
    );

  const where = () =>
    cdp.eval(`(() => {
      const a = document.activeElement;
      return a?.closest?.('.cd-viewport') ? 'diagram' : a?.closest?.('.page-body-prose') ? 'text' : a?.closest?.('.base-wrap') ? 'rows' : (a?.tagName ?? 'none');
    })()`) as Promise<string>;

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

  const rowState = () =>
    cdp.eval(`(() => [...document.querySelectorAll('.cm-embed-slot .doc-row')].map((row) =>
      [...row.querySelectorAll(':scope > .doc-col')].map((col) => ({
        flex: col.style.flex.split(' ')[0],
        ids: [...col.querySelectorAll(':scope > [data-block-id]')].map((el) => Number(el.getAttribute('data-block-id'))),
      }))))()`) as Promise<{ flex: string; ids: number[] }[][]>;

  const focusLine = (line: number) =>
    cdp.eval(`(() => {
      const c = document.querySelector('.page-editor-wrap .cm-content');
      const v = c?.cmView?.view ?? c?.cmTile?.view ?? c?.cmTile?.root?.view;
      if (!v) return false;
      v.focus();
      v.dispatch({ selection: { anchor: v.state.doc.line(${line}).to } });
      return true;
    })()`);

  // Runs a command-palette command by its exact label.
  const runPaletteCommand = (label: string) =>
    cdp.eval(`(async () => {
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

  const templatesTitled = async (title: string) => {
    const all = await listNodes();
    const byId = new Map<number, any>(all.map((n) => [n.id, n]));
    const folder = all.find(
      (n) =>
        n.parent_id === null &&
        !n.props?._trashed &&
        String(n.title ?? "").trim().toLowerCase() === "templates",
    );
    const inTemplatesFolder = (n: any): boolean => {
      if (!folder) return false;
      let cur = n.parent_id;
      const seen = new Set<number>();
      while (cur != null && !seen.has(cur)) {
        if (cur === folder.id) return true;
        seen.add(cur);
        cur = byId.get(cur)?.parent_id ?? null;
      }
      return false;
    };
    return all.filter(
      (n) =>
        n.title === title &&
        !n.props?._trashed &&
        (inTemplatesFolder(n) || String(n.props?._page_template ?? "") === "true"),
    );
  };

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
    const r = spawnSync(BINARY_PATH, ["user", "add", dir, name, ...flags], {
      cwd: TRACKR_ROOT,
      encoding: "utf8",
      env: { ...process.env, TRACKR_PASSWORD: password },
    });
    if (r.status !== 0) throw new Error(`trackr user add ${name} failed: ${r.stderr}`);
  };

  const vaultShown = () =>
    safeEval(
      `({ href: location.href, vault: document.querySelector('.vault-name')?.textContent ?? '', login: !!document.querySelector('.login-card') })`,
      { href: "", vault: "", login: false },
    );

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
      else if (rm)
        out.push(
          `[${rm[1]
            .split(" ")
            .map((c) => c.split(":")[1].split(",").map(name).join(","))
            .join("|")}]`,
        );
      else out.push(l.startsWith(prefix) ? l.slice(prefix.length) : l);
    }
    return out.join(" / ");
  };

  const rowSelected = () =>
    safeEval(
      `(() => {
      const s = document.activeElement;
      if (!s?.classList?.contains('cm-embed-slot')) return s === document.body ? 'body' : 'none';
      const cell = s.querySelector('[data-block-id].kbd-focused');
      return cell ? cell.getAttribute('data-block-id') : 'slot:' + s.dataset.embedBlockId;
    })()`,
      "none",
    );

  const selectInRow = async (id: number) => {
    await cdp.eval(
      `document.querySelector('.page-editor-wrap .md-cm-host').dispatchEvent(new CustomEvent('trackr:editor-select-block', { detail: { blockId: ${id} } }))`,
    );
    await Bun.sleep(150);
  };

  const pressDelete = async () => {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Delete",
      code: "Delete",
      windowsVirtualKeyCode: 46,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Delete",
      code: "Delete",
      windowsVirtualKeyCode: 46,
    });
    await Bun.sleep(200);
  };

  const pressUndo = async () => {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "z",
      code: "KeyZ",
      windowsVirtualKeyCode: 90,
      modifiers: 2,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "z",
      code: "KeyZ",
      windowsVirtualKeyCode: 90,
      modifiers: 2,
    });
  };

  const confirmShown = () => safeEval(`document.querySelector('.modal-backdrop .modal')?.textContent ?? ''`, "");

  // Evaluates an async browser snippet with `files` (Blob[]) and `names` (string[]) captured from
  // URL.createObjectURL + anchor.click downloads, restoring the real globals in finally.
  const evalWithDownloads = (body: string) =>
    cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      ${captureDownloadsSnippet(body)}
    })()`);

  // Dispatches a DataTransfer dragstart -> dragover -> drop -> dragend sequence between two selectors.
  const dragAndDrop = (
    fromSel: string,
    toSel: string,
    opts: {
      xFrac?: number;
      yFrac?: number;
      maxYOffset?: number;
      waitForFrom?: boolean;
      delayMs?: number;
      includeEnter?: boolean;
      returnTargetClass?: boolean;
    } = {},
  ) =>
    cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      let from = document.querySelector(${JSON.stringify(fromSel)});
      if (${Boolean(opts.waitForFrom)}) {
        for (let i = 0; i < 40 && !from; i++) { await sleep(100); from = document.querySelector(${JSON.stringify(fromSel)}); }
      }
      const to = document.querySelector(${JSON.stringify(toSel)});
      if (!from || !to) return 'missing ' + (from ? 'target' : 'row');
      const dt = new DataTransfer();
      from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await sleep(${opts.delayMs ?? 50});
      const r = to.getBoundingClientRect();
      const dy = ${opts.maxYOffset !== undefined ? `Math.min(${opts.maxYOffset}, r.height * ${opts.yFrac ?? 0.5})` : `r.height * ${opts.yFrac ?? 0.5}`};
      const at = { clientX: r.left + r.width * ${opts.xFrac ?? 0.95}, clientY: r.top + dy };
      if (${Boolean(opts.includeEnter)}) {
        to.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
      }
      to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
      await sleep(${opts.delayMs ?? 50});
      const hint = to.className;
      to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
      from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
      return ${opts.returnTargetClass ? "hint" : "'ok'"};
    })()`);

  return {
    ...env,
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
    fill,
    safeEval,
    shot,
    addAccount,
    vaultShown,
    groupState,
    clickIn,
    rowShape,
    rowSelected,
    selectInRow,
    pressDelete,
    pressUndo,
    confirmShown,
    evalWithDownloads,
    dragAndDrop,
  };
}

/** Browser-side JS snippet that intercepts URL.createObjectURL + anchor downloads around `body`. */
export function captureDownloadsSnippet(body: string): string {
  return `
      const files = [];
      const names = [];
      const realCreate = URL.createObjectURL;
      URL.createObjectURL = (blob) => { files.push(blob); return realCreate.call(URL, blob); };
      const realClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) { names.push(this.download); return; } return realClick.call(this); };
      try {
        ${body}
      } finally {
        URL.createObjectURL = realCreate;
        HTMLAnchorElement.prototype.click = realClick;
      }`;
}

export type E2eFullCtx = ReturnType<typeof createE2eHelpers>;
