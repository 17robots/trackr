# Trackr

**Local-first Markdown notes, knowledge graph, structured collections, dashboards, and rich blocks — in one fast native binary.**

Written in **Dyn** (`dyn-orm` + **DCF** schema engine) with an embedded **SolidJS 2.0** UI and a native **Expo / React Native** mobile app.

## Key Capabilities

- **Local-First Markdown & Knowledge Graph:** Plain Markdown notes, wikilinks (`[[Page]]`), backlinks, hover previews, interactive graph view, multi-column prose layouts, split panes, tabs, and optional two-way Markdown folder mirroring.
- **Structured Collections (17 Views):** Table, Board, Cards, List, Calendar, Timeline, Chronicle, Matrix, Tree, Graph, Heatmap, Lightbox, Tracker, Chart, Feed, Split, and Atlas — with **automatic Two-Way Relations**, **collapsible Table/List grouping with per-group rollups**, **expandable Sub-items with completion badges**, formulas, rollups, and reusable DCF Models.
- **Local-First & BYOK AI:** Built-in official packs for **Ollama / LM Studio** (zero-auth local network), **Claude (Anthropic)**, **OpenAI**, and **Gemini (Google)**. Includes inline `/ai` slash commands (desktop/web) + `✦ AI` note assistant (mobile), **Ask Vault** Q&A with FTS5/BM25 retrieval and clickable `[[Page]]` citations, and `ai_prompt` automation steps.
- **Visual Canvas:** Infinite canvas with collapsible styled groups, embedded live note cards, and straight / curved / orthogonal connectors.
- **Integrations, Automations & 1-Click Starter Recipes:** 14 official declarative JSON integration packs + community pack registry (`17robots/trackr-integrations`), home-server OAuth2/Bearer connections, scheduled & event-driven automations, and 1-click starter recipes.
- **Publishing, Multi-Vault Sync & MCP:** Publish selected pages or sites (`Trackr Publish`, private/draft notes never leave your device), keep offline synced copies across devices, and connect any AI agent via built-in stdio **MCP** (`trackr mcp`).

## Architecture

