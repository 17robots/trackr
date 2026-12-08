# Trackr

A fast, local-first, container-driven workspace engine written in **Dyn** (`dyn-orm` + upcoming **DCF** schema engine) with a swappable **SolidJS 2.0** client.

## Architecture

- **`core/`** — Pure Dyn library engine (zero HTTP, zero UI). Owns Workspaces, Models (DCF schema seam), unified Nodes (Containers, Docs, Items), typed + ad-hoc Properties, Local & Global Collection queries, snap-to-grid Container Blocks, and `events_log`.
- **`server/`** — Thin multi-worker HTTP server (`std/net/http/evented`) exposing `/api/v1` so any client (desktop, browser, mobile, CLI) can connect to a local or self-hosted vault.
- **`cli/` + `main.dyn`** — Single native `trackr` binary talking directly to `core/` or launching `server/`.
- **`web/`** — Swappable SolidJS 2.0 client connecting to any running `trackr` server.

## Quick Start

```sh
# Run core unit tests (in-memory SQLite)
just test

# Build the native trackr binary
just build

# Initialize a local workspace and start the server
./build/trackr init dev.trackr --name "Personal"
./build/trackr serve dev.trackr --port 7331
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
./build/trackr serve dev.trackr --allow-origin https://notes.example.com
TRACKR_ALLOW_ORIGINS=https://a.example.com,https://b.example.com ./build/trackr serve dev.trackr
```

Behind a reverse proxy, forward the original `Host` header (or allow the public
origin) so the app's own writes are not rejected. The CLI and MCP server send no
`Origin` header and are unaffected.

### Reports in automations (needs bun)

The **Generate a report** automation step renders a saved report on the server
with the web app's own renderer (`web/scripts/render-report.ts`), so the server
needs [bun](https://bun.sh) and must run from this folder (as `just serve`
does). It looks for bun in `TRACKR_BUN`, then on `PATH`, then at
`~/.local/share/mise/installs/bun/latest/bin/bun`. Without it the step fails
with a clear message in the run history; nothing else is affected.

A render may take up to 60 seconds. The database lock is not held meanwhile;
only the thread running that automation waits. For event and schedule triggers
that is the background automation worker. For a run started from the app it is
one of the server's two HTTP workers, so requests on that worker's connections
wait too (as they do for a slow webhook step) while the other worker keeps
serving.

## AI / MCP Integration

Trackr includes a stdio **Model Context Protocol (MCP)** server at `mcp/trackr-mcp.ts` so AI assistants (Claude Code, Antigravity, Codex, Cursor, etc.) can search, read, create, update, embed collections, and upload attachments directly into your running Trackr server (with all writes audited as `actor: "ai"` in `events_log`).

Add to your MCP client config:

```json
{
  "mcpServers": {
    "trackr": {
      "command": "bun",
      "args": ["/home/mdray/17robots/trackr/mcp/trackr-mcp.ts"],
      "env": {
        "TRACKR_URL": "http://127.0.0.1:7331",
        "TRACKR_ACTOR": "ai"
      }
    }
  }
}
```

### Direct CLI (for scripts & agents)

```sh
./build/trackr workspace list dev.trackr --json
./build/trackr search dev.trackr --query "Bastion" --json
./build/trackr node list dev.trackr --kind doc --json
./build/trackr node get dev.trackr --id 1 --json
./build/trackr node add dev.trackr --title "New Note" --kind doc --prop status=draft --json
./build/trackr node update dev.trackr --id 1 --append "More details" --prop status=canon --json
./build/trackr node delete dev.trackr --id 1 --json
```
