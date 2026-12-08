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