- **`core/`** — Pure Dyn library engine (zero HTTP, zero UI). Owns Workspaces, Models (DCF schema seam), unified Pages (each drawn as a text, canvas or collection view; a page's Markdown body places its Blocks in rows of up to four columns with `:::trackr-row 6:12,13 6:14:::` lines), typed + ad-hoc Properties, Local & Global Collection queries, and `events_log`.
- **`desktop/`** — `trackr-desktop`, the primary self-contained native desktop app (GTK 3 + WebKitGTK 4.1 on Linux, Cocoa + WKWebView on macOS, Win32 + WebView2 on Windows) with the vault server and built UI compiled right into the binary, supporting native `Ctrl/⌘` tab & file shortcuts (`⌘N`, `⌘T`, `⌘W`, `⌘⇧T`, `⌘1–9`, `Ctrl+Tab`, `⌘D`, `⌘M`, `⌘O`, `⌘P`).
- **`mobile/`** — Native Expo mobile app syncing with local/LAN/Tailscale or relay vaults.
- **`web/`** — SolidJS 2.0 UI bundle embedded into `trackr-desktop` (and optionally served by `trackr serve` for self-hosted remote browser access and public read-only share links, with `Alt+…` fallbacks for browser-reserved keys).
- **`server/`** — Thin multi-worker HTTP server (`std/net/http/evented`) exposing `/api/v1` for desktop, mobile, sync, CLI, and MCP clients.
- **`cli/` + `main.dyn`** — Single native `trackr` binary talking directly to `core/` or launching `server/`.

## Install with mise

Install both `trackr` (CLI/server) and `trackr-desktop` on Linux, macOS, or Windows with [mise](https://mise.jdx.dev):

```sh
mise use -g github:17robots/trackr
```

Or pin it in `mise.toml` (see [mise.example.toml](mise.example.toml)).

## Desktop app

`trackr-desktop` embeds both the Trackr server and the built web UI, so it runs as a single self-contained executable with no external `web/dist` folder required. On Linux it needs GTK 3 and WebKitGTK 4.1 (`webkit2gtk-4.1` on Arch, `libwebkit2gtk-4.1-0` on Debian/Ubuntu).

```sh
just desktop                            # build everything, open this computer's vaults
just desktop vault=~/Notes              # open the vaults in another folder
just desktop vault=~/Notes/work.trackr  # open one vault (its folder's others are listed too)
just install-desktop                    # install to ~/.local (binaries, icon, .trackr MIME, app menu)
just package-linux                      # build downloadable Linux tar.gz (+ AppImage with appimagetool)
just test-desktop                       # headless smoke test (private gamescope display)
```

- `trackr-desktop` opens this computer's vaults: `~/Trackr` when it holds any `.trackr` file, else `$XDG_DATA_HOME/trackr/vaults` (`~/.local/share/trackr/vaults` on Linux, `~/Library/Application Support/Trackr/vaults` on macOS, `%LOCALAPPDATA%\Trackr\vaults` on Windows). It spawns itself internally as a local `--vaults --desktop` server on `127.0.0.1` only (**This computer** in the vault menu) and stops it when the window closes.
- **Local, remote, and offline copies in one window:** opening an online-only vault on another server keeps the desktop window on its local origin (`127.0.0.1`), so **This computer**, your saved servers, **Keep offline copy**, and **+ Open file…** stay available at all times. Saved servers, login tokens, and your last open vault persist across restarts in `<vaults-dir>/.trackr-desktop.json`.
- **Open any `.trackr` file or folder:** use **+ Open file…** in the vault menu (with native file/folder picker or path entry) to mount any `.trackr` file or folder live without copying it; **Unlink file** removes it from the list without deleting the file on disk.
- **Rename vaults live:** click the pencil icon next to any local or remote vault in the **Vaults & Servers** switcher (`PATCH /api/v1/vaults/NAME`) to update its display title in place while keeping its `/v/NAME/` address, `.trackr` file, memberships, and offline copies intact.
- `trackr-desktop FOLDER` or `trackr-desktop FOLDER/NAME.trackr` opens that folder/vault directly; `trackr-desktop --url URL` opens a remote server with no local process.
- Pushing a `v*` tag triggers `.github/workflows/release.yml` to build and publish Linux (`AppImage` + `.tar.gz`), macOS (`.dmg`), Windows (`.zip`), and standalone headless `trackr` server binaries with `SHA256SUMS.txt` on GitHub Releases.
- Set `TRACKR_DEVTOOLS=1` to enable the web inspector.

### A server with several vaults

```sh
./build/trackr serve --vaults ~/Trackr --port 7331
```

Every `~/Trackr/NAME.trackr` becomes a vault at `http://127.0.0.1:7331/v/NAME/`, with NAME in lowercase: `Personal.trackr` is `/v/personal/` (file names use letters, digits, `-` and `_`, at most 48; new vaults get lowercase file names). Two files that differ only in case would be the same vault, so the lowercase one opens (else the first in byte order) and the server says which file it skipped. That address opens that vault, with the same API under `/v/NAME/api/v1/...`. `/` opens the first vault, and an empty folder gets a `Personal` vault. `GET /api/v1/vaults` lists them, and `POST /api/v1/vaults` with `{"name": "Work"}` creates `work.trackr`.

#### Accounts

A vault server can have accounts, kept in `~/Trackr/.trackr-server.db`, apart from the vaults. With none, every vault is open, which is only allowed while the server listens on this computer alone. Once there is an account, a vault's API needs a signed-in member of that vault (an owner or an editor) or an admin. Its page still loads and shows a sign-in form.

- Started with `--host 0.0.0.0` and no accounts, the server prints a one-time setup code. The first person to open it in a browser or add it in `trackr-desktop` enters that code to create the admin, who becomes owner of the existing vaults.
- From the command line: `trackr user add ~/Trackr ann --admin` (password from `TRACKR_PASSWORD` or stdin), `trackr user grant ~/Trackr bob work`, `trackr user list ~/Trackr`, `trackr user passwd`, `trackr user remove`.
- **Self-registration & invite codes:** disabled by default. Admins can open **Users… → Signup & Invites** on any server card to create single-use, multi-use, or unlimited invite codes/links (`/#invite=CODE`, targeting either a new personal vault or an existing vault + role) or toggle **Allow anyone to create an account** (`PATCH /api/v1/server/settings`, or start with `--allow-signup`). Open signups automatically get their own private personal vault and cannot see other vaults unless added via **Members…**.
- Sign in with `POST /api/v1/auth/login` `{"username", "password"}` or register with `POST /api/v1/auth/register` `{"username", "password", "invite"?}`. Both set a session cookie and return a token that works as `Authorization: Bearer`.
- Admins manage accounts under **Users…** (`/api/v1/users`): who is an admin, who may create vaults, and who may make API keys for MCP. Every signed-in user can open **Account…** (or click their username badge) to change their own password (`/api/v1/auth/password`) and create or revoke their own MCP API keys (`/api/v1/auth/keys`, `tka_…`).
- Owners and admins manage a vault's members under **Members…** (`/api/v1/vaults/NAME/members`). A vault keeps at least one owner, and the server keeps at least one active admin.
- A vault's own access tokens (`trackr token new`) still open just that vault, so synced devices and existing tokens keep working.
- A viewer reads a vault but can't change it; the app shows it as **View only**.

#### Offline copies

A vault server on this computer (`serve --vaults` on loopback) can keep offline copies of vaults that live on other servers. In the vault menu, sign in to the other server and pick **Keep offline copy** on one of its vaults: this computer joins that vault as a synced device (the same sync as `trackr sync join`, below) and lists the copy under **This computer** with ⇅, where it came from, and its sync state. Each copy syncs on its own. Its home checks the account that made it on every sync: a member removed or an account disabled stops the copy, and a viewer's copy receives changes but never sends any. **Remove offline copy…** syncs once more, asks again if changes haven't reached home, and moves the file into `~/Trackr/.removed/` (nothing is deleted). The routes are `POST /api/v1/copies` `{"url", "token", "title"}` and `DELETE /api/v1/copies/NAME` `{"force"}`, only from the server's own page.

`trackr serve` serves the embedded UI bundle by default (falling back to `web/dist` if the embedded bundle is empty). `--ui DIR` (or `TRACKR_UI_DIR`) points it elsewhere, and `--no-ui` serves the API only.

## Quick Start

Install both `trackr` (CLI/server) and `trackr-desktop` (native desktop app) with [mise](https://mise.jdx.dev) and launch immediately:

```sh
mise use -g github:17robots/trackr
trackr-desktop
```

Everyday shortcuts from your terminal or OS keybindings:

```sh
trackr-desktop --capture              # Global OS quick-capture (summons directly to Quick Capture)
trackr daily "Shipped v1.2"           # Append a bullet to today's daily note (or omit text to read it)
trackr add "Meeting notes"            # Quick-capture a note into your default vault
trackr open                           # Summon Trackr Desktop (or print its local URL)
trackr mcp install                    # Register Trackr MCP in Claude, Cursor, Codex, or Duet
trackr doctor                         # Check default vault integrity, server, and environment
```

### Contributing / Development

To build from source, run unit/E2E tests, or develop the SolidJS 2.0 frontend with hot reload:

```sh
# Run Dyn core & server unit tests (in-memory SQLite)
just test

# Build the native trackr binary
just build

# Initialize a local dev vault and start the server (stored under gitignored .local-data/)
./build/trackr init .local-data/dev.trackr --name "Personal"
./build/trackr serve .local-data/dev.trackr --port 7331
```

In a second terminal, launch the SolidJS 2.0 client:

```sh
cd web
bun install
bun run dev
```

Open `http://localhost:5173` and connect to `http://127.0.0.1:7331`.

### Cross-origin access

Browsers may call a Trackr server only from the server's own origin or from a
loopback origin (`http://127.0.0.1:*`, `http://localhost:*`, `http://[::1]:*`),
so other websites cannot read or change your notes. To let a web client on
another origin connect (for example a vault served from your own domain), allow
it explicitly; both forms can be repeated or combined:

```sh
./build/trackr serve .local-data/dev.trackr --allow-origin https://notes.example.com
TRACKR_ALLOW_ORIGINS=https://a.example.com,https://b.example.com ./build/trackr serve .local-data/dev.trackr
```

Behind a reverse proxy, forward the original `Host` header (or allow the public
origin) so the app's own writes are not rejected. The CLI and MCP server send no
`Origin` header and are unaffected.

### Using Trackr from other computers

There are two ways, and they work together.

**Open this server from another computer's browser.** By default the server
only listens on this computer. To let other computers in, make an access token
and listen on another address; the API then needs that token, and a browser
shows a login screen asking for it once (it is kept in a cookie for a year):

```sh
./build/trackr token new .local-data/dev.trackr --name browser   # prints trk_…; shown only once
./build/trackr serve .local-data/dev.trackr --host 0.0.0.0       # or TRACKR_HOST=0.0.0.0
```

Then open `http://<this computer>:7331` elsewhere. Traffic is plain HTTP, so
use it over a private network such as Tailscale (or an SSH tunnel), not the open
internet. `trackr token list` and `trackr token revoke --name NAME` manage
tokens. Scripts send the token as `Authorization: Bearer trk_…`; the MCP server
reads it from `TRACKR_TOKEN`.

**Keep a full copy on another computer that syncs.** One computer is the home
server; others join it, keep their own copy, work offline, and sync every few
seconds while `trackr serve` runs on them. On the other computer (with this
repository built there):

```sh
./build/trackr sync join http://<home>:7331 laptop.trackr --token trk_… --name laptop
./build/trackr serve laptop.trackr                    # open http://127.0.0.1:7331
```

For a vault on a server with accounts, join `http://<home>/v/NAME` with a
member's session token (or API key) instead of an access token.

The home server only needs to be reachable by the device (`--host`, or an SSH
tunnel to its loopback port). Edits made apart merge when they meet: a field
changed on one side takes that change; changed on both, the newer wins. Page
text changed on both sides merges line by line, and when the same lines changed
two ways the newer text wins and the other is kept as a page titled
"… (conflicted copy from …)" next to it. An edit beats a delete.

Automations run only on home, so they never run twice; on a device, running one
or managing secrets is passed on to home (secret values never leave it). The
sidebar footer on a device shows `⇅ Synced`, the number of changes waiting,
`⇅ Home offline`, or `⇅ Stopped` when home turned the copy away. `trackr sync status` shows the same; on home,
`trackr sync devices` lists devices and `trackr sync remove --device N` cuts one
off.

### Reports in automations (needs bun)

The **Generate a report** automation step renders a saved report on the server
using the embedded report renderer (`core/report_renderer.mjs.gz`, extracted to
a temporary directory at runtime, or `web/scripts/render-report.ts` when running
from a dev checkout). It only needs [bun](https://bun.sh) — it looks for bun in
`TRACKR_BUN`, then on `PATH`, then at
`~/.local/share/mise/installs/bun/latest/bin/bun`. Without it the step fails
with a clear message in the run history; nothing else is affected.

A render may take up to 60 seconds. The database lock is not held meanwhile;
only the thread running that automation waits. For event and schedule triggers
that is the background automation worker. For a run started from the app it is
one of the server's two HTTP workers, so requests on that worker's connections
wait too (as they do for a slow webhook step) while the other worker keeps
serving.

## AI / MCP Integration

Trackr includes a built-in pure-Dyn stdio **Model Context Protocol (MCP)** server (`trackr mcp`, zero Bun/Node runtime required) so AI assistants (Claude Code, Claude Desktop, Antigravity, Codex, Cursor, Duet, etc.) can search, read, create, update, move, and organize notes, daily notes, wikilinks/backlinks, tags, collections, models, blocks, trash, automations, connections, and audit events (with all writes audited as `actor: "ai"` in `events_log`). Use `--profile core` (default, 18 high-leverage tools) or `--profile full` (30 tools).

Install automatically into Claude Code, Claude Desktop, Cursor, Codex, or Duet:

```sh
trackr mcp install                    # auto-detects installed clients (or pass --client all|claude|cursor|codex|duet)
trackr mcp doctor                     # verifies native MCP server, CLI on PATH, and Trackr Desktop/server or local vault
```

Or add this zero-config entry manually (also copyable under **Settings → Backup & Capture → Connect AI Agents (MCP)**):

```json
{
  "mcpServers": {
    "trackr": {
      "command": "trackr",
      "args": ["mcp"]
    }
  }
}
```

For local desktop vaults, zero port or token configuration is needed — `trackr mcp` auto-discovers your running `trackr-desktop` instance via `desktop.url` (or `http://127.0.0.1:7331`) and falls back to direct local SQLite mode (`$TRACKR_DB` / `./trackr.db` / `~/Trackr/personal.trackr`) when no server is running. For remote or multi-user servers, pass `--url https://your-server` and set `TRACKR_TOKEN` (or pass `--token <api-key>` to `trackr mcp install`, which writes `TRACKR_TOKEN` into `env`). Optional flags `--profile core|full`, `--db`, `--vault`, `--workspace`, `--actor`, and `--legacy-js` are also supported (default `actor: "ai"`).

### Direct CLI (for scripts & agents)

```sh
./build/trackr workspace list dev.trackr --json
./build/trackr search dev.trackr --query "Roadmap" --json
./build/trackr node list dev.trackr --no-children --json
./build/trackr node get dev.trackr --id 1 --json
./build/trackr node add dev.trackr --title "New Note" --view text --prop status=draft --json
./build/trackr node update dev.trackr --id 1 --append "More details" --prop status=canon --json
./build/trackr node delete dev.trackr --id 1 --json
```

## Platform & Performance Highlights

- **Desktop, Web & Native Mobile Parity:** Native `trackr-desktop` binary (Linux/macOS/Windows), self-hosted web app, and Expo/React Native mobile app with swipe gestures, touch-optimized tables/lists/boards, offline mutation queue, Ask Vault, inline AI assistant, and full database depth (collapsible groups, per-group rollups, expandable sub-items, and two-way relations).
- **Admin Portal & Collaboration:** Responsive Admin Portal (`#admin` / Vault Switcher → **Admin…**) for managing vaults, per-vault members, users, and invite codes; per-vault **Activity Feed** (`GET /api/v1/workspaces/:ws/events?order=desc`); ephemeral **Live Presence** (`POST /api/v1/workspaces/:ws/presence`); and **Public Page/Site Publishing** (`/s/:token` and Trackr Publish).
- **Power-User PKM:** Inline relation & child rollups in formulas (`rollup("Tasks", "Done", "percent_done")`, `children_rollup("Hours", "sum")`), **Sync Conflict Resolution** banner + line-by-line diff modal (`Keep original` / `Use copy` / `Merge both`), custom CSS, rebindable hotkeys, and two-way Markdown folder mirroring (`mirror_dir` in Settings).
- **Performance & Memory:** Single-request gzipped `/api/v1/bootstrap` (`?include_bodies=auto|0|1`) with on-demand lazy body loading + SQLite FTS5 search, lazy-loaded `CollectionViews` & E2EE relay chunks, O(1) structural node memos and incremental `WeakMap` search indexing, single-copy pointer IndexedDB snapshot caching, adaptive backoff sync polling, and automatic 5-minute idle SQLite `PRAGMA shrink_memory` trimming.
