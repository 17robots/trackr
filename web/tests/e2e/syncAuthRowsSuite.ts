import { spawn, spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { encodeFlatDcf, parseFlatDcf } from "../../src/api";
import { waitForHttp } from "../cdp";
import { BINARY_PATH, TRACKR_ROOT, assert } from "../e2eHarness";
import { FOCUS_DESC, type E2eFullCtx } from "./helpers";

export async function runSyncAuthRowsSuite(ctx: E2eFullCtx) {
  const {
    cdp,
    extraPort,
    fixture,
    wsPath,
    api,
    post,
    openPage,
    test,
    getNode,
    isTrashed,
    blocksOf,
    blockMenuPick,
    pressKey,
    sidebarDelete,
    extraServer,
    runCli,
    until,
    removeVault,
    nodeBody,
    collectionBlock,
    rowPage,
    focusLine,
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
  } = ctx;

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

}
